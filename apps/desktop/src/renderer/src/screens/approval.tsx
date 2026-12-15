import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Action, InboxEntryView } from "../../../shared/api.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import {
  actionEffect,
  actionLink,
  actionTarget,
  cx,
  dateTime,
  fieldLabel,
  relativeTime,
  trLocative,
} from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { ActionStateChip } from "../ui/status.js";
import {
  Button,
  Disclosure,
  ErrorText,
  Field,
  LoadError,
  Loading,
  LongText,
  Menu,
  Page,
  Spinner,
} from "../ui/ui.js";
import {
  ArgFields,
  type ArgKind,
  finalize,
  isStructured,
  kindOf,
  type Path,
  pathKey,
  setAt,
} from "./arg-fields.js";
import { ItemContent } from "./item-content.js";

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

export type { ArgKind } from "./arg-fields.js";
export { kindOf };

/**
 * Reads an edited non-text field. Returns the parsed value, or the kind the
 * field must keep when the text is not valid JSON of that kind.
 */
export function parseEdit(
  draft: string,
  original: unknown,
): { ok: true; value: unknown } | { ok: false; kind: ArgKind } {
  const kind = kindOf(original);
  try {
    const value: unknown = JSON.parse(draft);
    return kindOf(value) === kind ? { ok: true, value } : { ok: false, kind };
  } catch {
    return { ok: false, kind };
  }
}

const toText = (value: unknown): string =>
  typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2);

/** The secondary item actions, behind a "more" button. */
function ItemMenu({ entry }: { readonly entry: InboxEntryView }) {
  const t = useT();
  const nav = useNav();
  const mutation = useMutation();
  const { item, seen } = entry;
  return (
    <>
      <Menu
        label={t("item.more")}
        items={[
          {
            label: t("inbox.handoff"),
            icon: "handoff",
            onSelect: () => nav.push({ screen: "handoff", itemId: item.id }),
          },
          seen
            ? {
                label: t("inbox.putBack"),
                icon: "eye",
                onSelect: () => void mutation.run(() => api().inbox.unmark(item.subject)),
              }
            : {
                label: t("inbox.done"),
                icon: "check",
                onSelect: () =>
                  void mutation
                    .run(() => api().inbox.mark(item.subject, item.signature, "done"))
                    .then(() => nav.pop()),
              },
        ]}
      />
      {mutation.error ? (
        <span className="sr-only" role="alert">
          {mutation.error}
        </span>
      ) : null}
    </>
  );
}

