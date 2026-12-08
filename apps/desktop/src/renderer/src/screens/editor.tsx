import { useEffect, useId, useMemo, useState } from "react";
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
  type SchedulePreset,
} from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import {
  ErrorText,
  Field,
  InlineConfirm,
  LoadError,
  Loading,
  Section,
  SubHeader,
} from "../ui/ui.js";

export function EditorScreen({
  id,
  template,
}: {
  readonly id?: string | undefined;
  readonly template?: TemplateView | undefined;
}) {
  const t = useT();
  const nav = useNav();
  return (
    <div className="screen-body">
      <SubHeader title={id ? t("editor.editTitle") : t("editor.newTitle")} onBack={nav.pop} />
      <AutomationEditor id={id} template={template} onSaved={nav.pop} onDeleted={nav.pop} />
    </div>
  );
}

interface EditorData {
  readonly settings: Settings;
  readonly providers: readonly ProviderInfo[];
  readonly integrations: readonly IntegrationView[];
  readonly view: AutomationView | null;
}

export function AutomationEditor({
  id,
  template,
  onSaved,
  onDeleted,
}: {
  readonly id?: string | undefined;
  readonly template?: TemplateView | undefined;
  readonly onSaved: (id: string) => void;
  readonly onDeleted?: () => void;
}) {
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
    id ?? template?.id ?? "",
  );
  if (!q.data) return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  return (
    <EditorForm
      data={q.data}
      id={id}
      template={template}
      onSaved={onSaved}
      {...(onDeleted ? { onDeleted } : {})}
    />
  );
}

