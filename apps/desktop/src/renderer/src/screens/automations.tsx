import type { AutomationView, IntegrationView, TemplateView } from "../../../shared/api.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import { cx, relativeTime, scheduleText } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import {
  Button,
  EmptyState,
  ErrorText,
  IconButton,
  LoadError,
  Loading,
  Menu,
  Page,
  Toggle,
} from "../ui/ui.js";

export function AutomationsScreen() {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["automations", "runs", "integrations", "settings"], async () => {
    const [list, settings] = await Promise.all([api().automations.list(), api().settings.get()]);
    return { list, paused: settings.paused };
  });
  const folder = useMutation();

  return (
    <Page
      title={t("tabs.automations")}
      wide
      actions={
        <>
          {q.data && q.data.list.length === 0 ? null : (
            <Button variant="primary" icon="plus" onClick={() => nav.push({ screen: "templates" })}>
              {t("automations.new")}
            </Button>
          )}
          <Menu
            label={t("item.more")}
            items={[
              {
                label: t("automations.openFolder"),
                icon: "folder",
                onSelect: () => void folder.run(() => api().automations.openFolder()),
              },
            ]}
          />
        </>
      }
    >
      {!q.data ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          {q.data.paused ? (
            <div className="banner" role="status">
              <Icon name="clock" />
              <span className="banner-text">{t("automations.paused")}</span>
            </div>
          ) : null}
          <ErrorText error={q.error ?? folder.error} />
          {q.data.list.length === 0 ? (
            <EmptyState
              icon="clock"
              title={t("automations.empty.title")}
              body={t("automations.empty.body")}
            >
              <Button
                variant="primary"
                icon="plus"
                onClick={() => nav.push({ screen: "templates" })}
              >
                {t("automations.create")}
              </Button>
            </EmptyState>
          ) : (
            <ul className="list">
              {q.data.list.map((view) => (
                <AutomationRow key={view.id} view={view} paused={q.data?.paused ?? false} />
              ))}
            </ul>
          )}
        </>
      )}
    </Page>
  );
}

/** "Next run in 2 hours", "Off", or what is wrong, for a row or the detail screen. */
export function automationStatus(
  view: AutomationView,
  paused: boolean,
  t: ReturnType<typeof useT>,
  now: number,
): { readonly text: string; readonly fail: boolean } {
  const { automation, lastRun } = view;
  if (!automation || view.fileErrors.length > 0)
    return { text: t("automations.fileErrorsShort"), fail: true };
  if (view.toolProblems.length > 0)
    return { text: t.plural("automations.toolProblems", view.toolProblems.length), fail: true };
  if (view.running) return { text: t("automations.running"), fail: false };
  if (lastRun?.status === "failed") {
    const at = Date.parse(lastRun.finishedAt ?? lastRun.startedAt);
    // "Last run failed just now", not "failed now".
    const when =
      Math.abs(now - at) < 60_000
        ? t("automations.justNow")
        : relativeTime(lastRun.startedAt, t.locale, now);
    const failed = t("automations.lastFailed", { when });
    // The error itself is on the automation's screen, with its fix.
    return { text: failed, fail: true };
  }
  if (!automation.enabled) return { text: t("automations.off"), fail: false };
  if (paused) return { text: t("automations.pausedShort"), fail: false };
  if (view.nextDueAt)
    return {
      text: t("automations.nextAt", { when: relativeTime(view.nextDueAt, t.locale, now) }),
      fail: false,
    };
  return { text: "", fail: false };
}

function AutomationRow({
  view,
  paused,
}: {
  readonly view: AutomationView;
  readonly paused: boolean;
}) {
  const t = useT();
  const nav = useNav();
  const now = useNow();
  const mutation = useMutation();
  const { automation } = view;
  const name = automation?.name ?? view.id;
  const broken = view.fileErrors.length > 0 || !automation;
  const status = automationStatus(view, paused, t, now);
  const schedule = automation ? scheduleText(automation.schedule.cron, t) : null;

  const runNow = async () => {
    const result = await mutation.run(() => api().automations.runNow(view.id));
    if (result && "error" in result) mutation.setError(result.error);
  };

  return (
    <li className={cx("row", "is-plain", automation && !automation.enabled && "is-off")}>
      <button
        type="button"
        className="row-main"
        onClick={() => nav.push({ screen: "runs", automationId: view.id })}
      >
        <span className="row-title">{name}</span>
        <span className="row-sub">
          {schedule ? (
            <span className={cx("row-source", schedule.mono && "mono")}>{schedule.text}</span>
          ) : null}
          {status.text ? (
            <span className={cx("row-line", status.fail && "is-fail")}>{status.text}</span>
          ) : null}
        </span>
      </button>
      <div className="row-end">
        <div className="row-acts">
          <IconButton
            icon="play"
            label={t("automations.runNow")}
            disabled={broken || view.running || mutation.busy}
            onClick={runNow}
          />
          {automation ? (
            <IconButton
              icon="pencil"
              label={t("automations.edit")}
              onClick={() => nav.push({ screen: "editor", id: view.id })}
            />
          ) : null}
        </div>
        {automation ? (
          <Toggle
            hideLabel
            label={t("automations.enabled", { name })}
            checked={automation.enabled}
            onChange={(enabled) =>
              mutation.run(() => api().automations.setEnabled(view.id, enabled))
            }
          />
        ) : null}
      </div>
      {mutation.error ? (
        <div className="row-error">
          <ErrorText error={mutation.error} />
        </div>
      ) : null}
    </li>
  );
}

