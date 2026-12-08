import { useState } from "react";
import type { Action, InboxEntryView } from "../../../shared/api.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import { cx, dateTime, relativeTime } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { ActionStateChip } from "../ui/status.js";
import {
  Button,
  ErrorText,
  Field,
  LoadError,
  Loading,
  LongText,
  Spinner,
  SubHeader,
} from "../ui/ui.js";

function findEntry(
  entries: readonly InboxEntryView[],
  actionId: string,
): { entry: InboxEntryView; action: Action } | null {
  for (const entry of entries) {
    const action = entry.actions.find((a) => a.id === actionId);
    if (action) return { entry, action };
  }
  return null;
}

const toText = (value: unknown): string =>
  typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2);

export function ApprovalScreen({ actionId }: { readonly actionId: string }) {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["inbox"], () => api().inbox.get(), actionId);
  // The action returned by the last approve/dismiss/retry, newer than the inbox snapshot.
  const [latest, setLatest] = useState<Action | null>(null);

  const found = q.data ? findEntry([...q.data.entries, ...q.data.attention], actionId) : null;
  const action = latest?.id === actionId ? latest : (found?.action ?? null);

  const header = <SubHeader title={t("approval.title")} onBack={nav.pop} />;
  if (!action) {
    if (!q.data) {
      return (
        <div className="screen-body">
          {header}
          {q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />}
        </div>
      );
    }
    return (
      <div className="screen-body">
        {header}
        <p className="muted">{t("approval.gone")}</p>
      </div>
    );
  }

  return (
    <div className="screen-body approval">
      {header}
      {found ? (
        <div className="approval-context">
          <span className="muted">{found.entry.automationName}</span>
          <span className="approval-item-title">{found.entry.item.title}</span>
          {found.entry.item.reason ? (
            <span className="muted">{found.entry.item.reason}</span>
          ) : null}
        </div>
      ) : null}
      <ApprovalBody action={action} onResult={setLatest} />
      <ActionLog actionId={action.id} version={action.state} />
    </div>
  );
}

