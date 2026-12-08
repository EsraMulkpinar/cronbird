import { useEffect, useId, useRef, useState } from "react";
import type { TemplateView } from "../../../shared/api.js";
import { api, useMutation, useQuery } from "../data.js";
import type { MessageKey } from "../i18n.js";
import { useT } from "../locale.js";
import { HowItWorks } from "../ui/how-it-works.js";
import { Icon } from "../ui/icons.js";
import { Button, ErrorText, LoadError, Loading } from "../ui/ui.js";
import { TemplatePicker } from "./automations.js";
import { AutomationEditor } from "./editor.js";
import { IntegrationEditor, IntegrationForm, ToolTable } from "./integrations.js";
import { RunDetail } from "./runs.js";
import { ProviderList } from "./settings.js";

const STEPS: readonly MessageKey[] = [
  "onboarding.step.welcome",
  "onboarding.step.provider",
  "onboarding.step.integration",
  "onboarding.step.tools",
  "onboarding.step.template",
  "onboarding.step.dryRun",
];

export function Onboarding({ onClose }: { readonly onClose: () => void }) {
  const t = useT();
  const [step, setStep] = useState(0);
  const [integrationId, setIntegrationId] = useState<string | null>(null);
  const [template, setTemplate] = useState<TemplateView | "blank" | null>(null);
  const [automationId, setAutomationId] = useState<string | null>(null);
  const finish = useMutation();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const editorFormId = useId();

  // biome-ignore lint/correctness/useExhaustiveDependencies: focus moves when the step changes
  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  const done = async () => {
    const ok = await finish.run(async () => {
      await api().settings.update({ onboardingDone: true });
      return true;
    });
    if (ok) onClose();
  };
  const next = () => setStep((s) => Math.min(s + 1, STEPS.length - 1));
  const onIntegrationSaved = (id: string) => {
    setIntegrationId(id);
    api()
      .integrations.refresh(id)
      .catch(() => undefined);
    next();
  };
  const back = () => setStep((s) => Math.max(s - 1, 0));
  const title = STEPS[step] ?? "onboarding.step.welcome";

  return (
    <div className="onboarding">
      <header className="onboarding-head">
        <span className="brand">
          <Icon name="bird" size={18} />
          Cronbird
        </span>
        <Button small variant="ghost" busy={finish.busy} onClick={done}>
          {t("onboarding.skip")}
        </Button>
      </header>
      <ol className="steps" aria-label={t("onboarding.progress")}>
        {STEPS.map((key, i) => (
          <li
            key={key}
            className={i === step ? "is-current" : i < step ? "is-done" : undefined}
            aria-current={i === step ? "step" : undefined}
          >
            <span className="sr-only">{t(key)}</span>
          </li>
        ))}
      </ol>
      <main className="onboarding-scroll">
        <div className="onboarding-body">
          <p className="muted">{t("onboarding.stepOf", { n: step + 1, total: STEPS.length })}</p>
          <h2 ref={headingRef} tabIndex={-1}>
            {t(title)}
          </h2>

          {step === 0 ? (
            <div className="welcome">
              <p>{t("onboarding.welcome.body")}</p>
              <HowItWorks />
              <ul className="promises">
                <li>
                  <Icon name="check" />
                  {t("onboarding.promise.click")}
                </li>
                <li>
                  <Icon name="check" />
                  {t("onboarding.promise.noData")}
                </li>
                <li>
                  <Icon name="check" />
                  {t("onboarding.promise.byo")}
                </li>
              </ul>
            </div>
          ) : null}

          {step === 1 ? (
            <div>
              <p>{t("onboarding.provider.body")}</p>
              <ProviderList />
            </div>
          ) : null}

          {step === 2 ? (
            <div>
              <p>{t("onboarding.integration.body")}</p>
              {integrationId ? (
                // Back from the tools step: edit the integration just added.
                <IntegrationEditor id={integrationId} onSaved={onIntegrationSaved} />
              ) : (
                <IntegrationForm onSaved={onIntegrationSaved} />
              )}
            </div>
          ) : null}

          {step === 3 ? <ToolsStep integrationId={integrationId} onBack={back} /> : null}

          {step === 4 ? (
            template === null ? (
              <div>
                <p>{t("onboarding.template.body")}</p>
                <TemplatePicker onPick={setTemplate} onBlank={() => setTemplate("blank")} />
              </div>
            ) : (
              <div>
                <Button small variant="ghost" icon="back" onClick={() => setTemplate(null)}>
                  {t("onboarding.template.other")}
                </Button>
                <AutomationEditor
                  // Back from the dry run and saving again updates the same automation.
                  id={automationId ?? undefined}
                  template={template === "blank" ? undefined : template}
                  formId={editorFormId}
                  onSaved={(id) => {
                    setAutomationId(id);
                    next();
                  }}
                />
              </div>
            )
          ) : null}

          {step === 5 ? <DryRunStep automationId={automationId} /> : null}

          <ErrorText error={finish.error} />
        </div>
      </main>
      <footer className="onboarding-foot">
        {step > 0 ? (
          <Button variant="ghost" icon="back" onClick={back}>
            {t("common.back")}
          </Button>
        ) : (
          <span />
        )}
        {step === STEPS.length - 1 ? (
          <Button variant="primary" icon="check" busy={finish.busy} onClick={done}>
            {t("onboarding.finish")}
          </Button>
        ) : step === 4 && template !== null ? (
          <button type="submit" form={editorFormId} className="btn btn-primary">
            <Icon name="check" />
            {t("editor.saveContinue")}
          </button>
        ) : step === 2 || step === 4 ? (
          <Button onClick={next}>{t("onboarding.skipStep")}</Button>
        ) : (
          <Button variant="primary" onClick={next}>
            {step === 0 ? t("onboarding.start") : t("common.next")}
          </Button>
        )}
      </footer>
    </div>
  );
}