/** An inbox item with all of its content and its proposed actions. */
export function ItemScreen({ itemId }: { readonly itemId: string }) {
  const t = useT();
  const nav = useNav();
  // "automations": the header shows the automation's current name after a rename.
  const q = useQuery(["inbox", "automations"], () => api().inbox.get(), itemId);
  const entry = q.data
    ? [...q.data.entries, ...q.data.attention].find((e) => e.item.id === itemId)
    : undefined;
  // One recommended next step: the first change waiting for approval.
  const firstProposed = entry?.actions.find((a) => a.state === "proposed")?.id;
  const now = useNow();
  return (
    <Page
      title={entry?.automationName ?? t("item.title")}
      sub={
        entry ? (
          <time dateTime={entry.item.createdAt} title={dateTime(entry.item.createdAt, t.locale)}>
            {relativeTime(entry.item.createdAt, t.locale, now)}
          </time>
        ) : undefined
      }
      onBack={nav.pop}
    >
      {!q.data ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : !entry ? (
        <p className="muted">{t("item.gone")}</p>
      ) : (
        <>
          <ItemContent entry={entry} source={false} />
          {entry.actions.length > 0 ? (
            <section className="section" aria-label={t("item.actions")}>
              <h3 className="section-title">{t("item.actions")}</h3>
              <ul className="section-box">
                {entry.actions.map((action) => (
                  <li key={action.id} className="box-row">
                    <span className="box-row-text">{action.label}</span>
                    {/* Waiting is what this list is about; only other states get a chip. */}
                    {action.state === "proposed" ? null : <ActionStateChip state={action.state} />}
                    <Button
                      small
                      variant={action.id === firstProposed ? "primary" : "default"}
                      onClick={() => nav.push({ screen: "approval", actionId: action.id })}
                    >
                      {t("inbox.review")}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <ItemBar entry={entry} primary={!firstProposed} />
        </>
      )}
    </Page>
  );
}

/**
 * What the user can do with an item, in sight: open it where it lives, mark it
 * seen (and go back), or hand it off.
 */
function ItemBar({
  entry,
  primary,
}: {
  readonly entry: InboxEntryView;
  /** No draft is waiting, so opening the thing is the next step. */
  readonly primary: boolean;
}) {
  const t = useT();
  const nav = useNav();
  const mutation = useMutation();
  const { item, seen } = entry;
  return (
    <div className="item-bar">
      {item.links.map((link, i) => (
        <Button
          key={link.url}
          variant={primary && i === 0 ? "primary" : "default"}
          icon="external"
          title={link.url}
          onClick={() => mutation.run(() => api().app.openExternal(link.url))}
        >
          {link.label}
        </Button>
      ))}
      <span className="item-bar-gap" />
      {seen ? (
        <Button
          icon="eye"
          disabled={mutation.busy}
          onClick={() => mutation.run(() => api().inbox.unmark(item.subject))}
        >
          {t("inbox.putBack")}
        </Button>
      ) : (
        <Button
          icon="check"
          disabled={mutation.busy}
          onClick={() =>
            void mutation
              .run(() => api().inbox.mark(item.subject, item.signature, "done"))
              .then(() => nav.pop())
          }
        >
          {t("inbox.done")}
        </Button>
      )}
      <Button icon="handoff" onClick={() => nav.push({ screen: "handoff", itemId: item.id })}>
        {t("inbox.handoff")}
      </Button>
      <ErrorText error={mutation.error} />
    </div>
  );
}

export function ApprovalScreen({ actionId }: { readonly actionId: string }) {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["inbox", "automations"], () => api().inbox.get(), actionId);
  // The action returned by the last approve/dismiss/retry, newer than the inbox snapshot.
  const [latest, setLatest] = useState<Action | null>(null);

  const found = q.data ? findEntry([...q.data.entries, ...q.data.attention], actionId) : null;
  const action = latest?.id === actionId ? latest : (found?.action ?? null);

  if (!action) {
    return (
      <Page title={t("approval.title")} onBack={nav.pop}>
        {!q.data ? (
          q.error ? (
            <LoadError error={q.error} onRetry={q.reload} />
          ) : (
            <Loading />
          )
        ) : (
          <p className="muted">{t("approval.gone")}</p>
        )}
      </Page>
    );
  }
  return <ApprovalBody action={action} entry={found?.entry ?? null} onResult={setLatest} />;
}

/** An action in place, inside an open inbox row: the same fields, checks and buttons. */
export function InlineApproval({
  action,
  entry,
}: {
  readonly action: Action;
  readonly entry: InboxEntryView;
}) {
  // The action returned by the last approve/dismiss/retry, until the inbox catches up.
  const [latest, setLatest] = useState<Action | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh snapshot replaces it
  useEffect(() => setLatest(null), [action]);
  return <ApprovalBody action={latest ?? action} entry={entry} onResult={setLatest} inline />;
}

function ApprovalBody({
  action,
  entry,
  onResult,
  inline = false,
}: {
  /** Inside an inbox row instead of a screen of its own. */
  readonly inline?: boolean;
  readonly action: Action;
  readonly entry: InboxEntryView | null;
  readonly onResult: (action: Action) => void;
}) {
  const t = useT();
  const nav = useNav();
  const mutation = useMutation();
  // Fields shown as JSON text (too deep or too large to show as fields).
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Fields shown as fields: the edited value, same shape as the original.
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [failedApproves, setFailedApproves] = useState(0);
  const boxRef = useRef<HTMLElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  // After a refused approve, show the first problem: its field, focused.
  useEffect(() => {
    if (failedApproves === 0) return;
    const target = boxRef.current?.querySelector<HTMLElement>("[aria-invalid=true]");
    if (!target) return;
    target.scrollIntoView?.({ block: "center" });
    target.focus({ preventScroll: true });
  }, [failedApproves]);
  // An error from the main process is shown below everything; bring it into view.
  useEffect(() => {
    if (mutation.error) errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [mutation.error]);

  const apps = useQuery(["integrations"], () => api().integrations.list());
  const integration = apps.data?.find(
    (v) => v.integration.id === action.tool.integrationId,
  )?.integration;
  const appName = integration?.name ?? action.tool.integrationId;

  const keys = [...new Set([...Object.keys(action.args), ...action.editable])];
  const editable = new Set(action.editable);
  const canEdit = action.state === "proposed";
  const toolName = `${action.tool.integrationId}/${action.tool.tool}`;
  const editKeys = keys.filter((key) => canEdit && editable.has(key));
  const fixedKeys = keys.filter((key) => !(canEdit && editable.has(key)));
  const asFields = (key: string) => isStructured(action.args[key]);

  const draftOf = (key: string) => drafts[key] ?? toText(action.args[key]);
  const editedValue = (key: string) => (key in values ? values[key] : action.args[key]);

  /**
   * The edits to send, or the fields that cannot be read. What the user sees
   * in the fields is exactly what is sent; nothing else changes.
   */
  const collect = (): { edits: Record<string, unknown>; errors: Record<string, string> } => {
    const edits: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    const mustBe = (kind: ArgKind) => t(`approval.mustBe.${kind}`);
    for (const key of action.editable) {
      const original = action.args[key];
      if (asFields(key)) {
        if (!(key in values)) continue;
        const read = finalize(original, values[key], [key]);
        if (!read.ok) errors[pathKey(read.path)] = mustBe(read.kind);
        else if (
          original === undefined
            ? read.value !== ""
            : JSON.stringify(read.value) !== JSON.stringify(original)
        )
          edits[key] = read.value;
        continue;
      }
      const draft = drafts[key];
      if (draft === undefined) continue;
      const parsed = parseEdit(draft, original);
      if (!parsed.ok) errors[pathKey([key])] = mustBe(parsed.kind);
      else if (JSON.stringify(parsed.value) !== JSON.stringify(original)) edits[key] = parsed.value;
    }
    return { edits, errors };
  };

  const approve = async () => {
    const { edits, errors } = collect();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setFailedApproves((n) => n + 1);
      return;
    }
    const result = await mutation.run(() => api().actions.approve(action.id, edits));
    if (result) onResult(result);
  };

  const onFieldChange = (path: Path, value: unknown) => {
    const [key] = path as [string, ...Path];
    setValues((v) => ({ ...v, [key]: setAt(editedValue(key), path.slice(1), value) }));
    setFieldErrors(({ [pathKey(path)]: _gone, ...rest }) => rest);
  };

  // The arguments as they will be sent, with the edits so far.
  const outgoing = canEdit ? { ...action.args, ...collect().edits } : action.args;

  const dismiss = async () => {
    const result = await mutation.run(() => api().actions.dismiss(action.id));
    if (result) onResult(result);
  };

  const retry = async () => {
    const result = await mutation.run(() => api().actions.retry(action.id));
    if (result) {
      setDrafts({});
      setValues({});
      onResult(result);
    }
  };

  const markChecked = async () => {
    const ok = await mutation.run(async () => {
      await api().actions.markChecked(action.id);
      return true;
    });
    if (ok && !inline) nav.pop();
  };

  const inFlight = mutation.busy || action.state === "approved" || action.state === "executing";
  const effect = actionEffect(action.tool.tool, outgoing);
  const replacedBy = entry?.replacedBy;

  // Checking by hand starts where it was sent.
  const link =
    actionLink(undefined, action.args, integration?.allowedLinkHosts ?? []) ??
    entry?.item.links[0]?.url;
  const where = link ? (
    <Button
      variant="primary"
      icon="external"
      title={link}
      disabled={mutation.busy}
      onClick={() => mutation.run(() => api().app.openExternal(link))}
    >
      {t("approval.openIn", { name: t.locale === "tr" ? trLocative(appName) : appName })}
    </Button>
  ) : null;

  // Yes-or-no settings wait behind one line that says how they are set.
  const options = editKeys.filter((key) => typeof action.args[key] === "boolean");
  const asOptions = options.length < editKeys.length ? options : [];
  const target = actionTarget(outgoing);

  const footer = canEdit ? (
    <>
      <Button disabled={inFlight} onClick={dismiss}>
        {t("approval.dismiss")}
      </Button>
      <Button variant="primary" icon="check" busy={inFlight} onClick={approve}>
        {t(inFlight ? `approval.busy.${effect}` : `approval.do.${effect}`)}
      </Button>
    </>
  ) : action.state === "stale" ? (
    <>
      {replacedBy ? (
        <Button onClick={() => nav.replace({ screen: "item", itemId: replacedBy })}>
          {t("approval.openNew")}
        </Button>
      ) : null}
      <Button variant={where ? "default" : "primary"} disabled={mutation.busy} onClick={dismiss}>
        {t("inbox.hide")}
      </Button>
      {where}
    </>
  ) : action.state === "unknown" ? (
    <>
      <Button
        variant={where ? "default" : "primary"}
        icon="check"
        busy={mutation.busy}
        onClick={markChecked}
      >
        {t("approval.checked")}
      </Button>
      {where}
    </>
  ) : action.state === "failed" ? (
    <>
      <Button disabled={mutation.busy} onClick={dismiss}>
        {t("inbox.hide")}
      </Button>
      <Button variant="primary" icon="refresh" busy={mutation.busy} onClick={retry}>
        {t("approval.retry")}
      </Button>
    </>
  ) : undefined;

  const field = (key: string) =>
    asFields(key) ? (
      <ArgFields
        key={key}
        name={key}
        original={action.args[key]}
        value={editedValue(key)}
        path={[key]}
        disabled={inFlight}
        errors={fieldErrors}
        onChange={onFieldChange}
      />
    ) : (
      <EditableArg
        key={key}
        name={key}
        value={draftOf(key)}
        disabled={inFlight}
        error={fieldErrors[pathKey([key])] ?? null}
        onChange={(v) => {
          setDrafts((d) => ({ ...d, [key]: v }));
          setFieldErrors(({ [pathKey([key])]: _gone, ...rest }) => rest);
        }}
      />
    );

  // How it is re-checked and the raw arguments: one click away, and open when
  // there is nothing to edit, so what is sent is always in view.
  const details = (
    <Disclosure
      className="action-details"
      summary={t("common.details")}
      defaultOpen={canEdit && editKeys.length === 0 && fixedKeys.length > 0}
    >
      <code className="action-tool">{toolName}</code>
      {fixedKeys.length > 0 ? (
        <dl className="args">
          {fixedKeys.map((key) => (
            <div key={key} className="arg">
              <dt title={key}>{fieldLabel(key, t)}</dt>
              <dd className={cx(typeof action.args[key] !== "string" && "mono")}>
                {typeof action.args[key] === "string" ? (
                  <LongText text={action.args[key]} />
                ) : (
                  <pre>{toText(action.args[key])}</pre>
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {editKeys.length > 0 ? (
        <div className="action-raw">
          <span className="hint">{t("approval.raw")}</span>
          <pre className="code-box">{JSON.stringify(outgoing, null, 2)}</pre>
        </div>
      ) : null}
      {action.precondition ? (
        <div className="hint">
          {t("approval.precondition", {
            tool: `${action.precondition.tool.integrationId}/${action.precondition.tool.tool}`,
          })}
          {Object.keys(action.precondition.args).length > 0 ? (
            <pre className="code-box">{toText(action.precondition.args)}</pre>
          ) : null}
        </div>
      ) : null}
    </Disclosure>
  );

  const promise = canEdit ? <p className="promise">{t(`approval.promise.${effect}`)}</p> : null;
  // Once it is sent, the outcome shows what went out and where.
  const sentInline = inline && action.state === "done";

  const box = (
    <>
      <section className="action-box" aria-label={action.label} ref={boxRef} hidden={sentInline}>
        <div className="action-head">
          <div className="action-name">
            <span className="action-label">{action.label}</span>
            <span className="hint">{target ? `${appName} · ${target}` : appName}</span>
          </div>
          {/* In the inbox the outcome below already says it. */}
          {canEdit || inline ? null : <ActionStateChip state={action.state} />}
        </div>
        {editKeys.filter((key) => !asOptions.includes(key)).map(field)}
        {asOptions.length > 0 ? (
          <Disclosure
            summary={asOptions
              .map(
                (key) =>
                  `${fieldLabel(key, t)}: ${t(editedValue(key) === true ? "common.on" : "common.off")}`,
              )
              .join(" · ")}
          >
            {asOptions.map(field)}
          </Disclosure>
        ) : null}
        {keys.length === 0 ? <p className="muted">{t("approval.noArgs")}</p> : null}
        {inline ? null : details}
      </section>
      {inline ? null : promise}
      {inline && canEdit && editKeys.length === 0 ? details : null}
      {inline && canEdit && footer ? <div className="button-row inline-foot">{footer}</div> : null}
      {inline ? promise : null}
      {inline && canEdit && editKeys.length > 0 ? details : null}

      <Outcome
        action={action}
        inline={inline}
        place={target ? `${appName} · ${target}` : appName}
      />
      {inline && !canEdit && footer ? <div className="button-row inline-foot">{footer}</div> : null}
      {inline && !canEdit && !sentInline ? details : null}
      <div ref={errorRef}>
        <ErrorText error={mutation.error} />
      </div>
      {/* In the inbox the history only helps when something went wrong. */}
      {inline && (canEdit || action.state === "done" || action.state === "dismissed") ? null : (
        <ActionLog actionId={action.id} version={action.state} />
      )}
    </>
  );
  if (inline) return box;
  return (
    <Page
      title={t("approval.title")}
      onBack={nav.pop}
      actions={entry ? <ItemMenu entry={entry} /> : undefined}
      footer={footer}
    >
      {entry ? <ItemContent entry={entry} compact /> : null}
      {box}
    </Page>
  );
}

/** An argument too deep or too large for fields, edited as JSON text. */
function EditableArg({
  name,
  value,
  disabled,
  error,
  onChange,
}: {
  readonly name: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly error: string | null;
  readonly onChange: (value: string) => void;
}) {
  const t = useT();
  return (
    <Field
      label={fieldLabel(name, t)}
      className="arg-editable"
      hint={t("approval.jsonHint")}
      error={error}
    >
      {(id, describedBy) => (
        <textarea
          id={id}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          className="input mono"
          rows={Math.min(
            14,
            Math.max(4, value.split("\n").length + 1, Math.ceil(value.length / 70) + 1),
          )}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

function Outcome({
  action,
  inline,
  place,
}: {
  readonly inline: boolean;
  readonly action: Action;
  /** The app and where in it: "GitHub · acme/webhooks #482". */
  readonly place: string;
}) {
  const t = useT();
  const nav = useNav();
  // Once it is settled there is nothing left to do here.
  const back = inline ? null : (
    <Button small icon="inbox" onClick={() => nav.setTab("inbox")}>
      {t("approval.backToInbox")}
    </Button>
  );
  switch (action.state) {
    case "proposed":
      return null;
    case "approved":
    case "executing":
      return (
        <div className="outcome tone-busy" role="status">
          <Spinner />
          {t(`approval.executing.${actionEffect(action.tool.tool, action.args)}`)}
        </div>
      );
    case "done":
      return <Done action={action} back={back} place={place} inline={inline} />;
    case "stale":
      return (
        <div className="outcome tone-neutral" role="status">
          <div className="outcome-title">{t("approval.stale")}</div>
          <div className="button-row">{back}</div>
        </div>
      );
    case "failed":
      return (
        <div className="outcome tone-fail" role="alert">
          <div className="outcome-title">{t("approval.failed")}</div>
          {action.error ? <p className="pre">{t.message(action.error)}</p> : null}
        </div>
      );
    case "unknown":
      return (
        <div className="outcome tone-fail" role="alert">
          <div className="outcome-title">{t("approval.unknown")}</div>
          {action.error ? <p className="pre">{t.message(action.error)}</p> : null}
          <p className="hint">{t("approval.unknownHint")}</p>
        </div>
      );
    case "dismissed":
      return (
        <div className="outcome tone-neutral" role="status">
          {t("approval.dismissed")}
          <div className="button-row">{back}</div>
        </div>
      );
  }
}

/**
 * Sent: one line, a link to what was made when the answer has one on a host
 * the user allowed for that app, and the raw answer under Details.
 */
function Done({
  action,
  back,
  place,
  inline,
}: {
  readonly action: Action;
  readonly back: ReactNode;
  readonly place: string;
  readonly inline: boolean;
}) {
  const t = useT();
  const open = useMutation();
  const q = useQuery(["integrations"], () => api().integrations.list());
  const integration = q.data?.find(
    (v) => v.integration.id === action.tool.integrationId,
  )?.integration;
  const link = integration
    ? actionLink(action.result, action.args, integration.allowedLinkHosts)
    : null;
  const name = integration?.name ?? action.tool.integrationId;
  const texts = action.editable.flatMap((key) => {
    const v = action.args[key];
    return typeof v === "string" && v.trim() ? [{ key, text: v }] : [];
  });
  return (
    <div className="outcome tone-ok" role="status">
      <div className="outcome-title">
        <Icon name="check" />
        {t(`approval.done.${actionEffect(action.tool.tool, action.args)}`)}
      </div>
      {inline ? (
        <div className="sent-what">
          <p className="hint">{place}</p>
          {texts.map(({ key, text }) => (
            <LongText key={key} text={text} />
          ))}
        </div>
      ) : null}
      <div className="button-row">
        {link ? (
          <Button
            small
            variant={inline ? "default" : "primary"}
            icon="external"
            busy={open.busy}
            onClick={() => void open.run(() => api().app.openExternal(link))}
          >
            {t("approval.openIn", { name: t.locale === "tr" ? trLocative(name) : name })}
          </Button>
        ) : null}
        {back}
      </div>
      <ErrorText error={open.error} />
      {action.result || inline ? (
        <Disclosure className="outcome-details" summary={t("common.details")}>
          {inline ? (
            <>
              <span className="hint">{t("approval.raw")}</span>
              <pre className="code-box">{JSON.stringify(action.args, null, 2)}</pre>
            </>
          ) : null}
          {action.result ? <pre className="code-box">{prettyResult(action.result)}</pre> : null}
        </Disclosure>
      ) : null}
    </div>
  );
}

/** A JSON answer, indented; any other text as it is. */
function prettyResult(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function ActionLog({ actionId, version }: { readonly actionId: string; readonly version: string }) {
  const t = useT();
  const now = useNow();
  const q = useQuery(["inbox"], () => api().actions.log(actionId), `${actionId}:${version}`);
  if (!q.data || q.data.length === 0) return null;
  return (
    <Disclosure className="section" summary={t("approval.log")}>
      <ol className="log">
        {q.data.map((entry) => (
          <li key={entry.id}>
            <time dateTime={entry.at} title={dateTime(entry.at, t.locale)}>
              {relativeTime(entry.at, t.locale, now)}
            </time>
            <span className="log-event">{logEventLabel(entry.event, t)}</span>
            {entry.detail ? (
              <span className="log-detail pre">{t.message(entry.detail)}</span>
            ) : null}
          </li>
        ))}
      </ol>
    </Disclosure>
  );
}

const LOG_EVENTS = [
  "proposed",
  "approve",
  "approved",
  "start",
  "executing",
  "succeeded",
  "done",
  "failed",
  "unknown",
  "stale",
  "precheck-failed",
  "dismiss",
  "dismissed",
  "reset",
  "checked",
] as const;

/** Store event names ("approve", "start"...) in words. Unknown ones are shown as they are. */
function logEventLabel(event: string, t: ReturnType<typeof useT>): string {
  const known = LOG_EVENTS.find((e) => e === event);
  return known ? t(`log.event.${known}`) : event;
}