function ApprovalBody({
  action,
  onResult,
}: {
  readonly action: Action;
  readonly onResult: (action: Action) => void;
}) {
  const t = useT();
  const mutation = useMutation();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const keys = [...new Set([...Object.keys(action.args), ...action.editable])];
  const editable = new Set(action.editable);
  const canEdit = action.state === "proposed";
  const toolName = `${action.tool.integrationId}/${action.tool.tool}`;

  const draftOf = (key: string) => drafts[key] ?? toText(action.args[key]);

  const approve = async () => {
    const edits: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    for (const key of action.editable) {
      const draft = drafts[key];
      if (draft === undefined) continue;
      const original = action.args[key];
      if (typeof original === "string" || original === undefined) {
        if (draft !== (original ?? "")) edits[key] = draft;
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(draft);
        if (JSON.stringify(parsed) !== JSON.stringify(original)) edits[key] = parsed;
      } catch {
        errors[key] = t("approval.invalidJson");
      }
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    const result = await mutation.run(() => api().actions.approve(action.id, edits));
    if (result) onResult(result);
  };

  const dismiss = async () => {
    const result = await mutation.run(() => api().actions.dismiss(action.id));
    if (result) onResult(result);
  };

  const retry = async () => {
    const result = await mutation.run(() => api().actions.retry(action.id));
    if (result) {
      setDrafts({});
      onResult(result);
    }
  };

  const inFlight = mutation.busy || action.state === "approved" || action.state === "executing";

  return (
    <div className="approval-body">
      <div className="manifest">
        <div className="manifest-head">
          <div>
            <div className="manifest-label">{action.label}</div>
            <code className="manifest-tool">{toolName}</code>
          </div>
          <ActionStateChip state={action.state} />
        </div>
        {canEdit ? <p className="manifest-promise">{t("approval.promise")}</p> : null}
        {action.precondition ? (
          <div className="hint">
            {t("approval.precondition", {
              tool: `${action.precondition.tool.integrationId}/${action.precondition.tool.tool}`,
            })}
            {Object.keys(action.precondition.args).length > 0 ? (
              <pre className="mono">{toText(action.precondition.args)}</pre>
            ) : null}
          </div>
        ) : null}

        <div className="args">
          {keys.map((key) =>
            canEdit && editable.has(key) ? (
              <EditableArg
                key={key}
                name={key}
                value={draftOf(key)}
                json={typeof action.args[key] !== "string" && action.args[key] !== undefined}
                originalValue={action.args[key]}
                disabled={inFlight}
                error={fieldErrors[key] ?? null}
                onChange={(v) => setDrafts((d) => ({ ...d, [key]: v }))}
              />
            ) : (
              <div key={key} className="arg">
                <span className="arg-name">{key}</span>
                <div className={cx("arg-value", typeof action.args[key] !== "string" && "mono")}>
                  {typeof action.args[key] === "string" ? (
                    <LongText text={action.args[key]} />
                  ) : (
                    <pre>{toText(action.args[key])}</pre>
                  )}
                </div>
              </div>
            ),
          )}
          {keys.length === 0 ? <p className="muted">{t("approval.noArgs")}</p> : null}
        </div>
      </div>

      <Outcome action={action} onRetry={retry} busy={mutation.busy} />
      <ErrorText error={mutation.error} />

      {canEdit ? (
        <div className="approval-buttons">
          <Button variant="primary" icon="check" busy={inFlight} onClick={approve}>
            {inFlight ? t("approval.sending") : t("approval.approve")}
          </Button>
          <Button variant="ghost" disabled={inFlight} onClick={dismiss}>
            {t("approval.dismiss")}
          </Button>
        </div>
      ) : null}
      {action.state === "stale" ? (
        <div className="approval-buttons">
          <Button variant="ghost" disabled={mutation.busy} onClick={dismiss}>
            {t("approval.dismiss")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function EditableArg({
  name,
  value,
  originalValue,
  json,
  disabled,
  error,
  onChange,
}: {
  readonly name: string;
  readonly value: string;
  readonly originalValue: unknown;
  readonly json: boolean;
  readonly disabled: boolean;
  readonly error: string | null;
  readonly onChange: (value: string) => void;
}) {
  const t = useT();
  // Decided from the original value, so the control does not swap while typing.
  const original = toText(originalValue);
  const multiline = json || original.length > 60 || original.includes("\n");
  return (
    <Field
      label={name}
      className="arg arg-editable"
      hint={json ? t("approval.jsonHint") : t("approval.editableHint")}
      error={error}
    >
      {(id, describedBy) =>
        multiline ? (
          <textarea
            id={id}
            aria-describedby={describedBy}
            aria-invalid={error ? true : undefined}
            className={cx("input", json && "mono")}
            rows={Math.min(12, Math.max(3, value.split("\n").length + 1))}
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          <input
            id={id}
            aria-describedby={describedBy}
            className="input"
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
        )
      }
    </Field>
  );
}

function Outcome({
  action,
  onRetry,
  busy,
}: {
  readonly action: Action;
  readonly onRetry: () => void;
  readonly busy: boolean;
}) {
  const t = useT();
  switch (action.state) {
    case "proposed":
      return null;
    case "approved":
    case "executing":
      return (
        <div className="outcome tone-busy" role="status">
          <Spinner />
          {t("approval.executing")}
        </div>
      );
    case "done":
      return (
        <div className="outcome tone-ok" role="status">
          <div className="outcome-title">
            <Icon name="check" />
            {t("approval.done")}
          </div>
          {action.result ? <LongText text={action.result} /> : null}
        </div>
      );
    case "stale":
      return (
        <div className="outcome tone-neutral" role="status">
          <div className="outcome-title">{t("approval.stale")}</div>
        </div>
      );
    case "failed":
      return (
        <div className="outcome tone-fail" role="alert">
          <div className="outcome-title">{t("approval.failed")}</div>
          {action.error ? <p className="pre">{action.error}</p> : null}
          <Button small icon="refresh" busy={busy} onClick={onRetry}>
            {t("approval.retry")}
          </Button>
        </div>
      );
    case "unknown":
      return (
        <div className="outcome tone-fail" role="alert">
          <div className="outcome-title">{t("approval.unknown")}</div>
          {action.error ? <p className="pre">{action.error}</p> : null}
        </div>
      );
    case "dismissed":
      return (
        <div className="outcome tone-neutral" role="status">
          {t("approval.dismissed")}
        </div>
      );
  }
}

function ActionLog({ actionId, version }: { readonly actionId: string; readonly version: string }) {
  const t = useT();
  const now = useNow();
  const q = useQuery(["inbox"], () => api().actions.log(actionId), `${actionId}:${version}`);
  if (!q.data || q.data.length === 0) return null;
  return (
    <section className="section" aria-label={t("approval.log")}>
      <h3 className="group-title">{t("approval.log")}</h3>
      <ol className="log">
        {q.data.map((entry) => (
          <li key={entry.id}>
            <time dateTime={entry.at} title={dateTime(entry.at, t.locale)}>
              {relativeTime(entry.at, t.locale, now)}
            </time>
            <span className="log-event">{entry.event}</span>
            {entry.detail ? <span className="log-detail pre">{entry.detail}</span> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
