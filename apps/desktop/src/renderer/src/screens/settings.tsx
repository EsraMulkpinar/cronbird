import { useId, useMemo, useState } from "react";
import type { Language, ProviderInfo, Settings, Theme, UndoEntry } from "../../../shared/api.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import { cx, dateTime, providerLabel, relativeTime } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import {
  Button,
  Chip,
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

export function SettingsScreen() {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["settings"], () => api().settings.get());
  const update = useMutation();
  const patch = (p: Partial<Settings>) => update.run(() => api().settings.update(p));

  return (
    <Page title={t("settings.title")}>
      {!q.data ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          <ErrorText error={update.error} />
          <Section title={t("settings.general")}>
            <Field label={t("settings.language")}>
              {(id) => (
                <select
                  id={id}
                  className="input"
                  value={q.data?.language}
                  onChange={(e) => patch({ language: e.target.value as Language })}
                >
                  <option value="system">{t("settings.language.system")}</option>
                  <option value="en">English</option>
                  <option value="tr">Türkçe</option>
                </select>
              )}
            </Field>
            <Field label={t("settings.theme")}>
              {(id) => (
                <select
                  id={id}
                  className="input"
                  value={q.data?.theme}
                  onChange={(e) => patch({ theme: e.target.value as Theme })}
                >
                  <option value="system">{t("settings.theme.system")}</option>
                  <option value="light">{t("settings.theme.light")}</option>
                  <option value="dark">{t("settings.theme.dark")}</option>
                </select>
              )}
            </Field>
            <TimeZoneField settings={q.data} onPatch={patch} />
            <Toggle
              label={t("settings.launchAtLogin")}
              checked={q.data.launchAtLogin}
              onChange={(v) => patch({ launchAtLogin: v })}
            />
            <Toggle
              label={t("settings.notifications")}
              hint={t("settings.notificationsHint")}
              checked={q.data.notifications}
              onChange={(v) => patch({ notifications: v })}
            />
            <Toggle
              label={t("settings.paused")}
              hint={t("settings.pausedHint")}
              checked={q.data.paused}
              onChange={(v) => patch({ paused: v })}
            />
          </Section>

          <Section title={t("settings.providers")} description={t("settings.providersHint")}>
            <DefaultProviderField settings={q.data} onPatch={patch} />
            <ProviderList collapseExtra current={q.data.defaultProvider} />
          </Section>
          <UpdatesSection settings={q.data} onPatch={patch} />
          <AboutSection />

          {/* Rarely needed, so one click away. */}
          <Disclosure className="section settings-advanced" summary={t("settings.advanced")}>
            <UndoSection />
            <Section title={t("settings.onboarding")}>
              <div className="box-row">
                <Button icon="bird" onClick={nav.openOnboarding}>
                  {t("settings.onboardingOpen")}
                </Button>
              </div>
            </Section>
          </Disclosure>
        </>
      )}
    </Page>
  );
}

