import {
  createContext,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type {
  AssistantCommand,
  AssistantLink,
  AssistantResult,
  AutomationInput,
  ChatMessage,
  DraftMissing,
  ToolPickResult,
  ToolRef,
} from "../../../shared/api.js";
import { CATALOG, type CatalogEntry } from "../../../shared/catalog.js";
import { api, useMutation, useQuery } from "../data.js";
import {
  automationDiff,
  cx,
  errorMessage,
  humanizeToolName,
  scheduleText,
  toolLabel,
  trDative,
} from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon, type IconName } from "../ui/icons.js";
import { Button, ErrorText, InlineConfirm, Page, PlainError, Spinner } from "../ui/ui.js";
import { CatalogConnect } from "./connect.js";

type Entry =
  | { readonly id: number; readonly role: "user"; readonly text: string }
  | { readonly id: number; readonly role: "assistant"; readonly result: AssistantResult };

/** The conversation as the main process reads it; proposals go back as short JSON. */
function toMessages(entries: readonly Entry[]): ChatMessage[] {
  return entries.flatMap((e): ChatMessage[] => {
    if (e.role === "user") return [{ role: "user", text: e.text }];
    const r = e.result;
    switch (r.kind) {
      case "question":
      case "answer":
        return [{ role: "assistant", text: r.text }];
      case "create": {
        const d = r.draft;
        const text = JSON.stringify({
          kind: "create",
          name: d.name,
          summary: r.summary,
          cron: d.schedule.cron,
          timeZone: d.schedule.timeZone,
          instructions: d.prompt,
          readTools: d.readTools.map((t) => `${t.integrationId}/${t.tool}`),
          writeTools: r.writeTools.map((t) => `${t.integrationId}/${t.tool}`),
        });
        return [{ role: "assistant", text }];
      }
      case "update":
        return [
          {
            role: "assistant",
            text: JSON.stringify({
              kind: "update",
              automationId: r.automationId,
              summary: r.summary,
              name: r.after.name,
              cron: r.after.schedule.cron,
              ...(r.writeTools.length > 0
                ? { writeTools: r.writeTools.map((t) => `${t.integrationId}/${t.tool}`) }
                : {}),
            }),
          },
        ];
      case "pause":
      case "resume":
      case "runNow":
      case "testRun":
      case "delete":
        return [
          {
            role: "assistant",
            text: JSON.stringify({
              kind: r.kind,
              automationId: r.automationId,
              summary: r.summary,
            }),
          },
        ];
      default:
        return [];
    }
  });
}

interface ChatState {
  readonly entries: readonly Entry[];
  readonly busy: boolean;
  readonly error: string | null;
  /** What a card's click did, by entry id, so the card shows it again after a remount. */
  readonly settled: Readonly<Record<number, unknown>>;
}

/**
 * One conversation, kept in memory only (never saved). The Assistant tab keeps
 * its session for as long as the window is open, so following a link and
 * coming back does not lose the chat.
 */
export class ChatSession {
  #state: ChatState = { entries: [], busy: false, error: null, settled: {} };
  #seq = 0;
  readonly #listeners = new Set<() => void>();
  readonly get = (): ChatState => this.#state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  update(patch: (state: ChatState) => Partial<ChatState>): void {
    this.#state = { ...this.#state, ...patch(this.#state) };
    for (const listener of this.#listeners) listener();
  }
  nextId(): number {
    this.#seq += 1;
    return this.#seq;
  }
}

const AssistantSessionContext = createContext<ChatSession | null>(null);

/** Holds the Assistant tab's conversation while the main window is open. */
export function AssistantSessionProvider({ children }: { readonly children: ReactNode }) {
  const [session] = useState(() => new ChatSession());
  return (
    <AssistantSessionContext.Provider value={session}>{children}</AssistantSessionContext.Provider>
  );
}

/** The assistant's tab: the chat as the main way to use the app. */
export function AssistantScreen() {
  const t = useT();
  const session = useContext(AssistantSessionContext) ?? undefined;
  return (
    <Page title={t("tabs.assistant")}>
      <AssistantChat page label={t("assistant.label")} askExamples session={session} />
    </Page>
  );
}

