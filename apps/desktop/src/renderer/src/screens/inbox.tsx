import { useState } from "react";
import type { InboxEntryView, InboxView } from "../../../shared/api.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import { cx, dateTime, relativeTime } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { ActionStateChip } from "../ui/status.js";
import {
  Button,
  EmptyState,
  ErrorText,
  LoadError,
  Loading,
  LongText,
  Toggle,
  ToneDot,
} from "../ui/ui.js";

export function InboxScreen() {
  const t = useT();
  const q = useQuery(["inbox", "undo", "automations"], () => api().inbox.get());
  const [showSeen, setShowSeen] = useState(false);

  if (!q.data) return q.error ? <LoadError error={q.error} onRetry={q.reload} /> : <Loading />;
  const view = q.data;
  const unseen = view.entries.filter((e) => !e.seen);
  const seenCount = view.entries.length - unseen.length;
  const visible = showSeen ? view.entries : unseen;
  const groups = groupByAutomation(visible);

  return (
    <div className="inbox">
      <InboxHeader view={view} />
      <div className="inbox-meta">
        <span className="inbox-count" aria-live="polite">
          {t.plural("inbox.count", unseen.length)}
        </span>
        {seenCount > 0 ? (
          <Toggle
            checked={showSeen}
            onChange={setShowSeen}
            label={t.plural("inbox.showSeen", seenCount)}
          />
        ) : null}
      </div>
      <ErrorText error={q.error} />

      {view.attention.length > 0 ? (
        <EntryGroup title={t("inbox.attention")} entries={view.attention} attention />
      ) : null}
      {groups.map((g) => (
        <EntryGroup key={g.automationId} title={g.name} entries={g.entries} />
      ))}
      {visible.length === 0 && view.attention.length === 0 ? (
        <EmptyState title={t("inbox.empty.title")} body={t("inbox.empty.body")} />
      ) : null}
    </div>
  );
}

function groupByAutomation(entries: readonly InboxEntryView[]) {
  const groups = new Map<
    string,
    { automationId: string; name: string; entries: InboxEntryView[] }
  >();
  for (const entry of entries) {
    const id = entry.item.automationId;
    let group = groups.get(id);
    if (!group) {
      group = { automationId: id, name: entry.automationName, entries: [] };
      groups.set(id, group);
    }
    group.entries.push(entry);
  }
  return [...groups.values()];
}

function InboxHeader({ view }: { readonly view: InboxView }) {
  const t = useT();
  const nav = useNav();
  const undo = useMutation();
  const { failing, undoDue } = view;
  if (failing.length === 0 && undoDue.length === 0) return null;

  const openFailing = () => {
    const only = failing[0];
    if (failing.length === 1 && only) nav.push({ screen: "runs", automationId: only.automationId });
    else nav.setTab("automations");
  };

  return (
    <div className="inbox-head">
      {failing.length > 0 ? (
        <div className="alert-line" role="alert">
          <Icon name="warning" />
          <span className="alert-text">
            {t.plural("inbox.failing", failing.length)}
            {failing.length === 1 && failing[0] ? (
              <span className="alert-detail">
                {failing[0].name}: {failing[0].error}
              </span>
            ) : null}
          </span>
          <button type="button" className="link-btn" onClick={openFailing}>
            {t("inbox.failing.open")}
          </button>
        </div>
      ) : null}
      {undoDue.length > 0 ? (
        <div className="undo-due">
          <div className="undo-due-title">
            <Icon name="history" />
            {t.plural("inbox.undoDue", undoDue.length)}
          </div>
          <ul className="undo-due-list">
            {undoDue.map((u) => (
              <li key={u.id}>
                <div>
                  <span className="undo-title">{u.title}</span>
                  {u.note ? <span className="hint pre">{u.note}</span> : null}
                </div>
                <Button
                  small
                  icon="check"
                  busy={undo.busy}
                  onClick={() => undo.run(() => api().undo.complete(u.id))}
                >
                  {t("undo.complete")}
                </Button>
              </li>
            ))}
          </ul>
          <ErrorText error={undo.error} />
        </div>
      ) : null}
    </div>
  );
}

function EntryGroup({
  title,
  entries,
  attention = false,
}: {
  readonly title: string;
  readonly entries: readonly InboxEntryView[];
  readonly attention?: boolean;
}) {
  return (
    <section className={cx("group", attention && "group-attention")} aria-label={title}>
      <h3 className="group-title">{title}</h3>
      <ul className="entries">
        {entries.map((entry) => (
          <EntryRow key={entry.item.id} entry={entry} />
        ))}
      </ul>
    </section>
  );
}

/** One inbox item. Every string from the agent is rendered as plain text. */
export function EntryRow({
  entry,
  readOnly = false,
}: {
  readonly entry: InboxEntryView;
  readonly readOnly?: boolean;
}) {
  const t = useT();
  const nav = useNav();
  const now = useNow();
  const mutation = useMutation();
  const { item, actions, seen } = entry;

  return (
    <li className={cx("entry", seen && "is-seen")}>
      <ToneDot tone={item.tone} label={t(`tone.${item.tone}`)} />
      <div className="entry-main">
        <div className="entry-top">
          <span className="entry-title">{item.title}</span>
          <time dateTime={item.createdAt} title={dateTime(item.createdAt, t.locale)}>
            {relativeTime(item.createdAt, t.locale, now)}
          </time>
        </div>
        {item.reason ? <p className="entry-reason">{item.reason}</p> : null}
        {item.body ? <LongText text={item.body} className="entry-body" /> : null}
        {item.links.length > 0 ? (
          <div className="links">
            {item.links.map((link) => (
              <button
                key={link.url}
                type="button"
                className="link-chip"
                title={link.url}
                onClick={() => mutation.run(() => api().app.openExternal(link.url))}
              >
                <Icon name="external" size={12} />
                {link.label}
              </button>
            ))}
          </div>
        ) : null}
        {actions.length > 0 ? (
          <ul className="entry-actions">
            {actions.map((action) => (
              <li key={action.id}>
                <span className="entry-action-label">{action.label}</span>
                <ActionStateChip state={action.state} />
                {readOnly ? null : (
                  <Button
                    small
                    variant={action.state === "proposed" ? "primary" : "default"}
                    onClick={() => nav.push({ screen: "approval", actionId: action.id })}
                  >
                    {t("inbox.review")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        <ErrorText error={mutation.error} />
      </div>
      {readOnly ? null : (
        <div className="entry-side">
          <Button
            small
            variant="ghost"
            title={t("inbox.handoff.hint")}
            onClick={() => nav.push({ screen: "handoff", itemId: item.id })}
          >
            {t("inbox.handoff")}
          </Button>
          {seen ? (
            <Button
              small
              variant="ghost"
              busy={mutation.busy}
              onClick={() => mutation.run(() => api().inbox.unmarkSeen(item.subject))}
            >
              {t("inbox.unsee")}
            </Button>
          ) : (
            <Button
              small
              icon="check"
              busy={mutation.busy}
              title={t("inbox.seen.hint")}
              onClick={() => mutation.run(() => api().inbox.markSeen(item.subject, item.signature))}
            >
              {t("inbox.seen")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
