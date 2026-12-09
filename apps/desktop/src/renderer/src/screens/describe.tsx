import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import type {
  AutomationInput,
  ChatDraftResult,
  ChatMessage,
  DraftMissing,
} from "../../../shared/api.js";
import { api, useQuery } from "../data.js";
import { cx, errorMessage, scheduleText } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { Button, ErrorText, Spinner } from "../ui/ui.js";

type Entry =
  | { readonly id: number; readonly role: "user"; readonly text: string }
  | { readonly id: number; readonly role: "assistant"; readonly result: ChatDraftResult };

/** The conversation as the main process reads it; drafts go back as JSON. */
function toMessages(entries: readonly Entry[]): ChatMessage[] {
  return entries.flatMap((e): ChatMessage[] => {
    if (e.role === "user") return [{ role: "user", text: e.text }];
    const r = e.result;
    if (r.kind === "question") return [{ role: "assistant", text: r.text }];
    if (r.kind === "draft") {
      const d = r.draft;
      return [
        {
          role: "assistant",
          text: JSON.stringify({
            kind: "draft",
            name: d.name,
            summary: r.summary,
            cron: d.schedule.cron,
            timeZone: d.schedule.timeZone,
            instructions: d.prompt,
            readTools: d.readTools.map((t) => `${t.integrationId}/${t.tool}`),
          }),
        },
      ];
    }
    return [];
  });
}

/**
 * "Describe it": the user says what to check in plain words and gets either a
 * short question or a draft to confirm. Kept only while the screen is open.
 */
export function DescribeChat() {
  const t = useT();
  const [entries, setEntries] = useState<readonly Entry[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const logRef = useRef<HTMLOListElement>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  useEffect(() => {
    const last = logRef.current?.lastElementChild as HTMLElement | null | undefined;
    if (entries.length > 0) last?.scrollIntoView?.({ block: "nearest" });
  }, [entries]);

  const send = async () => {
    const message = text.trim();
    if (!message || busy) return;
    const next: Entry[] = [...entries, { id: ++seq.current, role: "user", text: message }];
    setEntries(next);
    setText("");
    setError(null);
    setBusy(true);
    try {
      const result = await api().automations.draftFromChat(toMessages(next));
      if (!alive.current) return;
      setEntries((list) => [...list, { id: ++seq.current, role: "assistant", result }]);
    } catch (e) {
      if (alive.current) setError(errorMessage(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <section className="chat" aria-label={t("chat.label")}>
      {entries.length > 0 ? (
        <ol className="chat-log" ref={logRef}>
          {entries.map((entry) =>
            entry.role === "user" ? (
              <li key={entry.id} className="chat-msg is-user">
                <p className="chat-bubble">{entry.text}</p>
              </li>
            ) : (
              <li key={entry.id} className="chat-msg is-assistant">
                <Answer result={entry.result} />
              </li>
            ),
          )}
        </ol>
      ) : null}
      {busy ? (
        <div className="chat-thinking" role="status">
          <Spinner />
          <span>{t("chat.thinking")}</span>
          <Button
            small
            variant="ghost"
            icon="stop"
            onClick={() => void api().automations.cancelDraft()}
          >
            {t("chat.stop")}
          </Button>
        </div>
      ) : null}
      <ErrorText error={error ? t.message(error) : null} />
      <form className="chat-composer" onSubmit={onSubmit}>
        <textarea
          className="input chat-input"
          rows={1}
          value={text}
          placeholder={t("chat.placeholder")}
          aria-label={t("chat.label")}
          maxLength={4000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button
          type="submit"
          className="btn btn-primary chat-send"
          disabled={busy || !text.trim()}
          aria-label={t("chat.send")}
          title={t("chat.send")}
        >
          <Icon name="next" />
        </button>
      </form>
    </section>
  );
}

function Answer({ result }: { readonly result: ChatDraftResult }) {
  const t = useT();
  const nav = useNav();
  switch (result.kind) {
    case "question":
      return <p className="chat-bubble">{result.text}</p>;
    case "draft":
      return <DraftCard result={result} />;
    case "no-provider":
      return (
        <div className="chat-bubble chat-note">
          <span>{t("chat.noProvider")}</span>
          <Button small icon="settings" onClick={() => nav.setTab("settings")}>
            {t("chat.setUpProvider")}
          </Button>
        </div>
      );
    case "cancelled":
      return <p className="chat-bubble is-muted">{t("chat.cancelled")}</p>;
    case "error":
      return <p className="chat-bubble is-fail">{t.message(result.error)}</p>;
  }
}

function DraftCard({ result }: { readonly result: Extract<ChatDraftResult, { kind: "draft" }> }) {
  const t = useT();
  const nav = useNav();
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const names = useQuery(["integrations"], async () => {
    const list = await api().integrations.list();
    return new Map(list.map((v) => [v.integration.id, v.integration.name]));
  });
  const { draft } = result;
  const schedule = scheduleText(draft.schedule.cron, t);
  const integrations = [...new Set(draft.readTools.map((r) => r.integrationId))].map(
    (id) => names.data?.get(id) ?? id,
  );

  const create = async (input: AutomationInput) => {
    setSaving(true);
    setErrors([]);
    try {
      const saved = await api().automations.save(input);
      if (saved.ok) nav.push({ screen: "runs", automationId: saved.id });
      else setErrors(saved.errors);
    } catch (e) {
      setErrors([errorMessage(e)]);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="chat-card">
      <div className="chat-card-title">{draft.name}</div>
      <p className="chat-card-line">
        <span className={cx(schedule.mono && "mono")}>{schedule.text}</span>
        {integrations.length > 0 ? <span> · {integrations.join(", ")}</span> : null}
        <span> · {result.summary}</span>
      </p>
      {result.missing.length > 0 ? (
        <ul className="chat-missing">
          {result.missing.map((m) => (
            <Missing
              key={m.kind === "not-connected" ? `n:${m.name}` : `i:${m.integrationId}`}
              m={m}
            />
          ))}
        </ul>
      ) : null}
      {!draft.enabled ? <p className="hint">{t("chat.savedOff")}</p> : null}
      {errors.map((e) => (
        <ErrorText key={e} error={t.message(e)} />
      ))}
      <div className="chat-card-actions">
        <Button
          variant="primary"
          small
          icon="check"
          busy={saving}
          onClick={() => void create(draft)}
        >
          {t("chat.create")}
        </Button>
        <Button small icon="pencil" onClick={() => nav.push({ screen: "editor", draft })}>
          {t("chat.edit")}
        </Button>
      </div>
    </div>
  );
}

function Missing({ m }: { readonly m: DraftMissing }) {
  const t = useT();
  const nav = useNav();
  return (
    <li className="chat-missing-row">
      <Icon name="warning" />
      {m.kind === "not-connected" ? (
        <>
          <span>{t("chat.notConnected", { name: m.name })}</span>
          <Button small variant="ghost" onClick={() => nav.push({ screen: "integration-new" })}>
            {t("chat.connect")}
          </Button>
        </>
      ) : (
        <>
          <span>{t("chat.noReadTools", { name: m.name })}</span>
          <Button
            small
            variant="ghost"
            onClick={() => nav.push({ screen: "integration", id: m.integrationId })}
          >
            {t("chat.turnOn")}
          </Button>
        </>
      )}
    </li>
  );
}
