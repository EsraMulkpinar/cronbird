import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  AutomationInput,
  AutomationView,
  IntegrationView,
  ProviderInfo,
  ProviderKind,
  SchedulePreview,
  Settings,
  TemplateView,
} from "../../../shared/api.js";
import { api, useMutation, useQuery } from "../data.js";
import {
  cx,
  dateTime,
  detectPreset,
  errorMessage,
  presetCron,
  providerLabel,
  type ScheduleDays,
  type SchedulePreset,
  weekdayName,
  windowHours,
} from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import {
  Button,
  Disclosure,
  ErrorText,
  Field,
  InlineConfirm,
  LoadError,
  Loading,
  Page,
  Section,
  Toggle,
} from "../ui/ui.js";
import { readToolsOff, toolLabel } from "./integrations.js";

export function EditorScreen({
  id,
  template,
  draft,
}: {
  readonly id?: string | undefined;
  readonly template?: TemplateView | undefined;
  /** An unsaved automation to start from (from "describe it"). */
  readonly draft?: AutomationInput | undefined;
}) {
  const nav = useNav();
  return (
    <AutomationEditor
      id={id}
      template={template}
      draft={draft}
      // A new automation opens on its own page, where "Try it now" waits.
      onSaved={(saved) => (id ? nav.pop() : nav.replace({ screen: "runs", automationId: saved }))}
      onDeleted={nav.pop}
      onBack={nav.pop}
    />
  );
}

export interface EditorData {
  readonly settings: Settings;
  readonly providers: readonly ProviderInfo[];
  readonly integrations: readonly IntegrationView[];
  readonly view: AutomationView | null;
}

/**
 * The automation form. Inside a screen (onBack given) it is a page with its
 * buttons in the footer; in onboarding it is a plain form.
 */
export function AutomationEditor({
  id,
  template,
  draft,
  onSaved,
  onDeleted,
  onBack,
  formId,
}: {
  readonly id?: string | undefined;
  readonly template?: TemplateView | undefined;
  readonly draft?: AutomationInput | undefined;
  readonly onSaved: (id: string) => void;
  readonly onDeleted?: () => void;
  readonly onBack?: () => void;
  /** Set when the caller renders the submit button itself (onboarding's footer). */
  readonly formId?: string;
}) {
  const t = useT();
  const q = useQuery(
    ["integrations", "providers"],
    async (): Promise<EditorData> => {
      const [settings, providers, integrations, view] = await Promise.all([
        api().settings.get(),
        api().providers.status(),
        api().integrations.list(),
        id ? api().automations.get(id) : Promise.resolve(null),
      ]);
      return { settings, providers, integrations, view };
    },
    id ?? template?.id ?? draft?.name ?? "",
  );
  const title = id ? t("editor.editTitle") : t("editor.newTitle");
  if (!q.data) {
    const wait = q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
    return onBack ? (
      <Page title={title} onBack={onBack}>
        {wait}
      </Page>
    ) : (
      wait
    );
  }
  return (
    <EditorForm
      data={q.data}
      id={id}
      template={template}
      draft={draft}
      title={title}
      onSaved={onSaved}
      {...(onDeleted ? { onDeleted } : {})}
      {...(onBack ? { onBack } : {})}
      {...(formId ? { formId } : {})}
    />
  );
}

export interface Form {
  name: string;
  description: string;
  enabled: boolean;
  provider: ProviderKind;
  model: string;
  preset: SchedulePreset;
  time: string;
  every: string;
  until: string;
  days: ScheduleDays;
  weekdays: readonly number[];
  cron: string;
  timeZone: string;
  catchUp: string;
  readTools: readonly string[];
  actionTools: readonly string[];
  timeout: string;
  budget: string;
  maxItems: string;
  maxToolCalls: string;
  language: string;
  prompt: string;
}

const refKey = (r: { integrationId: string; tool: string }) => `${r.integrationId}/${r.tool}`;

export function usable(integrations: readonly IntegrationView[], cls: "read" | "write") {
  const keys: { key: string; tool: string }[] = [];
  for (const { integration } of integrations) {
    for (const tool of integration.tools) {
      if (tool.class === cls && tool.reviewedHash === tool.hash) {
        keys.push({ key: `${integration.id}/${tool.name}`, tool: tool.name });
      }
    }
  }
  return keys;
}

