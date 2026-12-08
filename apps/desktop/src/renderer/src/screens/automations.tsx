import type { AutomationView, TemplateView } from "../../../shared/api.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import { dateTime, providerLabel, relativeTime, scheduleInWords } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { RunStatusChip } from "../ui/status.js";
import {
  Button,
  Chip,
  EmptyState,
  ErrorText,
  LoadError,
  Loading,
  SubHeader,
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

  if (!q.data) return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  const { list, paused } = q.data;

  const toolbar = (
    <div className="toolbar">
      <Button variant="primary" icon="plus" onClick={() => nav.push({ screen: "templates" })}>
        {t("automations.new")}
      </Button>
      <Button
        variant="ghost"
        icon="folder"
        onClick={() => folder.run(() => api().automations.openFolder())}
      >
        {t("automations.openFolder")}
      </Button>
    </div>
  );

  if (list.length === 0) {
    return (
      <div>
        <EmptyState title={t("automations.empty.title")} body={t("automations.empty.body")}>
          <Button variant="primary" onClick={() => nav.push({ screen: "templates" })}>
            {t("automations.fromTemplate")}
          </Button>
          <Button onClick={() => nav.push({ screen: "editor" })}>{t("automations.blank")}</Button>
        </EmptyState>
        <ErrorText error={q.error ?? folder.error} />
      </div>
    );
  }

  return (
    <div>
      {toolbar}
      {paused ? (
        <p className="notice" role="status">
          {t("automations.paused")}
        </p>
      ) : null}
      <ErrorText error={q.error ?? folder.error} />
      <ul className="automation-list">
        {list.map((view) => (
          <AutomationRow key={view.id} view={view} paused={paused} />
        ))}
      </ul>
    </div>
  );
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
  const { automation, lastRun } = view;
  const name = automation?.name ?? view.id;
  const broken = view.fileErrors.length > 0 || !automation;

  const start = async (kind: "runNow" | "dryRun") => {
    const result = await mutation.run(() => api().automations[kind](view.id));
    if (!result) return;
    if ("error" in result) mutation.setError(result.error);
    else if (kind === "dryRun") nav.push({ screen: "run", runId: result.runId });
  };

  return (
    <li className="automation">
      <div className="automation-head">
        <div className="automation-title">
          <span className="automation-name">{name}</span>
          {automation?.description ? <span className="muted">{automation.description}</span> : null}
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

      {automation ? (
        <dl className="facts">
          <div>
            <dt>{t("automations.schedule")}</dt>
            <dd>{scheduleInWords(automation.schedule.cron, t)}</dd>
          </div>
          <div>
            <dt>{t("automations.next")}</dt>
            <dd>
              {!automation.enabled ? (
                t("automations.off")
              ) : paused ? (
                t("automations.pausedShort")
              ) : view.nextDueAt ? (
                <time dateTime={view.nextDueAt} title={dateTime(view.nextDueAt, t.locale)}>
                  {relativeTime(view.nextDueAt, t.locale, now)}
                </time>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>{t("automations.provider")}</dt>
            <dd>{providerLabel(automation.provider, t)}</dd>
          </div>
          <div>
            <dt>{t("automations.lastRun")}</dt>
            <dd className="last-run">
              {view.running ? (
                <RunStatusChip status="running" />
              ) : lastRun ? (
                <>
                  <RunStatusChip status={lastRun.status} />
                  <time dateTime={lastRun.startedAt} title={dateTime(lastRun.startedAt, t.locale)}>
                    {relativeTime(lastRun.startedAt, t.locale, now)}
                  </time>
                </>
              ) : (
                t("automations.never")
              )}
            </dd>
          </div>
        </dl>
      ) : null}

      {lastRun?.status === "failed" && lastRun.error ? (
        <p className="warning-line">
          <Icon name="warning" />
          <span>{lastRun.error}</span>
        </p>
      ) : null}
      {view.fileErrors.length > 0 ? (
        <div className="warning-block" role="note">
          <div className="warning-line">
            <Icon name="warning" />
            {t("automations.fileErrors")}
          </div>
          <ul>
            {view.fileErrors.map((e) => (
              <li key={e} className="pre">
                {e}
              </li>
            ))}
          </ul>
          <span className="hint mono">{view.filePath}</span>
        </div>
      ) : null}
      {view.toolProblems.length > 0 ? (
        <div className="warning-block" role="note">
          <ul>
            {view.toolProblems.map((p) => (
              <li key={`${p.tool}:${p.problem}`} className="warning-line">
                <Icon name="warning" />
                <span>
                  <code>{p.tool}</code> {t(`toolProblem.${p.problem}`)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="row-actions">
        <Button
          small
          icon="play"
          disabled={broken || view.running}
          busy={mutation.busy}
          onClick={() => start("runNow")}
        >
          {t("automations.runNow")}
        </Button>
        <Button
          small
          icon="flask"
          disabled={broken || view.running}
          onClick={() => start("dryRun")}
        >
          {t("automations.dryRun")}
        </Button>
        <Button
          small
          variant="ghost"
          icon="history"
          onClick={() => nav.push({ screen: "runs", automationId: view.id })}
        >
          {t("automations.history")}
        </Button>
        {automation ? (
          <Button
            small
            variant="ghost"
            icon="pencil"
            onClick={() => nav.push({ screen: "editor", id: view.id })}
          >
            {t("automations.edit")}
          </Button>
        ) : null}
      </div>
      <ErrorText error={mutation.error} />
    </li>
  );
}

export function TemplatesScreen() {
  const t = useT();
  const nav = useNav();
  return (
    <div className="screen-body">
      <SubHeader title={t("templates.title")} onBack={nav.pop} />
      <TemplatePicker
        onPick={(template) => nav.replace({ screen: "editor", template })}
        onBlank={() => nav.replace({ screen: "editor" })}
      />
    </div>
  );
}

export function TemplatePicker({
  onPick,
  onBlank,
}: {
  readonly onPick: (template: TemplateView) => void;
  readonly onBlank?: () => void;
}) {
  const t = useT();
  const q = useQuery([], () => api().templates.list());
  if (!q.data) return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  return (
    <div>
      <ul className="template-list">
        {q.data.map((template) => (
          <li key={template.id} className="template">
            <div className="template-text">
              <span className="template-name">{template.name}</span>
              <span className="muted">{template.description}</span>
              <span className="template-meta">
                {scheduleInWords(template.schedule.cron, t)}
                {template.needs.map((n) => (
                  <Chip key={n}>{n}</Chip>
                ))}
              </span>
            </div>
            <Button small variant="primary" onClick={() => onPick(template)}>
              {t("templates.use")}
            </Button>
          </li>
        ))}
      </ul>
      {onBlank ? (
        <div className="toolbar">
          <Button onClick={onBlank}>{t("automations.blank")}</Button>
        </div>
      ) : null}
    </div>
  );
}
