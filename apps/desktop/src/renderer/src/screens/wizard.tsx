import { useMemo, useState } from "react";
import type { IntegrationView, TemplateView } from "../../../shared/api.js";
import { api, useMutation, useQuery } from "../data.js";
import { cx, type SchedulePreset, scheduleText, weekdayName } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import {
  Button,
  Disclosure,
  ErrorText,
  Field,
  LoadError,
  Loading,
  Page,
  TimeSelect,
} from "../ui/ui.js";
import { byReadiness, readinessText } from "./automations.js";
import {
  type EditorData,
  type FieldErrors,
  type Form,
  formInput,
  initialForm,
  scheduleCron,
  serverErrors,
  ToolPicker,
  usable,
  useSchedulePreview,
} from "./editor.js";
import { readToolsOff, toolLabel } from "./integrations.js";

const STEPS = 4;

interface WizardData extends EditorData {
  readonly templates: readonly TemplateView[];
}

/**
 * A new automation, one question per screen: what, where, how often, then
 * a summary to save. Editing keeps the single-page editor.
 */
export function NewAutomationScreen() {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["integrations", "providers"], async (): Promise<WizardData> => {
    const [settings, providers, integrations, templates] = await Promise.all([
      api().settings.get(),
      api().providers.status(),
      api().integrations.list(),
      api().templates.list(),
    ]);
    return { settings, providers, integrations, view: null, templates };
  });
  if (!q.data) {
    return (
      <Page title={t("editor.newTitle")} onBack={nav.pop}>
        {q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />}
      </Page>
    );
  }
  return <Wizard data={q.data} />;
}

/** Read tools that are on, per integration id. */
const readsOf = (data: EditorData, id: string) =>
  usable(data.integrations, "read")
    .filter((u) => u.key.startsWith(`${id}/`))
    .map((u) => u.key);

function Wizard({ data }: { readonly data: WizardData }) {
  const t = useT();
  const nav = useNav();
  const connected = data.integrations.filter((v) => v.connection.state === "connected");
  const [step, setStep] = useState(1);
  const [template, setTemplate] = useState<TemplateView | "custom" | null>(null);
  const [blank] = useState<Form>(() => {
    // Where to look is step 2's question; one connected integration is the answer.
    const only = connected.length === 1 ? connected[0] : undefined;
    return {
      ...initialForm(data, undefined, t.locale),
      readTools: only ? readsOf(data, only.integration.id) : [],
    };
  });
  const [form, setForm] = useState<Form>(blank);
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useMutation();
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => {
      const { [key]: _gone, general: _general, ...rest } = e;
      return rest;
    });
  };
  const cron = scheduleCron(form);
  const preview = useSchedulePreview(cron, form.timeZone);

  const pickTemplate = (picked: TemplateView) => {
    setTemplate(picked);
    setForm(initialForm(data, picked, t.locale));
    setErrors({});
    setStep(2);
  };

  const next = () => {
    const found: FieldErrors = {};
    if (step === 1) {
      if (!form.name.trim()) found.name = t("editor.error.name");
      if (!form.prompt.trim()) found.prompt = t("editor.error.prompt");
    }
    if (step === 2 && form.readTools.length === 0) found.readTools = t("editor.needsReadTool");
    if (step === 3) {
      if (form.preset === "days" && form.weekdays.length === 0)
        found.weekdays = t("editor.error.noDay");
      else if (preview && !preview.ok) found.cron = t("editor.previewError");
    }
    setErrors(found);
    if (Object.keys(found).length === 0) setStep(step + 1);
  };

  const submit = async (tryNow: boolean) => {
    setErrors({});
    const result = await save.run(() => api().automations.save(formInput(form)));
    if (!result) return;
    if (!result.ok) {
      setErrors(serverErrors(result.errors, t));
      return;
    }
    if (tryNow) {
      const run = await save.run(() => api().automations.dryRun(result.id));
      if (run && !("error" in run)) {
        nav.replace({ screen: "run", runId: run.runId });
        return;
      }
    }
    nav.replace({ screen: "runs", automationId: result.id });
  };

  const canNext = step === 1 ? template !== null : step === 2 ? form.readTools.length > 0 : true;
  const footer = (
    <>
      <Button variant="ghost" onClick={nav.pop}>
        {t("common.cancel")}
      </Button>
      <span className="foot-spacer" />
      {step > 1 ? <Button onClick={() => setStep(step - 1)}>{t("common.back")}</Button> : null}
      {step < STEPS ? (
        <Button variant="primary" disabled={!canNext} onClick={next}>
          {t("common.next")}
        </Button>
      ) : (
        <>
          <Button busy={save.busy} onClick={() => void submit(false)}>
            {t("editor.save")}
          </Button>
          <Button variant="primary" icon="flask" busy={save.busy} onClick={() => void submit(true)}>
            {t("wizard.saveTry")}
          </Button>
        </>
      )}
    </>
  );

  return (
    <Page
      title={t("editor.newTitle")}
      sub={
        <span className="wizard-progress" role="img" aria-label={t("wizard.stepOf", { n: step })}>
          {step}/{STEPS}
        </span>
      }
      onBack={nav.pop}
      footer={footer}
    >
      <div className="wizard">
        {step === 1 ? (
          <WhatStep
            data={data}
            template={template}
            form={form}
            errors={errors}
            onTemplate={pickTemplate}
            onCustom={() => {
              if (template !== "custom") setForm(blank);
              setTemplate("custom");
            }}
            onSet={set}
          />
        ) : step === 2 ? (
          <WhereStep
            data={data}
            connected={connected}
            template={template === "custom" ? null : template}
            form={form}
            error={errors.readTools ?? null}
            onSet={set}
          />
        ) : step === 3 ? (
          <WhenStep form={form} errors={errors} preview={preview} onForm={setForm} onSet={set} />
        ) : (
          <SummaryStep data={data} form={form} errors={errors} onSet={set} />
        )}
        <ErrorText error={save.error} />
      </div>
    </Page>
  );
}

