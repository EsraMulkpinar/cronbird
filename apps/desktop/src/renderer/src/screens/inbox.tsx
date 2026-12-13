import { Fragment, useState } from "react";
import type { InboxEntryView, InboxView } from "../../../shared/api.js";
import { waitingCount } from "../../../shared/inbox.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import { cx, dateTime, plainError, relativeTime } from "../format.js";
import { useT } from "../locale.js";
import { type Nav, useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { Markdown, plainMarkdown } from "../ui/markdown.js";
import { ActionStateChip } from "../ui/status.js";
import {
  Button,
  Disclosure,
  EmptyState,
  ErrorText,
  IconButton,
  LoadError,
  Loading,
  LongText,
  Page,
  ShowMore,
  Toggle,
  useShowMore,
} from "../ui/ui.js";
import { ExpiredSignIns } from "./connect.js";

/** Rows shown before "Show N more". */
const PAGE = 20;

export function InboxScreen() {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["inbox", "undo", "automations"], () => api().inbox.get());
  // Only to offer "Create automation" when the inbox is empty because there are none.
  const automations = useQuery(["automations"], () => api().automations.list());
  const [showSeen, setShowSeen] = useState(false);

  const view = q.data;
  const unseen = view ? view.entries.filter((e) => !e.seen) : [];
  const seenCount = view ? view.entries.length - unseen.length : 0;
  const visible = view ? (showSeen ? view.entries : unseen) : [];
  const waiting = view ? waitingCount(view.entries, view.attention) : 0;
  // A long inbox shows its first page; the rest waits behind "Show N more".
  const page = useShowMore(visible, PAGE);
  // An old draft sits right under the item that replaced it; the rest of what
  // needs a look comes first.
  const shownIds = new Set(page.visible.map((e) => e.item.id));
  const underneath = (id: string) => (view?.attention ?? []).filter((a) => a.replacedBy === id);
  const onTop = (view?.attention ?? []).filter((a) => !a.replacedBy || !shownIds.has(a.replacedBy));

  return (
    <Page
      title={t("tabs.inbox")}
      sub={
        view && waiting > 0 ? (
          <span aria-live="polite">{t.plural("inbox.count", waiting)}</span>
        ) : undefined
      }
      actions={
        seenCount > 0 ? (
          <Toggle
            checked={showSeen}
            onChange={setShowSeen}
            label={t.plural("inbox.showSeen", seenCount)}
          />
        ) : undefined
      }
      wide
    >
      {!view ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          <InboxHeader view={view} />
          <ExpiredSignIns />
          <ErrorText error={q.error} />
          {view.attention.length > 0 || visible.length > 0 ? (
            <ul className="list">
              {onTop.map((entry) => (
                <EntryRow key={entry.item.id} entry={entry} attention />
              ))}
              {page.visible.map((entry) => (
                <Fragment key={entry.item.id}>
                  <EntryRow entry={entry} />
                  {underneath(entry.item.id).map((old) => (
                    <EntryRow key={old.item.id} entry={old} attention nested />
                  ))}
                </Fragment>
              ))}
            </ul>
          ) : null}
          <ShowMore hidden={page.hidden} onClick={page.showAll} />
          {view.attention.length > 0 || visible.length > 0 ? null : (
            <EmptyState icon="inbox" title={t("inbox.empty.title")} body={t("inbox.empty.body")}>
              {automations.data?.length === 0 ? (
                <Button
                  variant="primary"
                  icon="plus"
                  onClick={() => nav.push({ screen: "templates" })}
                >
                  {t("automations.create")}
                </Button>
              ) : null}
            </EmptyState>
          )}
        </>
      )}
    </Page>
  );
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
    <div className="banners">
      {failing.length > 0 ? (
        <div className="banner is-fail" role="alert">
          <Icon name="warning" />
          <span className="banner-text">
            <span className="banner-title">{t.plural("inbox.failing", failing.length)}</span>
            {failing.length === 1 && failing[0] ? (
              <span className="banner-detail">
                {failing[0].name}: {plainError(failing[0].error ?? "", t)}
              </span>
            ) : null}
          </span>
          <Button small onClick={openFailing}>
            {t("inbox.failing.open")}
          </Button>
        </div>
      ) : null}
      {undoDue.length > 0 ? (
        <div className="banner">
          <Icon name="undo" />
          <div className="banner-text">
            <span className="banner-title">{t.plural("inbox.undoDue", undoDue.length)}</span>
            <ul className="banner-list">
              {undoDue.map((u) => (
                <li key={u.id}>
                  <span className="banner-item">
                    <span>{u.title}</span>
                    {u.note ? <span className="hint pre">{u.note}</span> : null}
                  </span>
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
        </div>
      ) : null}
    </div>
  );
}

/** Where a row leads: straight to the approval when there is one action, else the item. */
export function openEntry(nav: Nav, entry: InboxEntryView) {
  const only = entry.actions.length === 1 ? entry.actions[0] : undefined;
  if (only) nav.push({ screen: "approval", actionId: only.id });
  else nav.push({ screen: "item", itemId: entry.item.id });
}

/** One inbox row: title, one line, time. Every string from the agent is plain text. */
function EntryRow({
  entry,
  attention = false,
  nested = false,
}: {
  readonly entry: InboxEntryView;
  /** An action of an item that left the inbox still needs a look. */
  readonly attention?: boolean;
  /** Shown under the newer item about the same subject. */
  readonly nested?: boolean;
}) {
  const t = useT();
  const nav = useNav();
  const now = useNow();
  const mutation = useMutation();
  const { item, actions, seen } = entry;
  const proposed = actions.some((a) => a.state === "proposed");
  const failed = attention || item.tone === "fail";
  // An old draft is superseded, not broken: shown quietly under the new one.
  // Only when all it holds is stale drafts: an action that may have been sent
  // (unknown), failed or is in flight still needs a look.
  const oldDraft =
    attention &&
    entry.replacedBy !== undefined &&
    actions.every(
      (a) =>
        a.state !== "unknown" &&
        a.state !== "failed" &&
        a.state !== "approved" &&
        a.state !== "executing",
    );
  const kind = oldDraft
    ? "is-read"
    : failed
      ? "is-fail"
      : proposed
        ? "is-wait"
        : seen
          ? "is-read"
          : "is-new";
  const line = plainMarkdown(item.reason || item.body.split("\n").find((l) => l.trim()) || "");

  return (
    <li className={cx("row", kind, nested && "is-nested")}>
      <span className="mark" aria-hidden="true" />
      <button type="button" className="row-main" onClick={() => openEntry(nav, entry)}>
        <span className="row-title">
          {attention ? (
            <span className="row-label">{t(oldDraft ? "inbox.oldDraft" : "inbox.attention")}</span>
          ) : null}
          {item.title}
        </span>
        <span className="row-sub">
          <span className="row-source">{entry.automationName}</span>
          {line ? <span className="row-line is-wrap">{line}</span> : null}
        </span>
        <span className="sr-only">{t(`tone.${item.tone}`)}</span>
      </button>
      <div className="row-end">
        {attention ? null : (
          <div className="row-acts">
            {seen ? (
              <IconButton
                icon="eye"
                label={t("inbox.unsee")}
                disabled={mutation.busy}
                onClick={() => mutation.run(() => api().inbox.unmarkSeen(item.subject))}
              />
            ) : (
              <IconButton
                icon="check"
                label={t("inbox.seen")}
                disabled={mutation.busy}
                onClick={() =>
                  mutation.run(() => api().inbox.markSeen(item.subject, item.signature))
                }
              />
            )}
            <IconButton
              icon="handoff"
              label={t("inbox.handoff")}
              onClick={() => nav.push({ screen: "handoff", itemId: item.id })}
            />
          </div>
        )}
        {actions.length > 0 ? (
          <Button small onClick={() => openEntry(nav, entry)}>
            {t("inbox.review")}
          </Button>
        ) : null}
        <time
          className="row-time"
          dateTime={item.createdAt}
          title={dateTime(item.createdAt, t.locale)}
        >
          {relativeTime(item.createdAt, t.locale, now)}
        </time>
      </div>
      {mutation.error ? (
        <div className="row-error">
          <ErrorText error={mutation.error} />
        </div>
      ) : null}
    </li>
  );
}

/** The item's own content: reason, body and links. Shared by the item and approval screens. */
export function ItemContent({
  entry,
  compact = false,
}: {
  readonly entry: InboxEntryView;
  /** Above a proposed change: the body waits behind "Show more". */
  readonly compact?: boolean;
}) {
  const t = useT();
  const now = useNow();
  const mutation = useMutation();
  const { item } = entry;
  return (
    <div className="item-content">
      <p className="item-from">
        {entry.automationName} ·{" "}
        <time dateTime={item.createdAt} title={dateTime(item.createdAt, t.locale)}>
          {relativeTime(item.createdAt, t.locale, now)}
        </time>
      </p>
      <h3 className="item-title">{item.title}</h3>
      {item.reason ? <p className="item-reason">{item.reason}</p> : null}
      {item.body ? (
        compact ? (
          // Opened, the whole body shows: no second "Show more" inside.
          <Disclosure summary={(open) => t(open ? "common.showLess" : "common.showMore")}>
            <Markdown text={item.body} className="item-body" />
          </Disclosure>
        ) : (
          <LongText text={item.body} className="item-body" markdown />
        )
      ) : null}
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
              {link.label}
              <Icon name="external" size={13} />
            </button>
          ))}
        </div>
      ) : null}
      <ErrorText error={mutation.error} />
    </div>
  );
}

/** A run's item, read-only, with everything inline. */
export function ItemSummary({
  entry,
  trial = false,
}: {
  readonly entry: InboxEntryView;
  readonly trial?: boolean;
}) {
  return (
    <li className="item-summary">
      <ItemContent entry={entry} />
      {entry.actions.length > 0 ? (
        <ul className="item-actions">
          {entry.actions.map((action) => (
            <li key={action.id}>
              <span>{action.label}</span>
              <ActionStateChip state={action.state} trial={trial} />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