export function initialForm(
  data: EditorData,
  template: TemplateView | undefined,
  locale: string,
  draft?: AutomationInput,
): Form {
  const a = draft ?? data.view?.automation;
  if (a) {
    const { every, ...parts } = detectPreset(a.schedule.cron);
    return {
      name: a.name,
      description: a.description,
      enabled: a.enabled,
      provider: a.provider,
      model: a.model,
      ...parts,
      every: String(every),
      cron: a.schedule.cron,
      timeZone: a.schedule.timeZone,
      catchUp: String(a.schedule.catchUpMinutes),
      readTools: a.readTools.map(refKey),
      actionTools: a.actionTools.map(refKey),
      timeout: String(a.limits.timeoutSeconds),
      budget: String(a.limits.maxBudgetUsd),
      maxItems: String(a.limits.maxItems),
      maxToolCalls: String(a.limits.maxToolCalls),
      language: a.language,
      prompt: a.prompt,
    };
  }
  const cron = template?.schedule.cron ?? "0 9 * * 1-5";
  const { every, ...parts } = detectPreset(cron);
  const pick = (names: readonly string[] | undefined, cls: "read" | "write") => {
    const available = usable(data.integrations, cls);
    // Templates name tools as "<placeholder integration>/<tool>"; match the
    // tool name, preferring an integration with the same id.
    return (names ?? []).flatMap((ref) => {
      const slash = ref.indexOf("/");
      const integrationId = slash > 0 ? ref.slice(0, slash) : "";
      const tool = slash > 0 ? ref.slice(slash + 1) : ref;
      const match =
        available.find((u) => u.key === `${integrationId}/${tool}`) ??
        available.find((u) => u.tool === tool);
      return match ? [match.key] : [];
    });
  };
  // A blank automation starts with every reviewed read tool when there are
  // only a few: reading changes nothing, and it can be unticked.
  const usableRead = usable(data.integrations, "read");
  const readTools = template
    ? pick(template.suggestedReadTools, "read")
    : usableRead.length <= 6
      ? usableRead.map((u) => u.key)
      : [];
  return {
    name: template?.name ?? "",
    description: template?.description ?? "",
    enabled: true,
    provider: data.settings.defaultProvider,
    model: "",
    ...parts,
    every: String(every),
    cron,
    // Template schedules mean local time; their "UTC" is only a placeholder.
    timeZone: data.settings.defaultTimeZone,
    catchUp: String(template?.schedule.catchUpMinutes ?? 60),
    readTools,
    actionTools: pick(template?.suggestedActionTools, "write"),
    timeout: "300",
    budget: "0.5",
    maxItems: "20",
    maxToolCalls: "40",
    language: locale,
    prompt: template?.prompt ?? "",
  };
}

/** What a template needs that is not connected yet: none of its read tools match. */
function unmatchedNeeds(data: EditorData, template: TemplateView | undefined): readonly string[] {
  if (!template || template.suggestedReadTools.length === 0) return [];
  const available = usable(data.integrations, "read").map((u) => u.tool);
  const anyMatch = template.suggestedReadTools.some((ref) =>
    available.includes(ref.slice(ref.indexOf("/") + 1)),
  );
  return anyMatch ? [] : template.needs;
}

function timeZones(current: string): readonly string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    zones = [];
  }
  if (!zones.includes("UTC")) zones = ["UTC", ...zones];
  return zones.includes(current) ? zones : [current, ...zones];
}

export type FieldErrors = Partial<Record<keyof Form | "general", string>>;

/** Fields under "More options": an error in one opens it. */
const HIDDEN_FIELDS = [
  "description",
  "language",
  "model",
  "catchUp",
  "timeout",
  "budget",
  "maxItems",
  "maxToolCalls",
] as const satisfies readonly (keyof Form)[];

export const scheduleCron = (f: Form) =>
  presetCron(
    {
      preset: f.preset,
      time: f.time,
      every: Number(f.every),
      until: f.until,
      days: f.days,
      weekdays: f.weekdays,
    },
    f.cron,
  );

/** Fields whose errors the schedule preview reports. */
const SCHEDULE_FIELDS: readonly (keyof Form)[] = [
  "preset",
  "time",
  "every",
  "until",
  "days",
  "weekdays",
  "cron",
];

export const NUMBER_FIELDS = {
  timeoutSeconds: "timeout",
  maxBudgetUsd: "budget",
  maxItems: "maxItems",
  maxToolCalls: "maxToolCalls",
  catchUpMinutes: "catchUp",
} as const;

/** The form as the main process takes it. */
export function formInput(form: Form): AutomationInput {
  const toRef = (key: string) => {
    const slash = key.indexOf("/");
    return { integrationId: key.slice(0, slash), tool: key.slice(slash + 1) };
  };
  return {
    name: form.name.trim(),
    description: form.description.trim(),
    enabled: form.enabled,
    provider: form.provider,
    model: form.model.trim(),
    schedule: {
      cron: scheduleCron(form),
      timeZone: form.timeZone,
      catchUpMinutes: Number(form.catchUp),
    },
    readTools: form.readTools.map(toRef),
    actionTools: form.actionTools.map(toRef),
    limits: {
      timeoutSeconds: Number(form.timeout),
      maxBudgetUsd: Number(form.budget),
      maxItems: Number(form.maxItems),
      maxToolCalls: Number(form.maxToolCalls),
    },
    language: form.language,
    prompt: form.prompt,
  };
}

