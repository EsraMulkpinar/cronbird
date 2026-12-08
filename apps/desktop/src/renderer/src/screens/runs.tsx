import type { RunSummary, RunView } from "../../../shared/api.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import {
  cx,
  dateTime,
  duration,
  money,
  providerLabel,
  relativeTime,
  runDuration,
  scheduleText,
} from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { RunStatusChip } from "../ui/status.js";
import {
  Button,
  Chip,
  Disclosure,
  EmptyState,
  ErrorText,
  LoadError,
  Loading,
  Page,
} from "../ui/ui.js";
import { automationStatus } from "./automations.js";
import { ItemSummary } from "./inbox.js";

function RunRow({ run, name }: { readonly run: RunSummary; readonly name?: string }) {
  const t = useT();
  const nav = useNav();
  const now = useNow();
  const ms = runDuration(run.startedAt, run.finishedAt);
  return (
    <li className={cx("row", "is-plain", run.status === "failed" && "is-fail")}>
      <button
        type="button"
        className="row-main"
        onClick={() => nav.push({ screen: "run", runId: run.id })}
      >
        <span className="row-title">
          {name ?? (
            <time dateTime={run.startedAt} title={dateTime(run.startedAt, t.locale)}>
              {relativeTime(run.startedAt, t.locale, now)}
            </time>
          )}
        </span>
        <span className="row-sub">
          <span className="row-source">{t(`run.trigger.${run.trigger}`)}</span>
          <span className="row-line">
            {[
              t.plural("runs.items", run.itemCount),
              ms !== null ? duration(ms, t.locale) : null,
              run.costUsd !== undefined ? money(run.costUsd, t.locale) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        {run.status === "failed" && run.error ? (
          <span className="row-line is-fail">{run.error}</span>
        ) : null}
      </button>
      <div className="row-end">
        <RunStatusChip status={run.status} />
        {name ? (
          <time
            className="row-time"
            dateTime={run.startedAt}
            title={dateTime(run.startedAt, t.locale)}
          >
            {relativeTime(run.startedAt, t.locale, now)}
          </time>
        ) : null}
      </div>
    </li>
  );
}

/** Every run of every automation, newest first. */
export function AllRunsScreen() {
  const t = useT();
  const q = useQuery(["runs", "automations"], async () => {
    const [runs, automations] = await Promise.all([api().runs.list(), api().automations.list()]);
    const names = new Map(automations.map((v) => [v.id, v.automation?.name ?? v.id]));
    return { runs, names };
  });
  return (
    <Page title={t("tabs.runs")} wide>
      {!q.data ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : q.data.runs.length === 0 ? (
        <EmptyState title={t("runs.empty")} body={t("runs.emptyBody")} />
      ) : (
        <ul className="list">
          {q.data.runs.map((run) => (
            <RunRow
              key={run.id}
              run={run}
              name={q.data?.names.get(run.automationId) ?? run.automationId}
            />
          ))}
        </ul>
      )}
    </Page>
  );
}

/** One automation: what it does, when it runs, what is wrong, and its runs. */
export function RunsScreen({ automationId }: { readonly automationId: string }) {
  const t = useT();
  const nav = useNav();
  const now = useNow();
  const start = useMutation();
  const q = useQuery(
    ["runs", "automations", "settings"],
    async () => {
      const [runs, view, settings] = await Promise.all([
        api().runs.list(automationId),
        api().automations.get(automationId),
        api().settings.get(),
      ]);
      return { runs, view, paused: settings.paused };
    },
    automationId,
  );
  const view = q.data?.view ?? null;
  const automation = view?.automation ?? null;
  const broken = !view || !automation || view.fileErrors.length > 0;

  const run = async (kind: "runNow" | "dryRun") => {
    const result = await start.run(() => api().automations[kind](automationId));
    if (!result) return;
    if ("error" in result) start.setError(result.error);
    else if (kind === "dryRun") nav.push({ screen: "run", runId: result.runId });
  };

  const status = view && q.data ? automationStatus(view, q.data.paused, t, now) : null;
  const schedule = automation ? scheduleText(automation.schedule.cron, t) : null;

  return (
    <Page
      title={automation?.name ?? automationId}
      onBack={nav.pop}
      actions={
        <>
          {automation ? (
            <Button
              variant="ghost"
              icon="pencil"
              onClick={() => nav.push({ screen: "editor", id: automationId })}
            >
              {t("automations.edit")}
            </Button>
          ) : null}
          <Button icon="flask" disabled={broken || view?.running} onClick={() => run("dryRun")}>
            {t("automations.dryRun")}
          </Button>
          <Button
            variant="primary"
            icon="play"
            disabled={broken || view?.running}
            busy={start.busy}
            onClick={() => run("runNow")}
          >
            {t("automations.runNow")}
          </Button>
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
          <ErrorText error={start.error} />
          {automation?.description ? <p className="lead">{automation.description}</p> : null}
          {automation && schedule ? (
            <dl className="facts">
              <div>
                <dt>{t("automations.schedule")}</dt>
                <dd className={cx(schedule.mono && "mono")}>
                  {schedule.text} · {automation.schedule.timeZone}
                </dd>
              </div>
              <div>
                <dt>{t("automations.next")}</dt>
                <dd>
                  {!automation.enabled
                    ? t("automations.off")
                    : q.data.paused
                      ? t("automations.pausedShort")
                      : view?.nextDueAt
                        ? dateTime(view.nextDueAt, t.locale)
                        : "—"}
                </dd>
              </div>
              <div>
                <dt>{t("automations.provider")}</dt>
                <dd>{providerLabel(automation.provider, t)}</dd>
              </div>
            </dl>
          ) : null}
          {status?.fail && view?.lastRun?.status === "failed" && view.lastRun.error ? (
            <p className="warning-line">
              <Icon name="warning" />
              <span className="pre">{view.lastRun.error}</span>
            </p>
          ) : null}
          {view && view.fileErrors.length > 0 ? (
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
          {view && view.toolProblems.length > 0 ? (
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

          <section className="section" aria-label={t("runs.title")}>
            <h3 className="section-title">{t("runs.title")}</h3>
            {q.data.runs.length === 0 ? (
              <p className="muted">{t("runs.empty")}</p>
            ) : (
              <ul className="list in-box">
                {q.data.runs.map((r) => (
                  <RunRow key={r.id} run={r} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </Page>
  );
}

export function RunScreen({ runId }: { readonly runId: string }) {
  const t = useT();
  const nav = useNav();
  return (
    <Page title={t("run.title")} onBack={nav.pop}>
      <RunDetail runId={runId} />
    </Page>
  );
}

export function RunDetail({ runId }: { readonly runId: string }) {
  const t = useT();
  const q = useQuery(["runs", "inbox"], () => api().runs.get(runId), runId);
  if (q.data === undefined)
    return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  if (q.data === null) return <p className="muted">{t("run.missing")}</p>;
  return <RunBody run={q.data} />;
}

function RunBody({ run }: { readonly run: RunView }) {
  const t = useT();
  const cancel = useMutation();
  const ms = runDuration(run.startedAt, run.finishedAt);
  return (
    <div className="run-detail">
      <div className="run-status-line">
        <RunStatusChip status={run.status} />
        {run.trigger === "dry-run" ? <Chip tone="info">{t("run.trigger.dry-run")}</Chip> : null}
        {run.status === "running" ? (
          <Button
            small
            variant="danger"
            icon="stop"
            busy={cancel.busy}
            onClick={() => cancel.run(() => api().automations.cancelRun(run.id))}
          >
            {t("run.cancel")}
          </Button>
        ) : null}
      </div>
      <ErrorText error={cancel.error} />

      <dl className="facts">
        <div>
          <dt>{t("run.trigger")}</dt>
          <dd>{t(`run.trigger.${run.trigger}`)}</dd>
        </div>
        <div>
          <dt>{t("run.started")}</dt>
          <dd>
            <time dateTime={run.startedAt}>{dateTime(run.startedAt, t.locale)}</time>
          </dd>
        </div>
        <div>
          <dt>{t("run.duration")}</dt>
          <dd>{ms !== null ? duration(ms, t.locale) : "—"}</dd>
        </div>
        <div>
          <dt>{t("run.cost")}</dt>
          <dd>{run.costUsd !== undefined ? money(run.costUsd, t.locale) : "—"}</dd>
        </div>
      </dl>

      {run.error ? (
        <div className="outcome tone-fail" role="alert">
          <div className="outcome-title">{t("run.error")}</div>
          <p className="pre">{run.error}</p>
        </div>
      ) : null}
      {run.warnings.length > 0 ? (
        <div className="warning-block" role="note">
          <ul>
            {run.warnings.map((w) => (
              <li key={w} className="warning-line">
                <Icon name="warning" />
                <span className="pre">{w}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {run.note ? (
        <div className="note">
          <h3 className="section-title">{t("run.note")}</h3>
          <p className="pre">{run.note}</p>
        </div>
      ) : null}

      <section className="section" aria-label={t("run.calls")}>
        <h3 className="section-title">{t.plural("run.callsCount", run.calls.length)}</h3>
        {run.calls.length === 0 ? null : (
          <ul className="calls">
            {run.calls.map((call) => (
              <li key={call.id} className={cx("call", !call.ok && "is-failed")}>
                <div className="call-head">
                  <Icon name={call.ok ? "check" : "x"} />
                  <code>{`${call.tool.integrationId}/${call.tool.tool}`}</code>
                  <span className="muted">{duration(call.durationMs, t.locale)}</span>
                </div>
                {call.error ? <p className="field-error pre">{call.error}</p> : null}
                <Disclosure summary={t("run.args")}>
                  <pre className="code-box">{JSON.stringify(call.args, null, 2)}</pre>
                </Disclosure>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="section" aria-label={t("run.items")}>
        <h3 className="section-title">{t.plural("run.itemsCount", run.items.length)}</h3>
        {run.items.length > 0 ? (
          <ul className="item-summaries">
            {run.items.map((entry) => (
              <ItemSummary key={entry.item.id} entry={entry} />
            ))}
          </ul>
        ) : null}
      </section>

      {run.logTail ? (
        <section className="section" aria-label={t("run.log")}>
          <h3 className="section-title">{t("run.log")}</h3>
          <pre className="code-box log-tail">{run.logTail}</pre>
        </section>
      ) : null}
    </div>
  );
}