function WhatStep({
  data,
  template,
  form,
  errors,
  onTemplate,
  onCustom,
  onSet,
}: {
  readonly data: WizardData;
  readonly template: TemplateView | "custom" | null;
  readonly form: Form;
  readonly errors: FieldErrors;
  readonly onTemplate: (template: TemplateView) => void;
  readonly onCustom: () => void;
  readonly onSet: <K extends keyof Form>(key: K, value: Form[K]) => void;
}) {
  const t = useT();
  const nav = useNav();
  const sorted = byReadiness(data.templates, data.integrations);
  return (
    <section aria-labelledby="wizard-what">
      <h3 id="wizard-what" className="wizard-question">
        {t("wizard.what")}
      </h3>
      <ul className="wizard-cards">
        {sorted.list.map((tpl) => {
          const ready = sorted.ready.has(tpl.id);
          return (
            <li key={tpl.id}>
              <button
                type="button"
                className={cx(
                  "wizard-card",
                  template !== "custom" && template?.id === tpl.id && "is-picked",
                )}
                onClick={() => onTemplate(tpl)}
              >
                <span className="wizard-card-title">{tpl.name}</span>
                <span className="wizard-card-body">{tpl.description}</span>
                <span className={cx("wizard-card-tag", ready && "is-ready")}>
                  {readinessText(tpl, sorted, t)}
                </span>
              </button>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            className={cx("wizard-card", "is-custom", template === "custom" && "is-picked")}
            aria-expanded={template === "custom"}
            onClick={onCustom}
          >
            <span className="wizard-card-title">
              <Icon name="pencil" size={14} /> {t("wizard.custom")}
            </span>
            <span className="wizard-card-body">{t("wizard.customHint")}</span>
          </button>
        </li>
      </ul>
      {template === "custom" ? (
        <div className="wizard-custom">
          <Field label={t("editor.name")} error={errors.name ?? null}>
            {(id, d) => (
              <input
                id={id}
                aria-describedby={d}
                aria-invalid={errors.name ? true : undefined}
                className="input"
                value={form.name}
                onChange={(e) => onSet("name", e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("editor.prompt")}
            hint={t("editor.promptHint")}
            error={errors.prompt ?? null}
          >
            {(id, d) => (
              <textarea
                id={id}
                aria-describedby={d}
                aria-invalid={errors.prompt ? true : undefined}
                className="input prompt"
                rows={5}
                value={form.prompt}
                onChange={(e) => onSet("prompt", e.target.value)}
              />
            )}
          </Field>
        </div>
      ) : null}
      <p className="hint wizard-aside">
        {t("wizard.assistantLead")}{" "}
        <button type="button" className="link-btn" onClick={() => nav.setTab("assistant")}>
          {t("wizard.assistantLink")}
        </button>
        {" · "}
        <button
          type="button"
          className="link-btn"
          onClick={() => nav.replace({ screen: "editor" })}
        >
          {t("wizard.fullForm")}
        </button>
      </p>
    </section>
  );
}

function WhereStep({
  data,
  connected,
  template,
  form,
  error,
  onSet,
}: {
  readonly data: WizardData;
  readonly connected: readonly IntegrationView[];
  readonly template: TemplateView | null;
  readonly form: Form;
  readonly error: string | null;
  readonly onSet: <K extends keyof Form>(key: K, value: Form[K]) => void;
}) {
  const t = useT();
  const nav = useNav();
  const enable = useMutation();
  const inUse = (id: string) => form.readTools.some((k) => k.startsWith(`${id}/`));
  const named = new Set(
    (template?.suggestedReadTools ?? []).map((ref) => ref.slice(ref.indexOf("/") + 1)),
  );
  // The template's tools this app has, on or off.
  const namedHere = (view: IntegrationView) =>
    view.integration.tools.filter((tool) => named.has(tool.name));
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        connected
          .filter((v) => inUse(v.integration.id) || namedHere(v).length > 0)
          .map((v) => v.integration.id),
      ),
  );
  const toggle = (view: IntegrationView) => {
    const id = view.integration.id;
    const next = new Set(picked);
    const others = form.readTools.filter((k) => !k.startsWith(`${id}/`));
    if (next.has(id)) {
      next.delete(id);
      onSet("readTools", others);
    } else {
      next.add(id);
      // The template's tools when it names some here (even if they are still
      // off: unrelated tools would not do its job), else every read tool that is on.
      const on = readsOf(data, id);
      const fromTemplate = on.filter((k) => named.has(k.slice(k.indexOf("/") + 1)));
      onSet("readTools", [...others, ...(namedHere(view).length > 0 ? fromTemplate : on)]);
    }
    setPicked(next);
  };
  /** Turns on only the template's read tools that are off here, then uses them. */
  const turnOn = async (id: string, names: readonly string[]) => {
    const enabled = await enable.run(() => api().integrations.enableReadTools(id, names));
    if (!enabled) return;
    const keys = enabled.map((name) => `${id}/${name}`);
    onSet("readTools", [...form.readTools, ...keys.filter((k) => !form.readTools.includes(k))]);
  };
  return (
    <section aria-labelledby="wizard-where">
      <h3 id="wizard-where" className="wizard-question">
        {t("wizard.where")}
      </h3>
      {connected.length === 0 ? (
        <div className="wizard-empty">
          <p className="muted">{t("wizard.noIntegrations")}</p>
          <Button
            variant="primary"
            icon="plug"
            onClick={() => nav.push({ screen: "integration-new" })}
          >
            {t("wizard.connect")}
          </Button>
        </div>
      ) : (
        <ul className="wizard-cards is-stacked">
          {connected.map((view) => {
            const id = view.integration.id;
            const on = picked.has(id);
            return (
              <li key={id} className={cx("wizard-place", on && "is-picked")}>
                <button
                  type="button"
                  className={cx("wizard-card", on && "is-picked")}
                  aria-pressed={on}
                  onClick={() => toggle(view)}
                >
                  <span className="wizard-card-title">
                    <span className={cx("wizard-check", on && "is-on")} aria-hidden="true">
                      {on ? <Icon name="check" size={12} /> : null}
                    </span>
                    {view.integration.name}
                  </span>
                </button>
                {on ? (
                  <TemplateToolsOff
                    view={view}
                    named={named}
                    busy={enable.busy}
                    onTurnOn={turnOn}
                  />
                ) : null}
                {on ? (
                  <ToolPicker
                    integrations={[view]}
                    cls="read"
                    title={t("editor.readTools")}
                    error={null}
                    selected={form.readTools.filter((k) => k.startsWith(`${id}/`))}
                    onChange={(next) =>
                      onSet("readTools", [
                        ...form.readTools.filter((k) => !k.startsWith(`${id}/`)),
                        ...next,
                      ])
                    }
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <ErrorText error={enable.error} />
      {error ? <p className="field-error">{error}</p> : null}
      {connected.length > 0 && form.readTools.length === 0 ? (
        <p className="hint">{t("editor.needsReadTool")}</p>
      ) : null}
    </section>
  );
}

/** "This automation reads with A and B, which are off here · Turn them on". */
function TemplateToolsOff({
  view,
  named,
  busy,
  onTurnOn,
}: {
  readonly view: IntegrationView;
  readonly named: ReadonlySet<string>;
  readonly busy: boolean;
  readonly onTurnOn: (id: string, names: readonly string[]) => void;
}) {
  const t = useT();
  const off = readToolsOff(view.integration.tools).filter((tool) => named.has(tool.name));
  if (off.length === 0) return null;
  return (
    <p className="hint tool-off-line">
      {t.plural("wizard.templateToolsOff", off.length, {
        tools: off.map((tool) => toolLabel(tool, t.locale)).join(", "),
      })}
      {" · "}
      <button
        type="button"
        className="link-btn"
        disabled={busy}
        onClick={() =>
          onTurnOn(
            view.integration.id,
            off.map((tool) => tool.name),
          )
        }
      >
        {t("wizard.turnOnThese")}
      </button>
    </p>
  );
}

type Choice = "daily" | "weekdays" | "weekly" | "hourly" | "fewTimes";
const CHOICES: readonly Choice[] = ["daily", "weekdays", "weekly", "hourly", "fewTimes"];
/** Monday first, as people read a week. */
const WEEK: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

function choiceOf(form: Form): Choice | null {
  switch (form.preset) {
    case "daily":
      return "daily";
    case "weekdays":
      return "weekdays";
    case "days":
      return "weekly";
    case "hours":
      return Number(form.every) === 1 ? "hourly" : "fewTimes";
    default:
      return null;
  }
}

function applyChoice(form: Form, choice: Choice): Form {
  const preset: Record<Choice, SchedulePreset> = {
    daily: "daily",
    weekdays: "weekdays",
    weekly: "days",
    hourly: "hours",
    fewTimes: "hours",
  };
  const base = { ...form, preset: preset[choice] };
  if (choice === "weekly")
    return { ...base, weekdays: form.weekdays.length === 1 ? form.weekdays : [1] };
  if (choice === "hourly" || choice === "fewTimes") {
    const time = form.preset === "hours" ? form.time : "09:00";
    return { ...base, every: choice === "hourly" ? "1" : "3", time, until: "18:00", days: "1-5" };
  }
  return base;
}

/** "Today 09:00", "Tomorrow 09:00", "Mon 09:00", in the automation's time zone. */
function plainWhen(iso: string, t: ReturnType<typeof useT>, timeZone: string, now: Date): string {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
  const when = new Date(iso);
  const time = new Intl.DateTimeFormat(t.locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(when);
  if (day(when) === day(now)) return t("wizard.today", { time });
  if (day(when) === day(new Date(now.getTime() + 86_400_000)))
    return t("wizard.tomorrow", { time });
  const close = when.getTime() - now.getTime() < 6 * 86_400_000;
  const date = new Intl.DateTimeFormat(t.locale, {
    weekday: "short",
    ...(close ? {} : { day: "numeric", month: "short" }),
    timeZone,
  }).format(when);
  return `${date} ${time}`;
}

function WhenStep({
  form,
  errors,
  preview,
  onForm,
  onSet,
}: {
  readonly form: Form;
  readonly errors: FieldErrors;
  readonly preview: ReturnType<typeof useSchedulePreview>;
  readonly onForm: (update: (f: Form) => Form) => void;
  readonly onSet: <K extends keyof Form>(key: K, value: Form[K]) => void;
}) {
  const t = useT();
  const chosen = choiceOf(form);
  const now = useMemo(() => new Date(), []);
  const timeInput = (label: string, key: "time" | "until") => (
    <Field label={label}>
      {(id) => <TimeSelect id={id} value={form[key]} onChange={(v) => onSet(key, v)} />}
    </Field>
  );
  return (
    <section aria-labelledby="wizard-when">
      <h3 id="wizard-when" className="wizard-question">
        {t("wizard.when")}
      </h3>
      <div className="wizard-choices">
        {CHOICES.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={chosen === c}
            className={cx("wizard-choice", chosen === c && "is-picked")}
            onClick={() => onForm((f) => applyChoice(f, c))}
          >
            {t(`wizard.choice.${c}`)}
          </button>
        ))}
      </div>
      {chosen ? (
        <div className="grid2 wizard-when-fields">
          {chosen === "weekly" ? (
            <Field label={t("wizard.day")} error={errors.weekdays ?? null}>
              {(id) => (
                <select
                  id={id}
                  className="input"
                  value={String(form.weekdays[0] ?? 1)}
                  onChange={(e) => onSet("weekdays", [Number(e.target.value)])}
                >
                  {WEEK.map((d) => (
                    <option key={d} value={String(d)}>
                      {weekdayName(d, t.locale, "long")}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ) : null}
          {chosen === "hourly" || chosen === "fewTimes" ? (
            <>
              {timeInput(t("editor.from"), "time")}
              {timeInput(t("editor.until"), "until")}
            </>
          ) : (
            timeInput(t("editor.time"), "time")
          )}
        </div>
      ) : null}
      <p className="wizard-next" aria-live="polite">
        {preview?.ok
          ? t("wizard.nextRuns", {
              list: preview.next
                .slice(0, 3)
                .map((iso) => plainWhen(iso, t, form.timeZone, now))
                .join(", "),
            })
          : preview
            ? null
            : t("common.loading")}
      </p>
      {errors.cron || (preview && !preview.ok) ? (
        <p className="field-error">{errors.cron ?? t("editor.previewError")}</p>
      ) : null}
      <Disclosure
        className="schedule-advanced"
        summary={t("wizard.advanced")}
        defaultOpen={form.preset === "custom" || form.preset === "hourly"}
      >
        <Field label={t("editor.cron")} hint={t("editor.cronHint")}>
          {(id, d) => (
            <input
              id={id}
              aria-describedby={d}
              className="input mono"
              spellCheck={false}
              value={form.preset === "custom" ? form.cron : scheduleCron(form)}
              onChange={(e) => onForm((f) => ({ ...f, preset: "custom", cron: e.target.value }))}
            />
          )}
        </Field>
      </Disclosure>
    </section>
  );
}

function SummaryStep({
  data,
  form,
  errors,
  onSet,
}: {
  readonly data: WizardData;
  readonly form: Form;
  readonly errors: FieldErrors;
  readonly onSet: <K extends keyof Form>(key: K, value: Form[K]) => void;
}) {
  const t = useT();
  const schedule = scheduleText(scheduleCron(form), t);
  const places = data.integrations
    .filter((v) => form.readTools.some((k) => k.startsWith(`${v.integration.id}/`)))
    .map((v) => v.integration.name);
  const what = form.description.trim() || form.prompt.trim().split("\n")[0] || "";
  const messages = Object.values(errors).filter(Boolean);
  return (
    <section aria-labelledby="wizard-summary">
      <h3 id="wizard-summary" className="wizard-question">
        {t("wizard.summary")}
      </h3>
      <div className="wizard-summary">
        <div className="wizard-card-title">{form.name}</div>
        <p className="wizard-summary-line">
          {[schedule, places.join(", "), what].filter(Boolean).join(" · ")}
        </p>
      </div>
      {messages.length > 0 ? (
        <div className="error-list" role="alert">
          <div className="error-list-title">
            <Icon name="warning" />
            {t("editor.errors")}
          </div>
          {messages.map((m) => (
            <p key={m} className="pre">
              {m}
            </p>
          ))}
        </div>
      ) : null}
      {/* Most automations only read; suggesting changes is a step further. */}
      <Disclosure className="suggest-changes" summary={t("editor.suggestChanges")}>
        <ToolPicker
          integrations={data.integrations}
          cls="write"
          title={t("editor.actionTools")}
          error={errors.actionTools ?? null}
          selected={form.actionTools}
          onChange={(v) => onSet("actionTools", v)}
        />
      </Disclosure>
      <p className="hint">{t("wizard.saveHint")}</p>
    </section>
  );
}