/** Turns the main process's "path: message" errors into friendly messages next to fields. */
export function serverErrors(errors: readonly string[], t: ReturnType<typeof useT>): FieldErrors {
  const out: FieldErrors = {};
  const unmapped: string[] = [];
  for (const raw of errors) {
    const colon = raw.indexOf(":");
    const path = colon > 0 ? raw.slice(0, colon).trim() : "";
    const head = path.split(".");
    const last = head[head.length - 1] ?? "";
    if (path === "name") out.name = t("editor.error.name");
    else if (path === "description") out.description = t("editor.error.invalid");
    else if (path === "prompt" || raw.startsWith("the instructions"))
      out.prompt = raw.includes("longer") ? t("editor.error.promptLong") : t("editor.error.prompt");
    else if (path === "schedule" && raw.includes("time zone"))
      out.timeZone = t("editor.error.timeZone");
    else if (path === "schedule.timeZone") out.timeZone = t("editor.error.timeZone");
    else if (path.startsWith("schedule.catchUpMinutes"))
      out.catchUp = t("editor.notANumber", { field: t("editor.field.catchUpMinutes") });
    else if (path.startsWith("schedule")) out.cron = t("editor.previewError");
    else if (head[0] === "limits" && last in NUMBER_FIELDS) {
      const key = last as keyof typeof NUMBER_FIELDS;
      out[NUMBER_FIELDS[key]] = t("editor.notANumber", { field: t(`editor.field.${key}`) });
    } else if (path.startsWith("readTools")) out.readTools = t("editor.error.tools");
    else if (path.startsWith("actionTools") || raw.startsWith("a tool cannot be both"))
      out.actionTools = raw.startsWith("a tool cannot be both")
        ? t("editor.error.overlap")
        : t("editor.error.tools");
    else if (path === "provider" || path === "model") out.model = t("editor.error.invalid");
    else if (path === "language") out.language = t("editor.error.invalid");
    else unmapped.push(raw);
  }
  if (unmapped.length > 0) out.general = t("editor.error.general", { detail: unmapped.join("; ") });
  return out;
}

