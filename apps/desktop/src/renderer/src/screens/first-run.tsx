import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ProviderKind } from "../../../shared/api.js";
import { api, useMutation, useQuery } from "../data.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { Button, ErrorText, Field, LoadError, Loading } from "../ui/ui.js";
import { AssistantChat } from "./assistant.js";
import { RunDetail } from "./runs.js";

/**
 * First launch as one chat box. Before it, and only when no AI provider is
 * ready, one-click choices among the CLIs found on this computer or an OpenAI
 * key. The old step-by-step setup is one link away.
 */
export function FirstRun({
  onClose,
  onStepByStep,
}: {
  readonly onClose: () => void;
  readonly onStepByStep: () => void;
}) {
  const t = useT();
  const nav = useNav();
  const data = useQuery(["providers", "settings"], async () => {
    const [settings, providers] = await Promise.all([
      api().settings.get(),
      api().providers.status(),
    ]);
    return { settings, providers };
  });
  const finish = useMutation();
  const [created, setCreated] = useState<string | null>(null);

  const done = async () => {
    const ok = await finish.run(async () => {
      await api().settings.update({ onboardingDone: true });
      return true;
    });
    if (!ok) return;
    onClose();
    nav.setTab("inbox");
  };

  let body: ReactNode;
  if (!data.data) {
    body = data.error ? <LoadError error={data.error} onRetry={data.reload} /> : <Loading />;
  } else {
    const { settings, providers } = data.data;
    const ready = providers.some(
      (p) => p.kind === settings.defaultProvider && p.status.state === "ready",
    );
    body = !ready ? (
      <ProviderChoice providers={providers} />
    ) : created ? (
      <TryIt automationId={created} onDone={done} busy={finish.busy} />
    ) : (
      <>
        <Heading text={t("assistant.heading")} />
        <AssistantChat page label={t("assistant.label")} onCreated={setCreated} />
      </>
    );
  }

  return (
    <div className="onboarding first-run">
      <header className="onboarding-head">
        <span className="brand">
          <Icon name="bird" size={18} />
          Cronbird
        </span>
        <span className="first-run-links">
          <button type="button" className="link-btn" onClick={onStepByStep}>
            {t("firstRun.stepByStep")}
          </button>
          <Button small variant="ghost" busy={finish.busy} onClick={done}>
            {t("onboarding.skip")}
          </Button>
        </span>
      </header>
      <main className="onboarding-scroll">
        <div className="onboarding-body first-run-body">
          {body}
          <ErrorText error={finish.error} />
        </div>
      </main>
    </div>
  );
}

function Heading({ text }: { readonly text: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus moves when the step changes
  useEffect(() => {
    ref.current?.focus();
  }, [text]);
  return (
    <h2 ref={ref} tabIndex={-1} className="first-run-title">
      {text}
    </h2>
  );
}

/** How to install Claude or Codex, in this project's own docs (opens in the browser). */
const INSTALL_STEPS_URL = "https://github.com/EsraMulkpinar/cronbird/blob/main/docs/providers.md";

/** Step A: one click to use a CLI found on this computer, or an OpenAI key. */
function ProviderChoice({
  providers,
}: {
  readonly providers: Awaited<ReturnType<ReturnType<typeof api>["providers"]["status"]>>;
}) {
  const t = useT();
  const choose = useMutation();
  const [keyOpen, setKeyOpen] = useState(false);
  const [key, setKey] = useState("");
  const found = (kind: ProviderKind) =>
    providers.some((p) => p.kind === kind && p.status.state === "ready");
  const use = (kind: ProviderKind) =>
    choose.run(() => api().settings.update({ defaultProvider: kind }));
  const clis = (["claude-cli", "codex-cli"] as const).filter(found);
  // Found but not usable yet (too old, or not signed in): say why, not "not found".
  const hints = providers.flatMap((p) =>
    p.kind !== "openai-api" &&
    (p.status.state === "unsupported" || p.status.state === "needs-setup")
      ? [p.status.hint]
      : [],
  );

  return (
    <div className="first-run-choice">
      <Heading text={t("firstRun.provider")} />
      {clis.length === 0 && hints.length === 0 ? (
        <div className="first-run-missing">
          <p className="muted">{t("firstRun.noCli")}</p>
          <button
            type="button"
            className="link-btn"
            onClick={() => void choose.run(() => api().app.openExternal(INSTALL_STEPS_URL))}
          >
            {t("firstRun.installSteps")}
          </button>
        </div>
      ) : null}
      {hints.map((hint) => (
        <p key={hint} className="muted">
          {t.message(hint)}
        </p>
      ))}
      <div className="first-run-buttons">
        {clis.map((kind, i) => (
          <Button
            key={kind}
            variant={i === 0 ? "primary" : "default"}
            busy={choose.busy}
            onClick={() => void use(kind)}
          >
            {kind === "claude-cli" ? t("firstRun.useClaude") : t("firstRun.useCodex")}
          </Button>
        ))}
        {keyOpen ? null : (
          <Button icon="key" onClick={() => setKeyOpen(true)}>
            {t("firstRun.openAiKey")}
          </Button>
        )}
      </div>
      {keyOpen ? (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!key.trim()) return;
            await choose.run(async () => {
              await api().providers.setOpenAiKey(key.trim());
              await api().settings.update({ defaultProvider: "openai-api" });
            });
          }}
        >
          <Field label={t("firstRun.keyLabel")}>
            {(id, d) => (
              <input
                id={id}
                aria-describedby={d}
                className="input mono"
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            )}
          </Field>
          <button type="submit" className="btn btn-primary" disabled={!key.trim() || choose.busy}>
            {t("firstRun.save")}
          </button>
        </form>
      ) : null}
      <ErrorText error={choose.error ? t.message(choose.error) : null} />
    </div>
  );
}

/** After the first automation: a test run, then the inbox. */
function TryIt({
  automationId,
  onDone,
  busy,
}: {
  readonly automationId: string;
  readonly onDone: () => void;
  readonly busy: boolean;
}) {
  const t = useT();
  const start = useMutation();
  const [runId, setRunId] = useState<string | null>(null);
  return (
    <div className="first-run-try">
      <Heading text={t("chat.created")} />
      <p className="step-lead">{t("onboarding.dryRun.body")}</p>
      {runId ? <RunDetail runId={runId} /> : null}
      <div className="first-run-buttons">
        {runId ? null : (
          <Button
            variant="primary"
            icon="flask"
            busy={start.busy}
            onClick={async () => {
              const result = await start.run(() => api().automations.dryRun(automationId));
              if (!result) return;
              if ("error" in result) start.setError(result.error);
              else setRunId(result.runId);
            }}
          >
            {t("chat.tryNow")}
          </Button>
        )}
        <Button variant={runId ? "primary" : "default"} icon="inbox" busy={busy} onClick={onDone}>
          {t("chat.toInbox")}
        </Button>
      </div>
      <ErrorText error={start.error ? t.message(start.error) : null} />
    </div>
  );
}