function ToolsStep({
  integrationId,
  onBack,
}: {
  readonly integrationId: string | null;
  readonly onBack: () => void;
}) {
  const t = useT();
  const q = useQuery(["integrations"], () => api().integrations.list());
  const ops = useMutation();
  if (!q.data) return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  const views = integrationId ? q.data.filter((v) => v.integration.id === integrationId) : q.data;
  return (
    <div>
      <p>{t("onboarding.tools.body")}</p>
      {views.length === 0 ? <p className="muted">{t("onboarding.tools.none")}</p> : null}
      {views.map((view) => {
        const { connection } = view;
        const empty = view.integration.tools.length === 0;
        return (
          <div key={view.integration.id}>
            <h3 className="section-title">{view.integration.name}</h3>
            {connection.state === "error" ? (
              <div className="banner is-fail" role="alert">
                <Icon name="warning" />
                <span className="banner-text">
                  <span className="banner-title">{t("onboarding.tools.error")}</span>
                  <span className="banner-detail pre">{t.message(connection.error)}</span>
                </span>
                <Button
                  small
                  icon="refresh"
                  busy={ops.busy}
                  onClick={() => ops.run(() => api().integrations.refresh(view.integration.id))}
                >
                  {t("common.retry")}
                </Button>
                <Button small variant="ghost" onClick={onBack}>
                  {t("common.back")}
                </Button>
              </div>
            ) : connection.state === "needs-auth" ? (
              <div className="banner">
                <Icon name="key" />
                <span className="banner-text">{t("integration.needsAuth")}</span>
                <Button
                  small
                  variant="primary"
                  busy={ops.busy}
                  onClick={() => ops.run(() => api().integrations.authorize(view.integration.id))}
                >
                  {t("integrations.authorize")}
                </Button>
              </div>
            ) : connection.state !== "connected" && empty ? (
              <Loading label={t("onboarding.tools.connecting")} />
            ) : null}
            <ErrorText error={ops.error} />
            {empty && connection.state !== "connected" ? null : <ToolTable view={view} />}
          </div>
        );
      })}
    </div>
  );
}

function DryRunStep({ automationId }: { readonly automationId: string | null }) {
  const t = useT();
  const mutation = useMutation();
  const [runId, setRunId] = useState<string | null>(null);
  if (!automationId) return <p className="muted">{t("onboarding.dryRun.none")}</p>;
  return (
    <div>
      <p>{t("onboarding.dryRun.body")}</p>
      {runId ? (
        <RunDetail runId={runId} />
      ) : (
        <Button
          variant="primary"
          icon="flask"
          busy={mutation.busy}
          onClick={async () => {
            const result = await mutation.run(() => api().automations.dryRun(automationId));
            if (!result) return;
            if ("error" in result) mutation.setError(result.error);
            else setRunId(result.runId);
          }}
        >
          {t("onboarding.dryRun.start")}
        </Button>
      )}
      <ErrorText error={mutation.error} />
    </div>
  );
}