function EditorForm({
  data,
  id,
  template,
  draft,
  title,
  onSaved,
  onDeleted,
  onBack,
  formId: outerFormId,
}: {
  readonly data: EditorData;
  readonly id: string | undefined;
  readonly template: TemplateView | undefined;
  readonly draft?: AutomationInput | undefined;
  readonly title: string;
  readonly onSaved: (id: string) => void;
  readonly onDeleted?: () => void;
  readonly onBack?: () => void;
  readonly formId?: string;
}) {
  const t = useT();
  const nav = useNav();
  const ownFormId = useId();
  const formId = outerFormId ?? ownFormId;
  const [form, setForm] = useState<Form>(() => initialForm(data, template, t.locale, draft));
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useMutation();
  const remove = useMutation();
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [failedSaves, setFailedSaves] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(form.actionTools.length > 0);
  const clearError = (keys: readonly (keyof Form)[]) =>
    setErrors((e) => {
      if (!keys.some((k) => k in e)) return e;
      const next = { ...e };
      for (const k of keys) delete next[k];
      return next;
    });
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    // An error goes away once its field is edited; Save checks again.
    clearError(SCHEDULE_FIELDS.includes(key) ? SCHEDULE_FIELDS : [key]);
  };

  // Unsaved changes: leaving the screen asks first, inside the window.
  const initial = useRef(form);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial.current);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const done = useRef(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const stayRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!onBack) return;
    return nav.guard((leave) => {
      if (done.current || !dirtyRef.current) return true;
      setLeaving(() => leave);
      return false;
    });
  }, [nav, onBack]);
  useEffect(() => {
    if (leaving) stayRef.current?.focus();
  }, [leaving]);

  // After a failed Save, show the first problem: its field, else the summary.
  useEffect(() => {
    if (failedSaves === 0) return;
    const firstError = formRef.current?.querySelector<HTMLElement>(".field-error");
    const control = firstError?.parentElement?.querySelector<HTMLElement>(
      "input:not(:disabled), textarea, select",
    );
    const target = control ?? summaryRef.current;
    if (!target) return;
    target.scrollIntoView?.({ block: "center" });
    target.focus({ preventScroll: true });
  }, [failedSaves]);

  const cron = scheduleCron(form);
  const zones = useMemo(() => timeZones(form.timeZone), [form.timeZone]);
  const preview = useSchedulePreview(cron, form.timeZone);
  const needsReadTool = form.enabled && form.readTools.length === 0;

  const submit = async () => {
    const numbers = {
      timeoutSeconds: Number(form.timeout),
      maxBudgetUsd: Number(form.budget),
      maxItems: Number(form.maxItems),
      maxToolCalls: Number(form.maxToolCalls),
      catchUpMinutes: Number(form.catchUp),
    };
    const found: FieldErrors = {};
    if (needsReadTool) found.readTools = t("editor.needsReadTool");
    if (!form.name.trim()) found.name = t("editor.error.name");
    if (!form.prompt.trim()) found.prompt = t("editor.error.prompt");
    if (form.preset === "days" && form.weekdays.length === 0)
      found.weekdays = t("editor.error.noDay");
    else if (preview && !preview.ok) {
      if (form.preset === "custom") found.cron = t("editor.previewError");
      else found.preset = t("editor.previewError");
    }
    for (const [k, v] of Object.entries(numbers)) {
      const key = k as keyof typeof numbers;
      if (form[NUMBER_FIELDS[key]].trim() === "" || !Number.isFinite(v) || v < 0)
        found[NUMBER_FIELDS[key]] = t("editor.notANumber", { field: t(`editor.field.${key}`) });
    }
    if (Object.keys(found).length > 0) {
      setErrors(found);
      setFailedSaves((n) => n + 1);
      return;
    }
    const input = formInput(form);
    setErrors({});
    const result = await save.run(() => api().automations.save(input, id));
    if (!result) return;
    if (result.ok) {
      done.current = true;
      onSaved(result.id);
    } else {
      setErrors(serverErrors(result.errors, t));
      setFailedSaves((n) => n + 1);
    }
  };

  const hasErrors = Object.keys(errors).length > 0;
  const buttons = (
    <>
      {id && onDeleted ? (
        <InlineConfirm
          small={false}
          label={t("editor.delete")}
          prompt={t("editor.deleteConfirm")}
          confirmLabel={t("editor.deleteYes")}
          busy={remove.busy}
          onConfirm={async () => {
            const ok = await remove.run(async () => {
              await api().automations.remove(id);
              return true;
            });
            if (ok) {
              done.current = true;
              onDeleted();
            }
          }}
        />
      ) : null}
      <span className="foot-spacer" />
      {needsReadTool ? (
        <span className="hint foot-hint" id={`${formId}-save-hint`}>
          {t("editor.needsReadTool")}
        </span>
      ) : null}
      <button
        type="submit"
        form={formId}
        className="btn btn-primary"
        disabled={save.busy || needsReadTool}
        aria-busy={save.busy || undefined}
        aria-describedby={needsReadTool ? `${formId}-save-hint` : undefined}
      >
        {save.busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="check" />}
        {t("editor.save")}
      </button>
    </>
  );

  // A template already says what to look for, so its instructions wait under
  // "More options"; a blank automation starts with them.
  const promptUpFront = !template || id !== undefined;
  const hidden: readonly (keyof Form)[] = promptUpFront
    ? HIDDEN_FIELDS
    : [...HIDDEN_FIELDS, "prompt"];
  const hiddenError = hidden.some((k) => errors[k]);
  const providerNotReady =
    data.providers.find((p) => p.kind === form.provider)?.status.state !== "ready";
  const missingNeeds = id ? [] : unmatchedNeeds(data, template);
  const promptField = (
    <Field label={t("editor.prompt")} hint={t("editor.promptHint")} error={errors.prompt ?? null}>
      {(fid, d) => (
        <textarea
          id={fid}
          aria-describedby={d}
          aria-invalid={errors.prompt ? true : undefined}
          className="input mono prompt"
          rows={promptUpFront ? 8 : 14}
          spellCheck={false}
          value={form.prompt}
          onChange={(e) => set("prompt", e.target.value)}
        />
      )}
    </Field>
  );
  const body = (
    <form
      ref={formRef}
      id={formId}
      noValidate
      className="editor"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {hasErrors ? (
        <div className="error-list" role="alert" ref={summaryRef} tabIndex={-1}>
          <div className="error-list-title">
            <Icon name="warning" />
            {t("editor.errors")}
          </div>
          {errors.general ? <p className="pre">{errors.general}</p> : null}
        </div>
      ) : null}
      <ErrorText error={save.error ?? remove.error} />

      <Field label={t("editor.name")} error={errors.name ?? null}>
        {(fid, d) => (
          <input
            id={fid}
            aria-describedby={d}
            aria-invalid={errors.name ? true : undefined}
            className="input"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
          />
        )}
      </Field>

      {promptUpFront ? promptField : null}

      <Section title={t("editor.schedule")}>
        <ScheduleFields
          form={form}
          errors={errors}
          zones={zones}
          onSet={set}
          onPreset={(preset) => {
            setForm((f) => ({
              ...f,
              preset,
              // Custom starts from the schedule shown so far.
              cron: preset === "custom" ? scheduleCron(f) : f.cron,
            }));
            clearError(SCHEDULE_FIELDS);
          }}
          onCron={(value) => {
            setForm((f) => ({ ...f, preset: "custom", cron: value }));
            clearError(SCHEDULE_FIELDS);
          }}
        />
        <SchedulePreviewBox preview={preview} timeZone={form.timeZone} />
      </Section>

      <Section title={t("editor.tools")} description={t("editor.toolsHint")}>
        {missingNeeds.length > 0 && form.readTools.length === 0 ? (
          <div className="banner" role="note">
            <Icon name="plug" />
            <span className="banner-text">
              {t("editor.connectFirst", { needs: missingNeeds.join(", ") })}
            </span>
            <Button small onClick={() => nav.push({ screen: "integration-new" })}>
              {t("editor.connect")}
            </Button>
          </div>
        ) : null}
        <ToolPicker
          integrations={data.integrations}
          cls="read"
          title={t("editor.readTools")}
          // Said once, next to Save, until a Save attempt puts it here too.
          error={errors.readTools ?? null}
          selected={form.readTools}
          onChange={(v) => set("readTools", v)}
        />
        {/* Most automations only read; suggesting changes is a step further. */}
        <Disclosure
          className="suggest-changes"
          summary={t("editor.suggestChanges")}
          open={suggestOpen || errors.actionTools !== undefined}
          onOpenChange={setSuggestOpen}
        >
          <ToolPicker
            integrations={data.integrations}
            cls="write"
            title={t("editor.actionTools")}
            error={errors.actionTools ?? null}
            selected={form.actionTools}
            onChange={(v) => set("actionTools", v)}
          />
        </Disclosure>
      </Section>

      <Disclosure
        className="more-options"
        summary={t("editor.more")}
        open={moreOpen || hiddenError || providerNotReady}
        onOpenChange={setMoreOpen}
      >
        <Field label={t("editor.description")} error={errors.description ?? null}>
          {(fid, d) => (
            <input
              id={fid}
              aria-describedby={d}
              aria-invalid={errors.description ? true : undefined}
              className="input"
              value={form.description}
              onChange={(e) => set("description", e.target.value)}
            />
          )}
        </Field>
        <Toggle
          label={t("editor.enabled")}
          hint={t("editor.enabledHint")}
          checked={form.enabled}
          onChange={(v) => set("enabled", v)}
        />
        <div className="field">
          <span className="field-label">{t("editor.provider")}</span>
          <ProviderPicker
            providers={data.providers}
            value={form.provider}
            onChange={(p) => set("provider", p)}
          />
        </div>
        {promptUpFront ? null : promptField}
        <Field
          label={t("editor.language")}
          hint={t("editor.languageHint")}
          error={errors.language ?? null}
        >
          {(fid, d) => (
            <select
              id={fid}
              aria-describedby={d}
              className="input"
              value={form.language}
              onChange={(e) => set("language", e.target.value)}
            >
              <option value="en">English</option>
              <option value="tr">Türkçe</option>
              {form.language !== "en" && form.language !== "tr" ? (
                <option value={form.language}>{form.language}</option>
              ) : null}
            </select>
          )}
        </Field>
        <div className="grid2">
          <Field
            label={t("editor.model")}
            hint={t("editor.modelHint")}
            error={errors.model ?? null}
          >
            {(fid, d) => (
              <input
                id={fid}
                aria-describedby={d}
                className="input"
                value={form.model}
                onChange={(e) => set("model", e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("editor.catchUp")}
            hint={t("editor.catchUpHint")}
            error={errors.catchUp ?? null}
          >
            {(fid, d) => (
              <input
                id={fid}
                aria-describedby={d}
                type="number"
                min={0}
                aria-invalid={errors.catchUp ? true : undefined}
                className="input"
                value={form.catchUp}
                onChange={(e) => set("catchUp", e.target.value)}
              />
            )}
          </Field>
        </div>
        <h4 className="sub-title">{t("editor.limits")}</h4>
        <div className="grid4">
          <NumberField
            label={t("editor.field.timeoutSeconds")}
            error={errors.timeout ?? null}
            value={form.timeout}
            onChange={(v) => set("timeout", v)}
          />
          <NumberField
            label={t("editor.field.maxBudgetUsd")}
            error={errors.budget ?? null}
            value={form.budget}
            step="0.05"
            onChange={(v) => set("budget", v)}
          />
          <NumberField
            label={t("editor.field.maxItems")}
            error={errors.maxItems ?? null}
            value={form.maxItems}
            onChange={(v) => set("maxItems", v)}
          />
          <NumberField
            label={t("editor.field.maxToolCalls")}
            error={errors.maxToolCalls ?? null}
            value={form.maxToolCalls}
            onChange={(v) => set("maxToolCalls", v)}
          />
        </div>
      </Disclosure>

      {onBack || outerFormId ? null : <div className="form-footer">{buttons}</div>}
    </form>
  );

  const footer = leaving ? (
    <div
      className="leave-confirm"
      role="alertdialog"
      aria-labelledby={`${formId}-leave`}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        setLeaving(null);
      }}
    >
      <span id={`${formId}-leave`}>{t("editor.unsaved")}</span>
      <span className="foot-spacer" />
      <button
        ref={stayRef}
        type="button"
        className="btn btn-default"
        onClick={() => setLeaving(null)}
      >
        {t("editor.keepEditing")}
      </button>
      <Button
        variant="danger"
        onClick={() => {
          done.current = true;
          const leave = leaving;
          setLeaving(null);
          leave();
        }}
      >
        {t("editor.leave")}
      </Button>
    </div>
  ) : (
    buttons
  );

  return onBack ? (
    <Page title={title} onBack={onBack} footer={footer}>
      {body}
    </Page>
  ) : (
    body
  );
}