/**
 * The chat. The user types; the assistant answers or proposes something, and
 * nothing happens until the user clicks a card's button. Kept only while the
 * screen is open.
 */
export function AssistantChat({
  label,
  page = false,
  askExamples = false,
  onCreated,
  session,
}: {
  readonly label?: string;
  /** Full height, with example chips while empty. */
  readonly page?: boolean;
  /** Also offer "what is waiting for me today?". */
  readonly askExamples?: boolean;
  /** After a create; by default the new automation's page opens. */
  readonly onCreated?: (id: string) => void;
  /** Where the conversation is kept; by default, only while this chat is shown. */
  readonly session?: ChatSession | undefined;
}) {
  const t = useT();
  const [own] = useState(() => new ChatSession());
  const store = session ?? own;
  const { entries, busy, error, settled } = useSyncExternalStore(store.subscribe, store.get);
  const [text, setText] = useState("");
  const logRef = useRef<HTMLOListElement>(null);
  // Template names come in the app's language, so fetch again when it changes.
  const templates = useQuery(
    [],
    () => (page ? api().templates.list() : Promise.resolve([] as const)),
    t.locale,
  );
  useEffect(() => {
    const last = logRef.current?.lastElementChild as HTMLElement | null | undefined;
    if (entries.length > 0) last?.scrollIntoView?.({ block: "nearest" });
  }, [entries]);

  const send = async (raw: string) => {
    const message = raw.trim();
    if (!message || store.get().busy) return;
    const next: Entry[] = [
      ...store.get().entries,
      { id: store.nextId(), role: "user", text: message },
    ];
    store.update(() => ({ entries: next, busy: true, error: null }));
    setText("");
    // The answer lands in the session even if the screen was left meanwhile.
    try {
      const result = await api().assistant.ask(toMessages(next));
      store.update((s) => ({
        entries: [...s.entries, { id: store.nextId(), role: "assistant", result }],
      }));
    } catch (e) {
      store.update(() => ({ error: errorMessage(e) }));
    } finally {
      store.update(() => ({ busy: false }));
    }
  };
  const settle = (id: number) => (value: unknown) =>
    store.update((s) => ({ settled: { ...s.settled, [id]: value } }));

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(text);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(text);
    }
  };
  // Templates whose apps can be connected from the catalog come first, so a
  // first example is not one that needs a server added by hand (Slack).
  const connectable = (tpl: { readonly suggestedReadTools: readonly string[] }) =>
    tpl.suggestedReadTools.every((ref) => CATALOG.some((entry) => ref.startsWith(`${entry.id}/`)));
  const ordered = [...(templates.data ?? [])].sort(
    (a, b) => Number(connectable(b)) - Number(connectable(a)),
  );
  const examples = [
    ...(askExamples ? [t("assistant.example.today")] : []),
    ...ordered.slice(0, askExamples ? 3 : 4).map((tpl) => tpl.name),
  ];
  const name = label ?? t("chat.label");

  return (
    <section className={cx("chat", page && "is-page")} aria-label={name}>
      {entries.length > 0 ? (
        <ol className="chat-log" ref={logRef}>
          {entries.map((entry) =>
            entry.role === "user" ? (
              <li key={entry.id} className="chat-msg is-user">
                <p className="chat-bubble">{entry.text}</p>
              </li>
            ) : (
              <li key={entry.id} className="chat-msg is-assistant">
                <Reply
                  result={entry.result}
                  onCreated={onCreated}
                  settled={settled[entry.id]}
                  onSettled={settle(entry.id)}
                />
              </li>
            ),
          )}
        </ol>
      ) : page ? (
        <div className="chat-intro">
          {askExamples ? <h2 className="chat-intro-title">{t("assistant.heading")}</h2> : null}
          <p className="chat-intro-lead">{t("assistant.lead")}</p>
        </div>
      ) : null}
      {entries.length === 0 && page && examples.length > 0 ? (
        <ul className="chat-examples" aria-label={t("assistant.examples")}>
          {examples.map((example) => (
            <li key={example}>
              <button
                type="button"
                className="chat-example"
                disabled={busy}
                onClick={() => void send(example)}
              >
                {example}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {busy ? (
        <div className="chat-thinking" role="status">
          <Spinner />
          <span>{t("chat.thinking")}</span>
          <Button small variant="ghost" icon="stop" onClick={() => void api().assistant.cancel()}>
            {t("chat.stop")}
          </Button>
        </div>
      ) : null}
      <ErrorText error={error ? t.message(error) : null} />
      <form className="chat-composer" onSubmit={onSubmit}>
        <textarea
          className="input chat-input"
          rows={page ? 2 : 1}
          value={text}
          placeholder={page ? t("assistant.placeholder") : t("chat.placeholder")}
          aria-label={name}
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

/** What a card's click did, kept by the session; undefined until then. */
interface Settled {
  readonly settled: unknown;
  readonly onSettled: (value: unknown) => void;
}

function Reply({
  result,
  onCreated,
  settled,
  onSettled,
}: {
  readonly result: AssistantResult;
  readonly onCreated: ((id: string) => void) | undefined;
} & Settled) {
  const t = useT();
  const nav = useNav();
  switch (result.kind) {
    case "question":
      return <p className="chat-bubble">{result.text}</p>;
    case "answer":
      return <AnswerBubble text={result.text} links={result.links} />;
    case "create":
      return (
        <CreateCard result={result} onCreated={onCreated} settled={settled} onSettled={onSettled} />
      );
    case "update":
      return <UpdateCard result={result} settled={settled} onSettled={onSettled} />;
    case "pause":
    case "resume":
    case "runNow":
    case "testRun":
    case "delete":
      return <CommandCard result={result} settled={settled} onSettled={onSettled} />;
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
      return (
        <div className="chat-bubble is-fail">
          <PlainError error={result.error} />
        </div>
      );
  }
}

const LINK_ICONS: Record<AssistantLink["kind"], IconName> = {
  inbox: "inbox",
  automation: "clock",
  run: "activity",
};

/** Plain text, and links the main process checked against real ids. */
function AnswerBubble({
  text,
  links,
}: {
  readonly text: string;
  readonly links: readonly AssistantLink[];
}) {
  const nav = useNav();
  const open = (link: AssistantLink) => {
    if (link.kind === "inbox") nav.push({ screen: "item", itemId: link.id });
    else if (link.kind === "automation") nav.push({ screen: "runs", automationId: link.id });
    else nav.push({ screen: "run", runId: link.id });
  };
  return (
    <div className="chat-bubble chat-answer">
      <p>{text}</p>
      {links.length > 0 ? (
        <ul className="chat-links">
          {links.map((link) => (
            <li key={`${link.kind}:${link.id}`}>
              <button type="button" className="chat-link" onClick={() => open(link)}>
                <Icon name={LINK_ICONS[link.kind]} size={13} />
                <span>{link.label}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// Create -------------------------------------------------------------------------

type Pick =
  | { readonly state: "loading" }
  | {
      readonly state: "ready";
      readonly name: string;
      readonly tools: readonly string[];
      /** The same names made readable; never the server's own title for a tool. */
      readonly labels: readonly string[];
      /** Change tools it needs, turned on as "asks first" by the same click. */
      readonly writeTools: readonly string[];
    }
  | { readonly state: "failed"; readonly error: string };

const missingKey = (m: DraftMissing) =>
  m.kind === "not-connected" ? `n:${m.name}` : `i:${m.integrationId}`;

function catalogEntry(name: string): CatalogEntry | undefined {
  const n = name.trim().toLowerCase();
  return CATALOG.find((e) => e.id === n || e.name.toLowerCase() === n);
}

function CreateCard({
  result,
  onCreated,
  settled,
  onSettled,
}: {
  readonly result: Extract<AssistantResult, { kind: "create" }>;
  readonly onCreated: ((id: string) => void) | undefined;
} & Settled) {
  const t = useT();
  const nav = useNav();
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [created, setCreated] = useState(settled !== undefined);
  /** Missing row → the integration it is now about (connected, or already there). */
  const [resolved, setResolved] = useState<Readonly<Record<string, string>>>({});
  const [picks, setPicks] = useState<Readonly<Record<string, Pick>>>({});
  const [connecting, setConnecting] = useState<string | null>(null);
  const names = useQuery(["integrations"], async () => {
    const list = await api().integrations.list();
    return new Map(list.map((v) => [v.integration.id, v.integration.name]));
  });
  const { draft } = result;
  const schedule = scheduleText(draft.schedule.cron, t);
  const integrations = [...new Set(draft.readTools.map((r) => r.integrationId))].map(
    (id) => names.data?.get(id) ?? id,
  );

  const pickTools = async (key: string, integrationId: string, changes = false) => {
    setResolved((r) => ({ ...r, [key]: integrationId }));
    setPicks((p) => ({ ...p, [integrationId]: { state: "loading" } }));
    let pick: Pick;
    try {
      const answer: ToolPickResult = await api().assistant.pickReadTools(integrationId, {
        name: draft.name,
        prompt: draft.prompt,
        ...(changes ? { changes: true } : {}),
      });
      const list = await api().integrations.list();
      const integration = list.find((v) => v.integration.id === integrationId)?.integration;
      const name = integration?.name ?? integrationId;
      pick =
        answer.kind === "tools"
          ? {
              state: "ready",
              name,
              tools: answer.tools.map((x) => x.name),
              labels: answer.tools.map((x) => humanizeToolName(x.name, t.locale)),
              writeTools: answer.writeTools.map((x) => x.name),
            }
          : answer.kind === "error"
            ? { state: "failed", error: answer.error }
            : {
                state: "failed",
                error: t(answer.kind === "no-provider" ? "chat.noProvider" : "chat.cancelled"),
              };
    } catch (e) {
      pick = { state: "failed", error: errorMessage(e) };
    }
    setPicks((p) => ({ ...p, [integrationId]: pick }));
  };

  const save = async (input: AutomationInput) => {
    const saved = await api().automations.save(input);
    if (!saved.ok) {
      setErrors(saved.errors);
      return;
    }
    setCreated(true);
    onSettled(saved.id);
    // The new automation's page, where "Try it now" waits (ADR 13); the card
    // keeps a link to it for when the user comes back to the conversation.
    if (onCreated) onCreated(saved.id);
    else nav.push({ screen: "runs", automationId: saved.id });
  };

  const run = async (fn: () => Promise<void>) => {
    setSaving(true);
    setErrors([]);
    try {
      await fn();
    } catch (e) {
      setErrors([errorMessage(e)]);
    } finally {
      setSaving(false);
    }
  };

  /** Change tools the card lists: the reply's, then those picked after a connect. */
  const writeRefs: ToolRef[] = [...result.writeTools];
  for (const [integrationId, pick] of Object.entries(picks)) {
    if (pick.state !== "ready") continue;
    for (const tool of pick.writeTools)
      if (!writeRefs.some((r) => r.integrationId === integrationId && r.tool === tool))
        writeRefs.push({ integrationId, tool });
  }

  /**
   * The user's click: turn on exactly the listed read tools, and the listed
   * change tools as "asks first" (never as read), then create with those
   * change tools as the automation's actions.
   */
  const enableAndCreate = () =>
    run(async () => {
      const refs = [...draft.readTools];
      for (const [integrationId, pick] of Object.entries(picks)) {
        if (pick.state !== "ready" || pick.tools.length === 0) continue;
        const on = await api().integrations.enableReadTools(integrationId, pick.tools);
        for (const tool of on) {
          if (!refs.some((r) => r.integrationId === integrationId && r.tool === tool))
            refs.push({ integrationId, tool });
        }
      }
      const actionTools = await enableWrites(writeRefs);
      await save({ ...draft, readTools: refs, actionTools, enabled: refs.length > 0 });
    });

  const picked = Object.values(picks);
  const allPicked =
    result.missing.length > 0 &&
    result.missing.every((m) => {
      const id = resolved[missingKey(m)];
      const pick = id ? picks[id] : undefined;
      return pick?.state === "ready";
    }) &&
    picked.some((p) => p.state === "ready" && (p.tools.length > 0 || p.writeTools.length > 0));
  // Nothing left to connect, and changes to allow: the one click allows them.
  const allowNow = allPicked || (result.missing.length === 0 && writeRefs.length > 0);
  const connectEntry = connecting
    ? result.missing.find((m) => missingKey(m) === connecting)
    : undefined;
  const entry =
    connectEntry?.kind === "not-connected" ? catalogEntry(connectEntry.name) : undefined;

  if (created) {
    return (
      <div className="chat-card">
        <div className="chat-card-title">{draft.name}</div>
        <p className="chat-done">
          <Icon name="check" /> {t("chat.created")}
          {typeof settled === "string" ? (
            <Button
              small
              variant="ghost"
              onClick={() => nav.push({ screen: "runs", automationId: settled })}
            >
              {t("chat.openAutomation")}
            </Button>
          ) : null}
        </p>
      </div>
    );
  }

  return (
    <div className="chat-card">
      <div className="chat-card-title">{draft.name}</div>
      <p className="chat-card-line">
        <span>{schedule}</span>
        {integrations.length > 0 ? <span> · {integrations.join(", ")}</span> : null}
        <span> · {result.summary}</span>
      </p>
      {entry ? (
        <div className="chat-connect">
          <CatalogConnect
            entry={entry}
            backLabel={t("common.cancel")}
            onBack={() => setConnecting(null)}
            onConnected={(id) => {
              setConnecting(null);
              const m = connectEntry as DraftMissing;
              void pickTools(missingKey(m), id, m.changes === true);
            }}
          />
        </div>
      ) : result.missing.length > 0 ? (
        <ul className="chat-missing">
          {result.missing.map((m) => {
            const key = missingKey(m);
            const id = resolved[key];
            return (
              <MissingRow
                key={key}
                m={m}
                pick={id ? picks[id] : undefined}
                integrationId={id}
                onConnect={() => setConnecting(key)}
                onPick={(integrationId) => void pickTools(key, integrationId, m.changes === true)}
              />
            );
          })}
        </ul>
      ) : null}
      {writeRefs.length > 0 ? <ChangesToAllow refs={writeRefs} /> : null}
      {!draft.enabled && !allPicked ? <p className="hint">{t("chat.savedOff")}</p> : null}
      {errors.map((e) => (
        <ErrorText key={e} error={t.message(e)} />
      ))}
      <div className="chat-card-actions">
        {allowNow ? (
          <Button variant="primary" small icon="check" busy={saving} onClick={enableAndCreate}>
            {t("chat.enableAndCreate")}
          </Button>
        ) : (
          <Button
            // While a tool is still to connect, Connect is the one primary step.
            variant={result.missing.length > 0 ? "default" : "primary"}
            small
            icon="check"
            busy={saving}
            onClick={() => run(() => save(draft))}
          >
            {t("chat.create")}
          </Button>
        )}
        <Button small icon="pencil" onClick={() => nav.push({ screen: "editor", draft })}>
          {t("chat.edit")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Turns on the given change tools as "asks first" (the main process skips
 * destructive and changed tools and never makes them read) and returns the
 * ones that are now on, for the automation's actions.
 */
async function enableWrites(refs: readonly ToolRef[]): Promise<ToolRef[]> {
  const out: ToolRef[] = [];
  const byIntegration = new Map<string, string[]>();
  for (const r of refs)
    byIntegration.set(r.integrationId, [...(byIntegration.get(r.integrationId) ?? []), r.tool]);
  for (const [integrationId, tools] of byIntegration) {
    const on = await api().integrations.enableWriteTools(integrationId, tools);
    for (const tool of on) out.push({ integrationId, tool });
  }
  return out;
}

/** The change tools a card will allow, by readable name; each asks before it runs. */
function ChangesToAllow({ refs }: { readonly refs: readonly ToolRef[] }) {
  const t = useT();
  return (
    <div className="chat-tools is-changes">
      <span>{t("chat.changesToAllow")}</span>
      <ul>
        {refs.map((r) => (
          <li key={`${r.integrationId}/${r.tool}`} title={`${r.integrationId}/${r.tool}`}>
            {toolLabel(r.integrationId, r.tool, t.locale)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function MissingRow({
  m,
  pick,
  integrationId,
  onConnect,
  onPick,
}: {
  readonly m: DraftMissing;
  readonly pick: Pick | undefined;
  readonly integrationId: string | undefined;
  readonly onConnect: () => void;
  readonly onPick: (integrationId: string) => void;
}) {
  const t = useT();
  const nav = useNav();
  if (pick?.state === "loading") {
    return (
      <li className="chat-missing-row is-busy">
        <Spinner />
        <span>{t("chat.findingTools")}</span>
      </li>
    );
  }
  if (pick?.state === "ready") {
    return pick.tools.length > 0 ? (
      <li className="chat-tools">
        <span>
          {t("chat.toolsToTurnOn")} <span className="muted">({pick.name})</span>
        </span>
        <ul>
          {pick.tools.map((tool, i) => (
            <li key={tool} title={tool}>
              {pick.labels[i] ?? tool}
            </li>
          ))}
        </ul>
      </li>
    ) : (
      <li className="chat-missing-row">
        <Icon name="warning" />
        <span>{t("chat.noCandidates")}</span>
        <Button
          small
          variant="ghost"
          onClick={() => integrationId && nav.push({ screen: "integration", id: integrationId })}
        >
          {t("chat.openIntegration")}
        </Button>
      </li>
    );
  }
  if (m.kind === "not-connected") {
    const entry = catalogEntry(m.name);
    const name = entry?.name ?? m.name;
    return (
      <li className="chat-missing-row">
        <Icon name="warning" />
        <span>{t("chat.notConnected", { name })}</span>
        {entry ? (
          <Button small variant="primary" icon="plug" onClick={onConnect}>
            {t("chat.connectTo", { name: t.locale === "tr" ? trDative(name) : name })}
          </Button>
        ) : (
          <Button small variant="ghost" onClick={() => nav.push({ screen: "integration-new" })}>
            {t("chat.connect")}
          </Button>
        )}
        {pick?.state === "failed" ? <ErrorText error={t.message(pick.error)} /> : null}
      </li>
    );
  }
  return (
    <li className="chat-missing-row">
      <Icon name="warning" />
      <span>{t("chat.noReadTools", { name: m.name })}</span>
      <Button small variant="ghost" onClick={() => onPick(m.integrationId)}>
        {pick?.state === "failed" ? t("common.retry") : t("chat.turnOn")}
      </Button>
    </li>
  );
}

// Update --------------------------------------------------------------------------

function UpdateCard({
  result,
  settled,
  onSettled,
}: { readonly result: Extract<AssistantResult, { kind: "update" }> } & Settled) {
  const t = useT();
  const nav = useNav();
  const apply = useMutation();
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [done, setDone] = useState(settled !== undefined);
  // Changed since the card was made: Apply would be refused again.
  const [stale, setStale] = useState(false);
  const rows = automationDiff(result.before, result.after, t);
  const { writeTools } = result;
  return (
    <div className="chat-card">
      <div className="chat-card-title">{t("chat.update.title", { name: result.before.name })}</div>
      {result.summary ? <p className="chat-card-line">{result.summary}</p> : null}
      <ul className="chat-diff">
        {rows.map((row) => (
          <li key={row.label}>
            <span className="chat-diff-label">{row.label}:</span> <span>{row.from}</span>
            <span> → </span>
            <strong>{row.to}</strong>
          </li>
        ))}
      </ul>
      {writeTools.length > 0 && !done ? <ChangesToAllow refs={writeTools} /> : null}
      {errors.map((e) => (
        <ErrorText key={e} error={t.message(e)} />
      ))}
      <ErrorText error={apply.error} />
      {done ? (
        <p className="chat-done">
          <Icon name="check" /> {t("chat.applied")}
        </p>
      ) : stale ? null : (
        <div className="chat-card-actions">
          <Button
            variant="primary"
            small
            icon="check"
            busy={apply.busy}
            onClick={async () => {
              setErrors([]);
              // The editor's save, with the same checks, and only onto the
              // automation as it was when this card was made.
              const saved = await apply.run(async () => {
                // The user's click allows the new change tools as "asks first";
                // any that could not be turned on are left out of the actions.
                const on = await enableWrites(writeTools);
                const key = (r: ToolRef) => `${r.integrationId}/${r.tool}`;
                const added = new Set(writeTools.map(key));
                const allowed = new Set(on.map(key));
                const after = {
                  ...result.after,
                  actionTools: result.after.actionTools.filter(
                    (r) => !added.has(key(r)) || allowed.has(key(r)),
                  ),
                };
                return api().automations.save(after, result.automationId, result.version);
              });
              if (!saved) return;
              if (saved.ok) {
                setDone(true);
                onSettled(true);
              } else {
                setErrors(saved.errors);
                if (saved.conflict) setStale(true);
              }
            }}
          >
            {writeTools.length > 0 ? t("chat.enableAndApply") : t("chat.apply")}
          </Button>
          <Button
            small
            icon="pencil"
            onClick={() =>
              nav.push({ screen: "editor", id: result.automationId, draft: result.after })
            }
          >
            {t("chat.edit")}
          </Button>
        </div>
      )}
    </div>
  );
}

// Commands ----------------------------------------------------------------------------

const COMMAND_ICONS: Record<AssistantCommand, IconName> = {
  pause: "stop",
  resume: "play",
  runNow: "play",
  testRun: "flask",
  delete: "trash",
};

function CommandCard({
  result,
  settled,
  onSettled,
}: {
  readonly result: Extract<AssistantResult, { kind: AssistantCommand }>;
} & Settled) {
  const t = useT();
  const nav = useNav();
  const op = useMutation();
  const [done, setDone] = useState<{ runId?: string } | null>(
    (settled as { runId?: string } | undefined) ?? null,
  );
  const { kind, automationId } = result;

  const act = async () => {
    const outcome = await op.run(async () => {
      switch (kind) {
        case "pause":
        case "resume":
          await api().automations.setEnabled(automationId, kind === "resume");
          return {};
        case "runNow":
        case "testRun": {
          const started =
            kind === "runNow"
              ? await api().automations.runNow(automationId)
              : await api().automations.dryRun(automationId);
          if ("error" in started) throw new Error(started.error);
          return { runId: started.runId };
        }
        case "delete":
          await api().automations.remove(automationId);
          return {};
      }
    });
    if (outcome) {
      setDone(outcome);
      onSettled(outcome);
    }
  };

  const doneText =
    kind === "pause"
      ? t("chat.done.pause")
      : kind === "resume"
        ? t("chat.done.resume")
        : kind === "delete"
          ? t("chat.done.delete")
          : t("chat.done.run");

  return (
    <div className={cx("chat-card", kind === "delete" && "is-danger")}>
      <div className="chat-card-title">{result.name}</div>
      {result.summary ? <p className="chat-card-line">{result.summary}</p> : null}
      <ErrorText error={op.error ? t.message(op.error) : null} />
      {done ? (
        <p className="chat-done">
          <Icon name="check" /> {doneText}
          {done.runId ? (
            <Button
              small
              variant="ghost"
              onClick={() => done.runId && nav.push({ screen: "run", runId: done.runId })}
            >
              {t("chat.openRun")}
            </Button>
          ) : null}
        </p>
      ) : (
        <div className="chat-card-actions">
          {kind === "delete" ? (
            // Asks first, in the app.
            <InlineConfirm
              label={t("chat.cmd.delete")}
              prompt={t("chat.deleteConfirm")}
              confirmLabel={t("chat.deleteYes")}
              busy={op.busy}
              onConfirm={() => void act()}
            />
          ) : (
            <Button
              variant="primary"
              small
              icon={COMMAND_ICONS[kind]}
              busy={op.busy}
              onClick={() => void act()}
            >
              {t(`chat.cmd.${kind}`)}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
