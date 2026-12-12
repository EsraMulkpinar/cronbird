import type { RunSummary, RunView } from "../../../shared/api.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import {
  cx,
  dateTime,
  duration,
  errorFix,
  humanizeToolName,
  money,
  plainError,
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
  PlainError,
  ShowMore,
  Toggle,
  useShowMore,
} from "../ui/ui.js";
import { automationStatus } from "./automations.js";
import { ItemSummary } from "./inbox.js";

function RunRow({ run, name }: { readonly run: RunSummary; readonly name?: string }) {
  const t = useT();
  const nav = useNav();
  const now = useNow();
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
          {/* Scheduled is the usual case; only the others are named. */}
          {run.trigger === "schedule" ? null : (
            <span className="row-source">{t(`run.trigger.${run.trigger}`)}</span>
          )}
          {/* Still running: the count is not known yet (the status chip says so). */}
          {run.status === "running" ? null : (
            <span className="row-line">{t.plural("runs.items", run.itemCount)}</span>
          )}
        </span>
        {run.status === "failed" && run.error ? (
          <span className="row-line is-fail">{plainError(run.error, t)}</span>
        ) : null}
      </button>
      <div className="row-end">
        {run.status === "succeeded" ? null : <RunStatusChip status={run.status} />}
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

/** Runs, newest first; a long history shows its first `limit`. */
function RunList({
  runs,
  names,
  limit,
  inBox = false,
}: {
  readonly runs: readonly RunSummary[];
  /** Automation names, when runs of several automations are listed. */
  readonly names?: ReadonlyMap<string, string>;
  readonly limit: number;
  readonly inBox?: boolean;
}) {
  const page = useShowMore(runs, limit);
  return (
    <>
      <ul className={cx("list", inBox && "in-box")}>
        {page.visible.map((run) => (
          <RunRow
            key={run.id}
            run={run}
            {...(names ? { name: names.get(run.automationId) ?? run.automationId } : {})}
          />
        ))}
      </ul>
      <ShowMore hidden={page.hidden} onClick={page.showAll} />
    </>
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
        <EmptyState icon="activity" title={t("runs.empty")} body={t("runs.emptyBody")} />
      ) : (
        <RunList runs={q.data.runs} names={q.data.names} limit={25} />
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
  const toggle = useMutation();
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
  const noRuns = q.data !== undefined && q.data.runs.length === 0;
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
          <Button
            variant={noRuns ? "default" : "primary"}
            icon="play"
            disabled={broken || view?.running}
            busy={start.busy}
            onClick={() => run("runNow")}
          >
            {t("automations.runNow")}
          </Button>
          {/* Before the first run, the page itself offers the try. */}
          {noRuns ? null : (
            <Button
              icon="flask"
              disabled={broken || view?.running}
              busy={start.busy}
              onClick={() => run("dryRun")}
            >
              {t("automations.dryRun")}
            </Button>
          )}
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
          <ErrorText error={start.error ?? toggle.error} />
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
                <dd className="fact-with-switch">
                  {/* Pause and resume here too, not only in the list. */}
                  <Toggle
                    hideLabel
                    label={t("automations.enabled", { name: automation.name })}
                    checked={automation.enabled}
                    disabled={broken || toggle.busy}
                    onChange={(enabled) =>
                      toggle.run(() => api().automations.setEnabled(automationId, enabled))
                    }
                  />
                  <span>
                    {!automation.enabled
                      ? t("automations.off")
                      : q.data.paused
                        ? t("automations.pausedShort")
                        : view?.nextDueAt
                          ? dateTime(view.nextDueAt, t.locale, automation.schedule.timeZone)
                          : "—"}
                  </span>
                </dd>
              </div>
              <div>
                <dt>{t("automations.provider")}</dt>
                <dd>{providerLabel(automation.provider, t)}</dd>
              </div>
            </dl>
          ) : null}
          {status?.fail && view?.lastRun?.status === "failed" && view.lastRun.error ? (
            <div className="outcome tone-fail" role="alert">
              <PlainError error={view.lastRun.error} />
              <RunFixActions automationId={automationId} error={view.lastRun.error} />
            </div>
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
                      <strong title={p.tool}>
                        {humanizeToolName(p.tool.slice(p.tool.indexOf("/") + 1))}
                      </strong>{" "}
                      {t(`toolProblem.${p.problem}`)}
                    </span>
                    <Button
                      small
                      icon="plug"
                      onClick={() =>
                        p.problem === "missing-integration"
                          ? nav.setTab("integrations")
                          : nav.push({ screen: "integration", id: p.tool.split("/")[0] ?? "" })
                      }
                    >
                      {t("run.fix.integration")}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <section className="section" aria-label={t("runs.title")}>
            <h3 className="section-title">{t("runs.title")}</h3>
            {q.data.runs.length === 0 ? (
              <div className="first-try">
                <p>{t("runs.tryBody")}</p>
                <Button
                  variant="primary"
                  icon="flask"
                  disabled={broken || view?.running}
                  busy={start.busy}
                  onClick={() => run("dryRun")}
                >
                  {t("runs.tryNow")}
                </Button>
              </div>
            ) : (
              <RunList runs={q.data.runs} limit={10} inBox />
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
  const q = useQuery(
    ["runs", "automations"],
    async () => {
      const run = await api().runs.get(runId);
      const view = run ? await api().automations.get(run.automationId) : null;
      return run
        ? { name: view?.automation?.name ?? run.automationId, startedAt: run.startedAt }
        : null;
    },
    runId,
  );
  return (
    <Page
      title={q.data ? t("run.titleOf", { name: q.data.name }) : t("run.title")}
      sub={
        q.data ? (
          <time dateTime={q.data.startedAt}>{dateTime(q.data.startedAt, t.locale)}</time>
        ) : undefined
      }
      onBack={nav.pop}
    >
      <RunDetail runId={runId} linkAutomation />
    </Page>
  );
}

/**
 * The fix for a failed run, as buttons: the screen that fixes it first, then
 * Try again. Try again opens the new run.
 */
export function RunFixActions({
  automationId,
  error,
  dryRun = false,
}: {
  readonly automationId: string;
  readonly error: string;
  /** Try again as a test run, like the run that failed. */
  readonly dryRun?: boolean;
}) {
  const t = useT();
  const nav = useNav();
  const again = useMutation();
  const fix = errorFix(error);
  const retry = async () => {
    const result = await again.run(() =>
      dryRun ? api().automations.dryRun(automationId) : api().automations.runNow(automationId),
    );
    if (!result) return;
    if ("error" in result) again.setError(result.error);
    else nav.replace({ screen: "run", runId: result.runId });
  };
  const fixButton =
    fix.kind === "settings" ? (
      <Button variant="primary" icon="settings" onClick={() => nav.setTab("settings")}>
        {t("run.fix.settings")}
      </Button>
    ) : fix.kind === "integration" ? (
      <Button
        variant="primary"
        icon="plug"
        onClick={() => nav.push({ screen: "integration", id: fix.id })}
      >
        {t("run.fix.integration")}
      </Button>
    ) : fix.kind === "integrations" ? (
      <Button variant="primary" icon="plug" onClick={() => nav.setTab("integrations")}>
        {t("run.fix.integrations")}
      </Button>
    ) : fix.kind === "edit" ? (
      <Button
        variant="primary"
        icon="pencil"
        onClick={() => nav.push({ screen: "editor", id: automationId })}
      >
        {t("run.fix.edit")}
      </Button>
    ) : null;
  return (
    <>
      <div className="button-row">
        {fixButton}
        <Button
          variant={fixButton ? "default" : "primary"}
          icon="refresh"
          busy={again.busy}
          onClick={retry}
        >
          {t("run.fix.retry")}
        </Button>
      </div>
      <ErrorText error={again.error} />
    </>
  );
}

type WarningKind = "links" | "duplicates" | "other";

/**
 * A suggested change Cronbird refused (a tool not allowed, a re-check that
 * was not read, ...). It can be the only visible sign that content in the
 * user's tools tried to steer the AI, so it is never folded into a summary.
 */
const DROPPED_ACTION =
  /: (action tool .+ is not allowed for this automation|action arguments are too large|editable fields that are not arguments: .+|precondition tool .+ is not a read tool|precondition .+ was not read with these arguments in this run)$/;

/** Groups the run's warnings by kind, so 14 dropped links read as one line. */
function groupWarnings(warnings: readonly string[]): { kind: WarningKind; list: string[] }[] {
  const groups = new Map<WarningKind, string[]>();
  for (const w of warnings) {
    const kind: WarningKind = /link to a host that is not allowed was dropped/.test(w)
      ? "links"
      : /duplicate subject, dropped/.test(w)
        ? "duplicates"
        : "other";
    groups.set(kind, [...(groups.get(kind) ?? []), w]);
  }
  const order: WarningKind[] = ["links", "duplicates", "other"];
  return order.flatMap((kind) => {
    const list = groups.get(kind);
    return list ? [{ kind, list }] : [];
  });
}

/** Things Cronbird left out of a run. Not failures, so not red. */
function RunWarnings({
  warnings: all,
  part,
}: {
  readonly warnings: readonly string[];
  /** Refused changes always show; the other notes wait under Details. */
  readonly part: "dropped" | "notes";
}) {
  const t = useT();
  const dropped = part === "dropped" ? all.filter((w) => DROPPED_ACTION.test(w)) : [];
  const warnings = part === "notes" ? all.filter((w) => !DROPPED_ACTION.test(w)) : [];
  if (dropped.length === 0 && warnings.length === 0) return null;
  const groups = groupWarnings(warnings);
  // A few notes read fine one by one; many are summed up per kind.
  const summarise = warnings.length > 3;
  return (
    <div className="notice-block" role="note" aria-label={t("run.warnings")}>
      <ul>
        {dropped.length > 0 ? (
          <li className="notice-line is-dropped">
            <Icon name="warning" />
            <span className="notice-text">
              <span className="notice-title">{t.plural("run.warn.dropped", dropped.length)}</span>
              <ul className="notice-details is-open">
                {dropped.map((w, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: warnings can repeat
                  <li key={i} className="pre">
                    {t.message(w)}
                  </li>
                ))}
              </ul>
            </span>
          </li>
        ) : null}
        {summarise
          ? groups.map(({ kind, list }) => (
              <li key={kind} className="notice-line">
                <Icon name="warning" />
                <span className="notice-text">
                  {kind === "other" && list.length === 1 ? (
                    <span className="pre">{t.message(list[0] ?? "")}</span>
                  ) : (
                    <span>{t.plural(`run.warn.${kind}`, list.length)}</span>
                  )}
                  {list.length > 1 ? (
                    <Disclosure summary={t("run.warn.details")}>
                      <ul className="notice-details">
                        {list.map((w, i) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: warnings can repeat
                          <li key={i} className="pre">
                            {t.message(w)}
                          </li>
                        ))}
                      </ul>
                    </Disclosure>
                  ) : null}
                </span>
              </li>
            ))
          : warnings.map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: warnings can repeat
              <li key={i} className="notice-line">
                <Icon name="warning" />
                <span className="pre">{t.message(w)}</span>
              </li>
            ))}
      </ul>
    </div>
  );
}

export function RunDetail({
  runId,
  linkAutomation = false,
}: {
  readonly runId: string;
  /** After a test, offer the automation's screen as the next step. */
  readonly linkAutomation?: boolean;
}) {
  const t = useT();
  const q = useQuery(["runs", "inbox"], () => api().runs.get(runId), runId);
  if (q.data === undefined)
    return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  if (q.data === null) return <p className="muted">{t("run.missing")}</p>;
  return <RunBody run={q.data} linkAutomation={linkAutomation} />;
}

function RunBody({
  run,
  linkAutomation,
}: {
  readonly run: RunView;
  readonly linkAutomation: boolean;
}) {
  const t = useT();
  const nav = useNav();
  const trial = run.trigger === "dry-run";
  // Inside the automation's own screen, Back already leads there.
  const fromAutomation = nav.stack.some(
    (r) => r.screen === "runs" && r.automationId === run.automationId,
  );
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

      {run.error ? (
        <div className="outcome tone-fail" role="alert">
          <div className="outcome-title">{t("run.error")}</div>
          <PlainError error={run.error} />
          {run.status === "failed" ? (
            <RunFixActions
              automationId={run.automationId}
              error={run.error}
              dryRun={run.trigger === "dry-run"}
            />
          ) : null}
        </div>
      ) : null}
      <RunWarnings warnings={run.warnings} part="dropped" />
      {run.note ? (
        <div className="note">
          <h3 className="section-title">{t("run.note")}</h3>
          <p className="pre">{run.note}</p>
        </div>
      ) : null}

      {/* "0 items found" while it is still running (or after it failed) reads like a result. */}
      {run.items.length > 0 || run.status === "succeeded" ? (
        <section className="section" aria-label={t("run.items")}>
          <h3 className="section-title">
            {run.items.length === 0
              ? t("run.noItems")
              : t.plural("run.itemsCount", run.items.length)}
          </h3>
          {run.items.length > 0 ? (
            <ul className="item-summaries">
              {run.items.map((entry) => (
                <ItemSummary key={entry.item.id} entry={entry} trial={run.trigger === "dry-run"} />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {trial && run.status !== "running" ? (
        <div className="first-try trial-done" role="note">
          <p>{t("run.trialDone")}</p>
          {fromAutomation || !linkAutomation ? null : (
            <Button
              icon="clock"
              onClick={() => nav.replace({ screen: "runs", automationId: run.automationId })}
            >
              {t("run.openAutomation")}
            </Button>
          )}
        </div>
      ) : null}

      {/* How it ran: for when something looks off. */}
      <Disclosure className="section run-details" summary={t("common.details")}>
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

        <RunWarnings warnings={run.warnings} part="notes" />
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
                  {call.error ? <p className="field-error pre">{t.message(call.error)}</p> : null}
                  <Disclosure summary={t("run.args")}>
                    <pre className="code-box">{JSON.stringify(call.args, null, 2)}</pre>
                  </Disclosure>
                </li>
              ))}
            </ul>
          )}
        </section>

        {run.logTail ? (
          <section className="section" aria-label={t("run.log")}>
            <h3 className="section-title">{t("run.log")}</h3>
            <pre className="code-box log-tail">{run.logTail}</pre>
          </section>
        ) : null}
      </Disclosure>
    </div>
  );
}