interface Form {
  name: string;
  description: string;
  enabled: boolean;
  provider: ProviderKind;
  model: string;
  preset: SchedulePreset;
  time: string;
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

function usable(integrations: readonly IntegrationView[], cls: "read" | "write") {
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

function initialForm(data: EditorData, template: TemplateView | undefined, locale: string): Form {
  const a = data.view?.automation;
  if (a) {
    const { preset, time } = detectPreset(a.schedule.cron);
    return {
      name: a.name,
      description: a.description,
      enabled: a.enabled,
      provider: a.provider,
      model: a.model,
      preset,
      time,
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
  const { preset, time } = detectPreset(cron);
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
  return {
    name: template?.name ?? "",
    description: template?.description ?? "",
    enabled: true,
    provider: data.settings.defaultProvider,
    model: "",
    preset,
    time,
    cron,
    // Template schedules mean local time; their "UTC" is only a placeholder.
    timeZone: data.settings.defaultTimeZone,
    catchUp: String(template?.schedule.catchUpMinutes ?? 60),
    readTools: pick(template?.suggestedReadTools, "read"),
    actionTools: pick(template?.suggestedActionTools, "write"),
    timeout: "300",
    budget: "0.5",
    maxItems: "20",
    maxToolCalls: "40",
    language: locale,
    prompt: template?.prompt ?? "",
  };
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

function EditorForm({
  data,
  id,
  template,
  onSaved,
  onDeleted,
}: {
  readonly data: EditorData;
  readonly id: string | undefined;
  readonly template: TemplateView | undefined;
  readonly onSaved: (id: string) => void;
  readonly onDeleted?: () => void;
}) {
  const t = useT();
  const [form, setForm] = useState<Form>(() => initialForm(data, template, t.locale));
  const [errors, setErrors] = useState<readonly string[]>([]);
  const save = useMutation();
  const remove = useMutation();
  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const cron = presetCron(form.preset, form.time, form.cron);
  const zones = useMemo(() => timeZones(form.timeZone), [form.timeZone]);

  const submit = async () => {
    const numbers = {
      timeoutSeconds: Number(form.timeout),
      maxBudgetUsd: Number(form.budget),
      maxItems: Number(form.maxItems),
      maxToolCalls: Number(form.maxToolCalls),
      catchUpMinutes: Number(form.catchUp),
    };
    const bad = Object.entries(numbers)
      .filter(([, v]) => !Number.isFinite(v) || v < 0)
      .map(([k]) =>
        t("editor.notANumber", { field: t(`editor.field.${k as keyof typeof numbers}`) }),
      );
    if (bad.length > 0) {
      setErrors(bad);
      return;
    }
    const toRef = (key: string) => {
      const slash = key.indexOf("/");
      return { integrationId: key.slice(0, slash), tool: key.slice(slash + 1) };
    };
    const input: AutomationInput = {
      name: form.name.trim(),
      description: form.description.trim(),
      enabled: form.enabled,
      provider: form.provider,
      model: form.model.trim(),
      schedule: { cron, timeZone: form.timeZone, catchUpMinutes: numbers.catchUpMinutes },
      readTools: form.readTools.map(toRef),
      actionTools: form.actionTools.map(toRef),
      limits: {
        timeoutSeconds: numbers.timeoutSeconds,
        maxBudgetUsd: numbers.maxBudgetUsd,
        maxItems: numbers.maxItems,
        maxToolCalls: numbers.maxToolCalls,
      },
      language: form.language,
      prompt: form.prompt,
    };
    setErrors([]);
    const result = await save.run(() => api().automations.save(input, id));
    if (!result) return;
    if (result.ok) onSaved(result.id);
    else setErrors(result.errors);
  };

  return (
    <form
      noValidate
      className="editor"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Section title={t("editor.basics")}>
        <div className="grid2">
          <Field label={t("editor.name")}>
            {(fid) => (
              <input
                id={fid}
                className="input"
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("editor.description")}>
            {(fid) => (
              <input
                id={fid}
                className="input"
                value={form.description}
                onChange={(e) => set("description", e.target.value)}
              />
            )}
          </Field>
        </div>
      </Section>

      <Section title={t("editor.provider")}>
        <ProviderPicker
          providers={data.providers}
          value={form.provider}
          onChange={(p) => set("provider", p)}
        />
        <Field label={t("editor.model")} hint={t("editor.modelHint")}>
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
      </Section>

      <Section title={t("editor.schedule")}>
        <div className="grid2">
          <Field label={t("editor.repeat")}>
            {(fid) => (
              <select
                id={fid}
                className="input"
                value={form.preset}
                onChange={(e) => {
                  const preset = e.target.value as SchedulePreset;
                  setForm((f) => ({
                    ...f,
                    preset,
                    cron: preset === "custom" ? presetCron(f.preset, f.time, f.cron) : f.cron,
                  }));
                }}
              >
                <option value="weekdays">{t("schedule.preset.weekdays")}</option>
                <option value="hourly">{t("schedule.preset.hourly")}</option>
                <option value="daily">{t("schedule.preset.daily")}</option>
                <option value="custom">{t("schedule.preset.custom")}</option>
              </select>
            )}
          </Field>
          {form.preset === "weekdays" || form.preset === "daily" ? (
            <Field label={t("editor.time")}>
              {(fid) => (
                <input
                  id={fid}
                  type="time"
                  className="input"
                  value={form.time}
                  onChange={(e) => set("time", e.target.value)}
                />
              )}
            </Field>
          ) : null}
          {form.preset === "custom" ? (
            <Field label={t("editor.cron")} hint={t("editor.cronHint")}>
              {(fid, d) => (
                <input
                  id={fid}
                  aria-describedby={d}
                  className="input mono"
                  value={form.cron}
                  spellCheck={false}
                  onChange={(e) => set("cron", e.target.value)}
                />
              )}
            </Field>
          ) : null}
          <Field label={t("editor.timeZone")}>
            {(fid) => (
              <select
                id={fid}
                className="input"
                value={form.timeZone}
                onChange={(e) => set("timeZone", e.target.value)}
              >
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t("editor.catchUp")} hint={t("editor.catchUpHint")}>
            {(fid, d) => (
              <input
                id={fid}
                aria-describedby={d}
                type="number"
                min={0}
                className="input"
                value={form.catchUp}
                onChange={(e) => set("catchUp", e.target.value)}
              />
            )}
          </Field>
        </div>
        <SchedulePreviewBox cron={cron} timeZone={form.timeZone} />
      </Section>

      <Section title={t("editor.tools")} description={t("editor.toolsHint")}>
        <ToolPicker
          integrations={data.integrations}
          cls="read"
          title={t("editor.readTools")}
          selected={form.readTools}
          onChange={(v) => set("readTools", v)}
        />
        <ToolPicker
          integrations={data.integrations}
          cls="write"
          title={t("editor.actionTools")}
          selected={form.actionTools}
          onChange={(v) => set("actionTools", v)}
        />
      </Section>

      <Section title={t("editor.limits")}>
        <div className="grid4">
          <NumberField
            label={t("editor.field.timeoutSeconds")}
            value={form.timeout}
            onChange={(v) => set("timeout", v)}
          />
          <NumberField
            label={t("editor.field.maxBudgetUsd")}
            value={form.budget}
            step="0.05"
            onChange={(v) => set("budget", v)}
          />
          <NumberField
            label={t("editor.field.maxItems")}
            value={form.maxItems}
            onChange={(v) => set("maxItems", v)}
          />
          <NumberField
            label={t("editor.field.maxToolCalls")}
            value={form.maxToolCalls}
            onChange={(v) => set("maxToolCalls", v)}
          />
        </div>
      </Section>

      <Section title={t("editor.instructions")}>
        <Field label={t("editor.language")} hint={t("editor.languageHint")}>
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
        <Field label={t("editor.prompt")} hint={t("editor.promptHint")}>
          {(fid, d) => (
            <textarea
              id={fid}
              aria-describedby={d}
              className="input mono prompt"
              rows={14}
              spellCheck={false}
              value={form.prompt}
              onChange={(e) => set("prompt", e.target.value)}
            />
          )}
        </Field>
      </Section>

      {errors.length > 0 ? (
        <div className="error-list" role="alert">
          <div className="error-list-title">
            <Icon name="warning" />
            {t("editor.errors")}
          </div>
          <ul>
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <ErrorText error={save.error ?? remove.error} />

      <div className="form-footer">
        <button
          type="submit"
          className="btn btn-primary"
          disabled={save.busy}
          aria-busy={save.busy || undefined}
        >
          {save.busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="check" />}
          {t("editor.save")}
        </button>
        {id && onDeleted ? (
          <InlineConfirm
            label={t("editor.delete")}
            prompt={t("editor.deleteConfirm")}
            confirmLabel={t("editor.deleteYes")}
            busy={remove.busy}
            onConfirm={async () => {
              const ok = await remove.run(async () => {
                await api().automations.remove(id);
                return true;
              });
              if (ok) onDeleted();
            }}
          />
        ) : null}
      </div>
    </form>
  );
}

function NumberField({
  label,
  value,
  onChange,
  step,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (v: string) => void;
  readonly step?: string;
}) {
  return (
    <Field label={label}>
      {(fid) => (
        <input
          id={fid}
          type="number"
          min={0}
          step={step ?? "1"}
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
    <div className="choice-list" role="radiogroup" aria-label={t("editor.provider")}>
      {providers.map((p) => {
        const ready = p.status.state === "ready";
        return (
          <label key={p.kind} className={cx("choice", !ready && "is-disabled")}>
            <input
              type="radio"
              name={name}
              value={p.kind}
              checked={value === p.kind}
              disabled={!ready}
              onChange={() => onChange(p.kind)}
            />
            <span className="choice-text">
              <span>{providerLabel(p.kind, t)}</span>
              {p.status.state === "ready" ? (
                <span className="hint">
                  {p.status.version}
                  {p.status.warning ? ` · ${p.status.warning}` : ""}
                </span>
              ) : (
                <span className="hint">{p.status.hint}</span>
              )}
            </span>
          </label>
        );
      })}
    </div>
  );
}

function SchedulePreviewBox({
  cron,
  timeZone,
}: {
  readonly cron: string;
  readonly timeZone: string;
}) {
  const t = useT();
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

  return (
    <div className="preview" aria-live="polite">
      <span className="preview-title">{t("editor.preview")}</span>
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
        <span className="field-error">{preview.error ?? t("editor.previewError")}</span>
      )}
    </div>
  );
}

function ToolPicker({
  integrations,
  cls,
  title,
  selected,
  onChange,
}: {
  readonly integrations: readonly IntegrationView[];
  readonly cls: "read" | "write";
  readonly title: string;
  readonly selected: readonly string[];
  readonly onChange: (next: readonly string[]) => void;
}) {
  const t = useT();
  const rows: { key: string; label: string; description: string; reason: string | null }[] = [];
  for (const { integration } of integrations) {
    for (const tool of integration.tools) {
      const needsReview = tool.reviewedHash !== tool.hash;
      const reason = needsReview
        ? t("editor.reason.review")
        : tool.class === "blocked"
          ? t("editor.reason.blocked")
          : tool.class !== cls
            ? t(cls === "read" ? "editor.reason.isWrite" : "editor.reason.isRead")
            : null;
      rows.push({
        key: `${integration.id}/${tool.name}`,
        label: `${integration.name} / ${tool.name}`,
        description: tool.description,
        reason,
      });
    }
  }
  for (const key of selected) {
    if (!rows.some((r) => r.key === key)) {
      rows.push({ key, label: key, description: "", reason: t("editor.reason.missing") });
    }
  }
  rows.sort((a, b) => Number(a.reason !== null) - Number(b.reason !== null));

  const toggle = (key: string, on: boolean) =>
    onChange(on ? [...selected, key] : selected.filter((k) => k !== key));

  return (
    <fieldset className="tool-picker">
      <legend>{title}</legend>
      {rows.length === 0 ? <p className="muted">{t("editor.noTools")}</p> : null}
      <ul>
        {rows.map((row) => {
          const checked = selected.includes(row.key);
          // A selected tool that became unusable can still be unticked.
          const disabled = row.reason !== null && !checked;
          return (
            <li key={row.key} className={cx("tool-option", row.reason && "is-disabled")}>
              <label>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={(e) => toggle(row.key, e.target.checked)}
                />
                <span className="choice-text">
                  <span className="mono">{row.label}</span>
                  {row.description ? <span className="hint">{row.description}</span> : null}
                  {row.reason ? <span className="hint reason">{row.reason}</span> : null}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