function TimeZoneField({
  settings,
  onPatch,
}: {
  readonly settings: Settings;
  readonly onPatch: (p: Partial<Settings>) => void;
}) {
  const t = useT();
  const zones = useMemo(() => {
    let list: string[] = [];
    try {
      list = Intl.supportedValuesOf("timeZone");
    } catch {
      list = [];
    }
    return list.includes(settings.defaultTimeZone) ? list : [settings.defaultTimeZone, ...list];
  }, [settings.defaultTimeZone]);
  return (
    <Field label={t("settings.defaultTimeZone")}>
      {(id) => (
        <select
          id={id}
          className="input"
          value={settings.defaultTimeZone}
          onChange={(e) => onPatch({ defaultTimeZone: e.target.value })}
        >
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function DefaultProviderField({
  settings,
  onPatch,
}: {
  readonly settings: Settings;
  readonly onPatch: (p: Partial<Settings>) => void;
}) {
  const t = useT();
  const providers = useQuery(["providers"], () => api().providers.status());
  return (
    <Field label={t("settings.defaultProvider")}>
      {(id) => (
        <select
          id={id}
          className="input"
          value={settings.defaultProvider}
          onChange={(e) =>
            onPatch({ defaultProvider: e.target.value as Settings["defaultProvider"] })
          }
        >
          {(["claude-cli", "codex-cli", "openai-api"] as const).map((kind) => {
            // Only an AI that is set up can be the default; the current one stays listed.
            const ready =
              providers.data?.find((p) => p.kind === kind)?.status.state === "ready" ||
              providers.data === undefined;
            const name = providerLabel(kind, t);
            return (
              <option
                key={kind}
                value={kind}
                disabled={!ready && settings.defaultProvider !== kind}
              >
                {ready ? name : t("settings.notReady", { name })}
              </option>
            );
          })}
        </select>
      )}
    </Field>
  );
}

/** Provider status with install hints. Reused by onboarding. */
export function ProviderList({
  collapseExtra = false,
  current,
}: {
  /** Tuck the OpenAI key away while another AI is ready and no key is stored. */
  readonly collapseExtra?: boolean;
  readonly current?: Settings["defaultProvider"];
} = {}) {
  const t = useT();
  const q = useQuery(["providers"], () => api().providers.status());
  if (!q.data) return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  const otherReady = q.data.some((p) => p.kind !== "openai-api" && p.status.state === "ready");
  const tucked = (p: ProviderInfo) =>
    collapseExtra &&
    p.kind === "openai-api" &&
    p.hasKey !== true &&
    current !== "openai-api" &&
    otherReady;
  return (
    <>
      <ul className="provider-list">
        {q.data
          .filter((p) => !tucked(p))
          .map((p) => (
            <li key={p.kind}>
              <ProviderRow info={p} />
            </li>
          ))}
      </ul>
      {q.data.filter(tucked).map((p) => (
        <Disclosure key={p.kind} summary={t("openai.addOther")}>
          <ProviderRow info={p} />
        </Disclosure>
      ))}
    </>
  );
}

function ProviderRow({ info }: { readonly info: ProviderInfo }) {
  const t = useT();
  const s = info.status;
  return (
    <div className="provider">
      <div className="provider-head">
        <span className="provider-name">{providerLabel(info.kind, t)}</span>
        <Chip tone={s.state === "ready" ? "ok" : s.state === "missing" ? "neutral" : "wait"}>
          {t(`providerState.${s.state}`)}
        </Chip>
      </div>
      {s.state === "ready" ? (
        <span className="hint">
          {t("provider.version", { version: s.version })}
          {s.warning ? ` · ${t.message(s.warning)}` : ""}
        </span>
      ) : info.kind === "openai-api" ? null : (
        <span className="hint pre">{t.message(s.hint)}</span>
      )}
      {s.state !== "ready" && info.kind !== "openai-api" ? (
        <Disclosure summary={t("provider.howTo")}>
          <p className="hint">
            {t(info.kind === "claude-cli" ? "provider.installClaude" : "provider.installCodex")}
          </p>
        </Disclosure>
      ) : null}
      {info.kind === "openai-api" ? <OpenAiKey hasKey={info.hasKey === true} /> : null}
    </div>
  );
}

export function OpenAiKey({ hasKey }: { readonly hasKey: boolean }) {
  const t = useT();
  const mutation = useMutation();
  const [key, setKey] = useState("");
  const [editing, setEditing] = useState(!hasKey);
  return (
    <div className="openai-key">
      {hasKey ? <span className="hint">{t("openai.stored")}</span> : null}
      {editing || !hasKey ? (
        <form
          noValidate
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!key.trim()) return;
            const ok = await mutation.run(async () => {
              await api().providers.setOpenAiKey(key.trim());
              return true;
            });
            if (!ok) return;
            setKey("");
            setEditing(false);
          }}
        >
          <Field
            className="label-hidden"
            label={t("openai.label")}
            hint={t("openai.hint")}
            error={mutation.error}
          >
            {(id, d) => (
              <input
                id={id}
                aria-describedby={d}
                aria-invalid={mutation.error ? true : undefined}
                type="password"
                autoComplete="off"
                className="input mono"
                value={key}
                placeholder="sk-…"
                onChange={(e) => setKey(e.target.value)}
              />
            )}
          </Field>
          <button type="submit" className="btn btn-default" disabled={mutation.busy || !key.trim()}>
            <Icon name="key" />
            {t("openai.save")}
          </button>
        </form>
      ) : (
        <div className="button-row">
          <Button small onClick={() => setEditing(true)}>
            {t("openai.replace")}
          </Button>
          <InlineConfirm
            label={t("openai.remove")}
            prompt={t("openai.removeConfirm")}
            confirmLabel={t("openai.removeYes")}
            busy={mutation.busy}
            onConfirm={() => mutation.run(() => api().providers.setOpenAiKey(null))}
          />
        </div>
      )}
      <ErrorText error={mutation.error} />
    </div>
  );
}

function UpdatesSection({
  settings,
  onPatch,
}: {
  readonly settings: Settings;
  readonly onPatch: (p: Partial<Settings>) => void;
}) {
  const t = useT();
  const q = useQuery(["settings"], () => api().app.updateState());
  const mutation = useMutation();
  const state = q.data;
  // Checks are on but the updater still says "disabled": this build cannot update
  // itself (development or unpackaged).
  const unavailable = settings.updateChecks && state?.state === "disabled";
  return (
    <Section title={t("settings.updates")}>
      {unavailable ? (
        <p className="hint">{t("update.unavailable")}</p>
      ) : (
        <Toggle
          label={t("settings.updateChecks")}
          hint={t("settings.updateChecksHint")}
          checked={settings.updateChecks}
          onChange={(v) => onPatch({ updateChecks: v })}
        />
      )}
      <div className="box-row">
        <span className="hint" aria-live="polite">
          {state && !unavailable
            ? t(`update.${state.state}`, { version: state.version ?? "" })
            : null}
        </span>
        {unavailable ? null : state?.state === "downloaded" ? (
          <Button
            small
            variant="primary"
            busy={mutation.busy}
            onClick={() => mutation.run(() => api().app.installUpdate())}
          >
            {t("update.install")}
          </Button>
        ) : (
          <Button
            small
            icon="refresh"
            busy={mutation.busy || state?.state === "checking"}
            disabled={!settings.updateChecks}
            onClick={async () => {
              await mutation.run(() => api().app.checkForUpdates());
              q.reload();
            }}
          >
            {t("update.check")}
          </Button>
        )}
      </div>
      {state?.error ? <ErrorText error={state.error} /> : null}
      <ErrorText error={mutation.error} />
    </Section>
  );
}

function UndoSection() {
  const t = useT();
  const now = useNow();
  const q = useQuery(["undo"], () => api().undo.list());
  const add = useMutation();
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [due, setDue] = useState("");

  const formId = useId();
  // Why Add is disabled, said next to it.
  const missing =
    !title.trim() && !due
      ? "undo.needsBoth"
      : !title.trim()
        ? "undo.needsTitle"
        : !due
          ? "undo.needsDue"
          : null;

  const open = (q.data ?? []).filter((u) => !u.doneAt);
  const done = (q.data ?? []).filter((u) => u.doneAt);

  return (
    <Section title={t("undo.title")} description={t("undo.hint")}>
      {!q.data ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : (
        <ul className="undo-list">
          {open.map((u) => (
            <UndoRow key={u.id} entry={u} now={now} />
          ))}
          {open.length === 0 ? <li className="muted">{t("undo.none")}</li> : null}
          {done.map((u) => (
            <UndoRow key={u.id} entry={u} now={now} />
          ))}
        </ul>
      )}
      <Disclosure summary={t("undo.addNew")}>
        <form
          noValidate
          className="undo-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!title.trim() || !due) return;
            const ok = await add.run(async () => {
              await api().undo.add({
                title: title.trim(),
                note: note.trim(),
                due: new Date(due).toISOString(),
              });
              return true;
            });
            if (ok) {
              setTitle("");
              setNote("");
              setDue("");
            }
          }}
        >
          <div className="grid2">
            <Field label={t("undo.what")}>
              {(id) => (
                <input
                  id={id}
                  className="input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              )}
            </Field>
            <Field label={t("undo.due")}>
              {(id) => (
                <input
                  id={id}
                  type="datetime-local"
                  className="input"
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label={t("undo.note")}>
            {(id) => (
              <textarea
                id={id}
                className="input"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          <div className="button-row">
            <button
              type="submit"
              className="btn btn-default"
              disabled={add.busy || missing !== null}
              aria-describedby={missing ? `${formId}-missing` : undefined}
            >
              <Icon name="plus" />
              {t("undo.add")}
            </button>
            {missing ? (
              <span id={`${formId}-missing`} className="hint">
                {t(missing)}
              </span>
            ) : null}
          </div>
          <ErrorText error={add.error} />
        </form>
      </Disclosure>
    </Section>
  );
}

function UndoRow({ entry, now }: { readonly entry: UndoEntry; readonly now: number }) {
  const t = useT();
  const mutation = useMutation();
  const overdue = !entry.doneAt && Date.parse(entry.due) <= now;
  return (
    <li className={cx("undo-row", entry.doneAt && "is-done", overdue && "is-due")}>
      <div className="undo-text">
        <span className="undo-title">{entry.title}</span>
        {entry.note ? <span className="hint pre">{entry.note}</span> : null}
        <span className="hint">
          {entry.doneAt
            ? t("undo.doneAt", { when: relativeTime(entry.doneAt, t.locale, now) })
            : t("undo.dueAt", { when: relativeTime(entry.due, t.locale, now) })}
          <span className="sr-only"> ({dateTime(entry.due, t.locale)})</span>
        </span>
      </div>
      <div className="button-row">
        {entry.doneAt ? null : (
          <Button
            small
            icon="check"
            busy={mutation.busy}
            onClick={() => mutation.run(() => api().undo.complete(entry.id))}
          >
            {t("undo.complete")}
          </Button>
        )}
        <Button
          small
          variant="ghost"
          icon="trash"
          aria-label={t("undo.delete", { title: entry.title })}
          disabled={mutation.busy}
          onClick={() => mutation.run(() => api().undo.remove(entry.id))}
        />
      </div>
      <ErrorText error={mutation.error} />
    </li>
  );
}

function AboutSection() {
  const t = useT();
  const q = useQuery([], () => api().app.info());
  const open = useMutation();
  return (
    <Section title={t("about.title")}>
      <p className="promise">{t("about.noData")}</p>
      {q.data ? (
        <dl className="facts about">
          <div>
            <dt>{t("about.version")}</dt>
            <dd>
              {q.data.version} ({q.data.platform})
            </dd>
          </div>
          <div>
            <dt>{t("about.license")}</dt>
            <dd>Apache-2.0</dd>
          </div>
          <div>
            <dt>{t("about.dataDir")}</dt>
            <dd className="mono">{q.data.dataDir}</dd>
          </div>
          <div>
            <dt>{t("about.automationsDir")}</dt>
            <dd>
              <button
                type="button"
                className="link-btn mono"
                title={t("automations.openFolder")}
                onClick={() => open.run(() => api().automations.openFolder())}
              >
                {q.data.automationsDir}
              </button>
            </dd>
          </div>
        </dl>
      ) : (
        <ErrorText error={q.error} />
      )}
    </Section>
  );
}