/**
 * Templates with the ready ones first. A template is ready when every read
 * tool it names is on (reviewed as read) in a connected app, or when it names none.
 */
export function byReadiness(
  templates: readonly TemplateView[],
  integrations: readonly IntegrationView[],
): {
  readonly list: readonly TemplateView[];
  readonly ready: ReadonlySet<string>;
  /** Templates whose app is connected but some of whose read tools are still off. */
  readonly toolsOff: ReadonlySet<string>;
  /** Names of the tools the connected apps have, on or off. */
  readonly present: ReadonlySet<string>;
} {
  const all = integrations.flatMap(({ integration }) => integration.tools);
  const readable = new Set(
    all
      .filter((tool) => tool.class === "read" && tool.reviewedHash === tool.hash)
      .map((tool) => tool.name),
  );
  const present = new Set(all.map((tool) => tool.name));
  const names = (template: TemplateView) =>
    template.suggestedReadTools.map((ref) => ref.slice(ref.indexOf("/") + 1));
  // Ready only when every read tool it names is on: one of them on (say "get_me")
  // is not enough to do the job.
  const ready = new Set(
    templates.filter((template) => names(template).every((n) => readable.has(n))).map((x) => x.id),
  );
  const toolsOff = new Set(
    templates
      .filter((template) => !ready.has(template.id) && names(template).every((n) => present.has(n)))
      .map((x) => x.id),
  );
  const list = [...templates].sort((a, b) => Number(ready.has(b.id)) - Number(ready.has(a.id)));
  return { list, ready, toolsOff, present };
}

/** The tag under a template: ready, which tools to turn on, or which app to connect. */
export function readinessText(
  template: TemplateView,
  sorted: ReturnType<typeof byReadiness>,
  t: ReturnType<typeof useT>,
): string {
  if (sorted.ready.has(template.id)) return t("templates.ready");
  if (sorted.toolsOff.has(template.id)) return t("templates.toolsOff");
  return t("templates.needs", { needs: missingKinds(template, sorted.present).join(", ") });
}

/**
 * The kinds of app (from `needs`) none of whose tools are here, so a connected
 * GitHub is not listed next to a missing Slack. `needs` follows the order of the
 * placeholder ids in the template's tools.
 */
function missingKinds(template: TemplateView, present: ReadonlySet<string>): readonly string[] {
  const refs = [...template.suggestedReadTools, ...template.suggestedActionTools];
  const ids = [...new Set(refs.map((ref) => ref.slice(0, ref.indexOf("/"))))];
  if (ids.length !== template.needs.length) return template.needs;
  const missing = template.needs.filter((_, i) =>
    refs.every(
      (ref) => !ref.startsWith(`${ids[i]}/`) || !present.has(ref.slice(ref.indexOf("/") + 1)),
    ),
  );
  return missing.length > 0 ? missing : template.needs;
}

export function TemplatePicker({
  onPick,
  onBlank,
}: {
  readonly onPick: (template: TemplateView) => void;
  readonly onBlank?: () => void;
}) {
  const t = useT();
  const q = useQuery(["integrations"], async () => {
    const [templates, integrations] = await Promise.all([
      api().templates.list(),
      api().integrations.list(),
    ]);
    return { templates, integrations };
  });
  if (!q.data) return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  const sorted = byReadiness(q.data.templates, q.data.integrations);
  const isReady = (template: TemplateView) => sorted.ready.has(template.id);
  return (
    <div>
      <ul className="list template-list">
        {sorted.list.map((template) => {
          const schedule = scheduleText(template.schedule.cron, t);
          const ready = isReady(template);
          return (
            <li key={template.id} className="row is-plain template">
              <div className="row-main is-static">
                <span className="row-title template-name">{template.name}</span>
                <span className="row-desc" title={template.description}>
                  {template.description}
                </span>
                <span className="row-sub">
                  <span className={cx("row-source", schedule.mono && "mono")}>{schedule.text}</span>
                  <span className={cx("row-line", ready && "is-ready")}>
                    {readinessText(template, sorted, t)}
                  </span>
                </span>
              </div>
              <div className="row-end">
                <Button small onClick={() => onPick(template)}>
                  {t("templates.use")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {onBlank ? (
        <div className="toolbar">
          <Button onClick={onBlank}>{t("automations.blank")}</Button>
        </div>
      ) : null}
    </div>
  );
}
