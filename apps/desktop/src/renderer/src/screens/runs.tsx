import type { RunView } from "../../../shared/api.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import { cx, dateTime, duration, money, relativeTime, runDuration } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { RunStatusChip } from "../ui/status.js";
import { Button, Chip, Disclosure, ErrorText, LoadError, Loading, SubHeader } from "../ui/ui.js";
import { EntryRow } from "./inbox.js";

export function RunsScreen({ automationId }: { readonly automationId: string }) {
  const t = useT();
  const nav = useNav();
  const now = useNow();
  const q = useQuery(
    ["runs", "automations"],
    async () => {
      const [runs, view] = await Promise.all([
        api().runs.list(automationId),
        api().automations.get(automationId),
      ]);
      return { runs, name: view?.automation?.name ?? automationId };
    },
    automationId,
  );

  return (
    <div className="screen-body">
      <SubHeader title={t("runs.title")} sub={q.data?.name} onBack={nav.pop} />
      {!q.data ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : q.data.runs.length === 0 ? (
        <p className="muted">{t("runs.empty")}</p>
      ) : (
        <ul className="run-list">
          {q.data.runs.map((run) => {
            const ms = runDuration(run.startedAt, run.finishedAt);
            return (
              <li key={run.id}>
                <button
                  type="button"
                  className="run-row"
                  onClick={() => nav.push({ screen: "run", runId: run.id })}
                >
                  <RunStatusChip status={run.status} />
                  <span className="run-when">
                    <time dateTime={run.startedAt} title={dateTime(run.startedAt, t.locale)}>
                      {relativeTime(run.startedAt, t.locale, now)}
                    </time>
                    <span className="muted">{t(`run.trigger.${run.trigger}`)}</span>
                  </span>
                  <span className="run-stats muted">
                    {t.plural("runs.items", run.itemCount)}
                    {ms !== null ? <span>{duration(ms, t.locale)}</span> : null}
                    {run.costUsd !== undefined ? <span>{money(run.costUsd, t.locale)}</span> : null}
                  </span>
                  <Icon name="next" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function RunScreen({ runId }: { readonly runId: string }) {
  const t = useT();
  const nav = useNav();
  return (
    <div className="screen-body">
      <SubHeader title={t("run.title")} onBack={nav.pop} />
      <RunDetail runId={runId} />
    </div>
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
          <h3 className="group-title">{t("run.note")}</h3>
          <p className="pre">{run.note}</p>
        </div>
      ) : null}

      <section className="section" aria-label={t("run.calls")}>
        <h3 className="group-title">{t.plural("run.callsCount", run.calls.length)}</h3>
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
        <h3 className="group-title">{t.plural("run.itemsCount", run.items.length)}</h3>
        {run.items.length > 0 ? (
          <ul className="entries">
            {run.items.map((entry) => (
              <EntryRow key={entry.item.id} entry={entry} readOnly />
            ))}
          </ul>
        ) : null}
      </section>

      {run.logTail ? (
        <section className="section" aria-label={t("run.log")}>
          <h3 className="group-title">{t("run.log")}</h3>
          <pre className="code-box log-tail">{run.logTail}</pre>
        </section>
      ) : null}
    </div>
  );
}