/** Friendly choices first; the cron expression and time zone wait under Advanced. */
const PRESETS: readonly SchedulePreset[] = ["weekdays", "daily", "days", "hours"];
/** Monday first, as people read a week. */
const WEEK: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

function ScheduleFields({
  form,
  errors,
  zones,
  onSet,
  onPreset,
  onCron,
}: {
  readonly form: Form;
  readonly errors: FieldErrors;
  readonly zones: readonly string[];
  readonly onSet: <K extends keyof Form>(key: K, value: Form[K]) => void;
  readonly onPreset: (preset: SchedulePreset) => void;
  readonly onCron: (cron: string) => void;
}) {
  const t = useT();
  const [advanced, setAdvanced] = useState(form.preset === "custom");
  const [fromHour = 9, fromMinute = 0] = form.time.split(":").map(Number);
  const every = Number(form.every) || 1;
  // Older files may use presets the menu no longer offers; keep them selectable.
  const presets = [
    ...PRESETS,
    ...(form.preset === "hourly" ? (["hourly"] as const) : []),
    ...(form.preset === "custom" ? (["custom"] as const) : []),
  ];
  // "Last run" offers only hours the window reaches, so what it says is exact.
  const reachable = windowHours(fromHour, (fromHour + 23) % 24, every).slice(1);
  const untilHour = Number(form.until.split(":")[0]);
  const shownUntil = windowHours(fromHour, untilHour, every).at(-1) ?? reachable[0] ?? fromHour;
  const timeField = (label: string) => (
    <Field label={label}>
      {(fid) => (
        <input
          id={fid}
          type="time"
          className="input"
          value={form.time}
          onChange={(e) => onSet("time", e.target.value)}
        />
      )}
    </Field>
  );
  return (
    <>
      <div className="grid2">
        <Field label={t("editor.repeat")} error={errors.preset ?? null}>
          {(fid) => (
            <select
              id={fid}
              className="input"
              aria-invalid={errors.preset ? true : undefined}
              value={form.preset}
              onChange={(e) => onPreset(e.target.value as SchedulePreset)}
            >
              {presets.map((p) => (
                <option key={p} value={p}>
                  {t(`schedule.preset.${p}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        {form.preset === "weekdays" || form.preset === "daily" || form.preset === "days"
          ? timeField(t("editor.time"))
          : null}
        {form.preset === "hours" ? (
          <>
            <Field label={t("editor.every")}>
              {(fid) => (
                <select
                  id={fid}
                  className="input"
                  value={form.every}
                  onChange={(e) => onSet("every", e.target.value)}
                >
                  {[1, 2, 3, 4, 6].map((n) => (
                    <option key={n} value={String(n)}>
                      {t.plural("schedule.every", n)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {timeField(t("editor.from"))}
            <Field label={t("editor.until")}>
              {(fid) => (
                <select
                  id={fid}
                  className="input"
                  value={String(shownUntil)}
                  onChange={(e) =>
                    onSet(
                      "until",
                      `${String(Number(e.target.value)).padStart(2, "0")}:${String(fromMinute).padStart(2, "0")}`,
                    )
                  }
                >
                  {reachable.map((h) => (
                    <option key={h} value={String(h)}>
                      {`${String(h).padStart(2, "0")}:${String(fromMinute).padStart(2, "0")}`}
                      {h < fromHour ? ` ${t("editor.nextDay")}` : ""}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t("editor.days")}>
              {(fid) => (
                <select
                  id={fid}
                  className="input"
                  value={form.days}
                  onChange={(e) => onSet("days", e.target.value as ScheduleDays)}
                >
                  <option value="1-5">{t("editor.days.weekdays")}</option>
                  <option value="*">{t("editor.days.all")}</option>
                </select>
              )}
            </Field>
          </>
        ) : null}
      </div>
      {form.preset === "days" ? (
        <fieldset className="day-picker" aria-invalid={errors.weekdays ? true : undefined}>
          <legend className="field-label">{t("editor.days")}</legend>
          <div className="day-chips">
            {WEEK.map((d) => {
              const on = form.weekdays.includes(d);
              return (
                <label key={d} className={cx("day-chip", on && "is-on")}>
                  <input
                    type="checkbox"
                    className="day-chip-input"
                    checked={on}
                    aria-label={weekdayName(d, t.locale, "long")}
                    onChange={(e) =>
                      onSet(
                        "weekdays",
                        e.target.checked
                          ? [...form.weekdays, d].sort((a, b) => a - b)
                          : form.weekdays.filter((x) => x !== d),
                      )
                    }
                  />
                  <span aria-hidden="true">{weekdayName(d, t.locale)}</span>
                </label>
              );
            })}
          </div>
          {errors.weekdays ? <p className="field-error">{errors.weekdays}</p> : null}
        </fieldset>
      ) : null}
      <Disclosure
        className="schedule-advanced"
        summary={t("editor.advanced")}
        open={advanced || Boolean(errors.cron) || Boolean(errors.timeZone)}
        onOpenChange={setAdvanced}
      >
        <div className="grid2">
          <Field label={t("editor.timeZone")} error={errors.timeZone ?? null}>
            {(fid) => (
              <select
                id={fid}
                className="input"
                value={form.timeZone}
                onChange={(e) => onSet("timeZone", e.target.value)}
              >
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t("editor.cron")} hint={t("editor.cronHint")} error={errors.cron ?? null}>
            {(fid, d) => (
              <input
                id={fid}
                aria-describedby={d}
                aria-invalid={errors.cron ? true : undefined}
                className="input mono"
                value={form.preset === "custom" ? form.cron : scheduleCron(form)}
                spellCheck={false}
                onChange={(e) => onCron(e.target.value)}
              />
            )}
          </Field>
        </div>
      </Disclosure>
    </>
  );
}

function NumberField({
  label,
  value,
  onChange,
  step,
  error,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (v: string) => void;
  readonly step?: string;
  readonly error: string | null;
}) {
  return (
    <Field label={label} error={error}>
      {(fid) => (
        <input
          id={fid}
          type="number"
          min={0}
          step={step ?? "1"}
          aria-invalid={error ? true : undefined}
          className="input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

function ProviderPicker({
  providers,
  value,
  onChange,
}: {
  readonly providers: readonly ProviderInfo[];
  readonly value: ProviderKind;
  readonly onChange: (p: ProviderKind) => void;
}) {
  const t = useT();
  const name = useId();
  return (
    <div className="tiles" role="radiogroup" aria-label={t("editor.provider")}>
      {providers.map((p) => {
        const ready = p.status.state === "ready";
        return (
          <label
            key={p.kind}
            className={cx("tile", !ready && "is-disabled")}
            title={ready ? undefined : t.message(p.status.hint)}
          >
            <input
              type="radio"
              name={name}
              value={p.kind}
              checked={value === p.kind}
              disabled={!ready}
              onChange={() => onChange(p.kind)}
            />
            <span className="tile-title">{providerLabel(p.kind, t)}</span>
            <span className="tile-body">
              {p.status.state === "ready"
                ? `${p.status.version}${p.status.warning ? ` · ${p.status.warning}` : ""}`
                : t(`providerState.${p.status.state}`)}
            </span>
          </label>
        );
      })}
    </div>
  );
}

export function useSchedulePreview(cron: string, timeZone: string): SchedulePreview | null {
  const [preview, setPreview] = useState<SchedulePreview | null>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      api()
        .automations.previewSchedule(cron, timeZone)
        .then(
          (p) => live && setPreview(p),
          (e: unknown) => live && setPreview({ ok: false, error: errorMessage(e), next: [] }),
        );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [cron, timeZone]);
  return preview;
}

function SchedulePreviewBox({
  preview,
  timeZone,
}: {
  readonly preview: SchedulePreview | null;
  readonly timeZone: string;
}) {
  const t = useT();
  return (
    <div className="preview" aria-live="polite">
      <span className="preview-title">{t("editor.preview", { zone: timeZone })}</span>
      {!preview ? (
        <span className="muted">{t("common.loading")}</span>
      ) : preview.ok ? (
        <ol>
          {preview.next.slice(0, 3).map((iso) => (
            <li key={iso}>
              <time dateTime={iso}>{dateTime(iso, t.locale, timeZone)}</time>
            </li>
          ))}
        </ol>
      ) : (
        <p className="field-error preview-error">{t("editor.previewError")}</p>
      )}
    </div>
  );
}

/** Above this many tools to add, the picker gets a search field. */
const SEARCH_FROM = 8;

/**
 * The tools of one class the automation uses: small chips, and "Add a tool"
 * for a searchable list of the tools that are on with that class, grouped by
 * integration. Off tools are not listed; for reads, one line per integration
 * says how many are off and turns on the read-only ones (never write tools).
 */
export function ToolPicker({
  integrations,
  cls,
  title,
  error,
  selected,
  onChange,
}: {
  readonly integrations: readonly IntegrationView[];
  readonly cls: "read" | "write";
  readonly title: string;
  readonly error: string | null;
  readonly selected: readonly string[];
  readonly onChange: (next: readonly string[]) => void;
}) {
  const t = useT();
  const nav = useNav();
  const enable = useMutation();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const listId = useId();

  type Row = { key: string; label: string; description: string; reason: string | null };
  const byKey = new Map<string, Row>();
  const groups: { id: string; name: string; rows: Row[]; off: readonly string[] }[] = [];
  for (const { integration } of integrations) {
    const rows: Row[] = [];
    for (const tool of integration.tools) {
      const reviewed = tool.reviewedHash === tool.hash;
      const reason = !reviewed
        ? t(tool.reviewedHash === null ? "editor.reason.blocked" : "editor.reason.review")
        : tool.class === "blocked"
          ? t("editor.reason.blocked")
          : tool.class !== cls
            ? t(cls === "read" ? "editor.reason.isWrite" : "editor.reason.isRead")
            : null;
      const row = {
        key: `${integration.id}/${tool.name}`,
        label: toolLabel(tool),
        description: tool.description,
        reason,
      };
      byKey.set(row.key, row);
      if (reason === null) rows.push(row);
    }
    const off = cls === "read" ? readToolsOff(integration.tools).map((x) => x.name) : [];
    groups.push({ id: integration.id, name: integration.name, rows, off });
  }
  const chips = selected.map(
    (key) =>
      byKey.get(key) ?? { key, label: key, description: "", reason: t("editor.reason.missing") },
  );
  const q = query.trim().toLowerCase();
  const addable = groups.map((g) => ({
    ...g,
    rows: g.rows.filter(
      (r) =>
        !selected.includes(r.key) &&
        (!q || [r.key, r.label, r.description].some((x) => x.toLowerCase().includes(q))),
    ),
  }));
  const addableCount = groups.reduce(
    (n, g) => n + g.rows.filter((r) => !selected.includes(r.key)).length,
    0,
  );
  const usableCount = groups.reduce((n, g) => n + g.rows.length, 0);

  return (
    <fieldset className="tool-picker" aria-invalid={error ? true : undefined}>
      <legend>{title}</legend>
      {error ? <p className="field-error">{error}</p> : null}
      {integrations.length === 0 ? <p className="muted">{t("editor.noTools")}</p> : null}
      <div className="tool-chips">
        {chips.map((chip) => (
          <span
            key={chip.key}
            className={cx("tool-chip", chip.reason && "is-off")}
            title={chip.reason ? `${chip.key}: ${chip.reason}` : chip.key}
          >
            {chip.label}
            {chip.reason ? <span className="reason">{chip.reason}</span> : null}
            <button
              type="button"
              className="tool-chip-x"
              aria-label={t("editor.removeTool", { tool: chip.label })}
              onClick={() => onChange(selected.filter((k) => k !== chip.key))}
            >
              <Icon name="x" size={12} />
            </button>
          </span>
        ))}
        {usableCount > 0 ? (
          <button
            type="button"
            className="btn btn-default btn-small"
            aria-expanded={adding}
            aria-controls={listId}
            onClick={() => setAdding(!adding)}
          >
            <Icon name="plus" size={14} />
            {t("editor.addTool")}
          </button>
        ) : null}
      </div>
      {adding ? (
        <div id={listId} className="tool-add">
          {addableCount > SEARCH_FROM ? (
            <input
              type="search"
              className="input"
              aria-label={t("editor.searchTools")}
              placeholder={t("editor.searchTools")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          ) : null}
          {addable.map((g) =>
            g.rows.length === 0 ? null : (
              <div key={g.id} className="tool-add-group">
                <div className="tool-add-title">{g.name}</div>
                <ul>
                  {g.rows.map((r) => (
                    <li key={r.key}>
                      <button
                        type="button"
                        className="tool-add-item"
                        title={r.description || r.key}
                        onClick={() => onChange([...selected, r.key])}
                      >
                        <Icon name="plus" size={12} />
                        {r.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ),
          )}
          {addable.every((g) => g.rows.length === 0) ? (
            <p className="muted">{q ? t("tools.noMatch") : t("editor.noneToAdd")}</p>
          ) : null}
        </div>
      ) : null}
      {groups.map((g) =>
        g.off.length === 0 ? null : (
          <p key={g.id} className="hint tool-off-line">
            {t.plural("editor.readOff", g.off.length, { name: g.name })}
            {" · "}
            <button
              type="button"
              className="link-btn"
              disabled={enable.busy}
              onClick={() => enable.run(() => api().integrations.enableReadTools(g.id, g.off))}
            >
              {t("editor.turnOn")}
            </button>
            {" · "}
            <button
              type="button"
              className="link-btn"
              onClick={() => nav.push({ screen: "integration", id: g.id })}
            >
              {t("editor.seeTools")}
            </button>
          </p>
        ),
      )}
      <ErrorText error={enable.error} />
    </fieldset>
  );
}
