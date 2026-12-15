import { type ReactNode, useCallback, useState } from "react";
import type { InboxEntryView, InboxMark, InboxView } from "../../../shared/api.js";
import { waitingCount } from "../../../shared/inbox.js";
import { api, useMutation, useNow, useQuery } from "../data.js";
import { cleanTitle, cx, errorFix, plainError } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { plainMarkdown } from "../ui/markdown.js";
import { ActionStateChip } from "../ui/status.js";
import {
  Button,
  Disclosure,
  EmptyState,
  ErrorText,
  IconButton,
  LoadError,
  Loading,
  Page,
  ShowMore,
  UndoMessage,
  useShowMore,
} from "../ui/ui.js";
import { InlineApproval } from "./approval.js";
import { ExpiredSignIns } from "./connect.js";
import { ItemContent } from "./item-content.js";

/** Rows shown before "Show N more". */
const PAGE = 20;

type Group = "today" | "later" | "done";
const groupOf = (e: InboxEntryView): Group =>
  !e.seen ? "today" : e.mark === "later" ? "later" : "done";

interface Undo {
  readonly id: number;
  readonly text: string;
  readonly run: () => Promise<void>;
}

/**
 * What waits for the user, as a to-do list (docs/design.md). Rows open in
 * place. An open row stays where it is, even once its draft is sent, so the
 * result can be read; closing it moves it to its group.
 */
export function InboxScreen() {
  const t = useT();
  const nav = useNav();
  const now = useNow();
  const q = useQuery(["inbox", "undo", "automations"], () => api().inbox.get());
  // Only to offer "Create automation" when the inbox is empty because there are none.
  const automations = useQuery(["automations"], () => api().automations.list());
  const [open, setOpen] = useState<ReadonlyMap<string, Group>>(new Map());
  const [undo, setUndo] = useState<Undo | null>(null);
  const clearUndo = useCallback(() => setUndo(null), []);

  const view = q.data;
  const inGroup = (group: Group) =>
    (view?.entries ?? []).filter((e) => (open.get(e.item.id) ?? groupOf(e)) === group);
  const today = inGroup("today");
  const later = inGroup("later");
  const done = inGroup("done");
  const waiting = view ? waitingCount(view.entries, view.attention) : 0;
  // A long inbox shows its first page; the rest waits behind "Show N more".
  const page = useShowMore(today, PAGE);
  // An old draft sits right under the item that replaced it; the rest of what
  // needs a look comes first.
  const shownIds = new Set(page.visible.map((e) => e.item.id));
  const underneath = (id: string) => (view?.attention ?? []).filter((a) => a.replacedBy === id);
  const onTop = (view?.attention ?? []).filter((a) => !a.replacedBy || !shownIds.has(a.replacedBy));

  const toggle = (id: string, group: Group) =>
    setOpen((was) => {
      const next = new Map(was);
      if (!next.delete(id)) next.set(id, group);
      return next;
    });
  const close = (id: string) =>
    setOpen((was) => {
      const next = new Map(was);
      next.delete(id);
      return next;
    });

  const row = (
    entry: InboxEntryView,
    group: Group,
    extra?: { attention: true; nested?: boolean },
  ) => (
    <EntryRow
      key={entry.item.id}
      entry={entry}
      group={group}
      open={open.has(entry.item.id)}
      onToggle={() => toggle(entry.item.id, group)}
      onLeave={(text, run) => {
        close(entry.item.id);
        setUndo({ id: Date.now(), text, run });
      }}
      {...extra}
    />
  );

  const isToday = (iso: string | undefined) =>
    iso !== undefined && new Date(iso).toDateString() === new Date(now).toDateString();
  const laterToday = later.filter((e) => isToday(e.until));
  const tomorrow = later.filter((e) => !isToday(e.until));
  const nothingWaits = onTop.length === 0 && today.length === 0;

  return (
    <Page
      title={t("tabs.inbox")}
      sub={
        view && waiting > 0 ? (
          <span aria-live="polite">{t.plural("inbox.count", waiting)}</span>
        ) : undefined
      }
    >
      {!view ? (
        q.error ? (
          <LoadError error={q.error} onRetry={q.reload} />
        ) : (
          <Loading />
        )
      ) : (
        <div className="todo">
          <ExpiredSignIns />
          <ErrorText error={q.error} />
          {nothingWaits ? (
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
          ) : (
            <TodoGroup title={t("inbox.today")}>
              {onTop.map((e) => row(e, "today", { attention: true }))}
              {page.visible.flatMap((e) => [
                row(e, "today"),
                ...underneath(e.item.id).map((old) =>
                  row(old, "today", { attention: true, nested: true }),
                ),
              ])}
            </TodoGroup>
          )}
          <ShowMore hidden={page.hidden} onClick={page.showAll} />
          <OtherRows view={view} onHidden={(text, run) => setUndo({ id: Date.now(), text, run })} />
          {laterToday.length > 0 ? (
            <TodoGroup title={t("inbox.laterToday")}>
              {laterToday.map((e) => row(e, "later"))}
            </TodoGroup>
          ) : null}
          {tomorrow.length > 0 ? (
            <TodoGroup title={t("inbox.tomorrow")}>
              {tomorrow.map((e) => row(e, "later"))}
            </TodoGroup>
          ) : null}
          {done.length > 0 ? (
            <Disclosure className="todo-done" summary={t.plural("inbox.doneCount", done.length)}>
              <ul className="list">{done.map((e) => row(e, "done"))}</ul>
            </Disclosure>
          ) : null}
        </div>
      )}
      {undo ? (
        <UndoMessage key={undo.id} text={undo.text} onUndo={undo.run} onGone={clearUndo} />
      ) : null}
    </Page>
  );
}

function TodoGroup({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="todo-group" aria-label={title}>
      <h3>{title}</h3>
      <ul className="list">{children}</ul>
    </section>
  );
}

/** The failed automation's one way forward: the screen that fixes it, else another try. */
function FailedRow({
  failing,
  onHidden,
}: {
  readonly failing: InboxView["failing"][number];
  readonly onHidden: (text: string, undo: () => Promise<void>) => void;
}) {
  const t = useT();
  const nav = useNav();
  const mutation = useMutation();
  const { automationId, name, error } = failing;
  const fix = errorFix(error);
  const [label, go] =
    fix.kind === "settings"
      ? [t("run.fix.settings"), () => nav.setTab("settings")]
      : fix.kind === "integration"
        ? [t("run.fix.integration"), () => nav.push({ screen: "integration", id: fix.id })]
        : fix.kind === "integrations"
          ? [t("run.fix.integrations"), () => nav.setTab("integrations")]
          : fix.kind === "edit"
            ? [t("run.fix.edit"), () => nav.push({ screen: "editor", id: automationId })]
            : [
                t("run.fix.retry"),
                () =>
                  void mutation.run(async () => {
                    const result = await api().automations.runNow(automationId);
                    if ("error" in result) throw new Error(result.error);
                    nav.push({ screen: "run", runId: result.runId });
                  }),
              ];
  return (
    <li className="row todo-row is-fail">
      <span className="todo-alert" aria-hidden="true">
        <Icon name="warning" size={18} />
      </span>
      <button
        type="button"
        className="row-main"
        onClick={() => nav.push({ screen: "runs", automationId })}
      >
        <span className="row-title">{t("inbox.failed", { name })}</span>
        <span className="row-sub">
          <span className="row-line is-wrap">{plainError(error, t)}</span>
        </span>
      </button>
      <div className="row-end">
        <Button small busy={mutation.busy} onClick={go}>
          {label}
        </Button>
        <IconButton
          icon="x"
          label={t("inbox.hide")}
          disabled={mutation.busy}
          onClick={() =>
            void mutation.run(async () => {
              await api().inbox.hideFailure(automationId, true);
              onHidden(t("inbox.hidden"), () => api().inbox.hideFailure(automationId, false));
            })
          }
        />
      </div>
      {mutation.error ? (
        <div className="row-error">
          <ErrorText error={mutation.error} />
        </div>
      ) : null}
    </li>
  );
}

/** A change the user asked to be reminded to undo. Cronbird does not undo it. */
function UndoDueRow({ entry }: { readonly entry: InboxView["undoDue"][number] }) {
  const t = useT();
  const mutation = useMutation();
  return (
    <li className="row todo-row">
      <span className="todo-alert is-quiet" aria-hidden="true">
        <Icon name="undo" size={18} />
      </span>
      <div className="row-main">
        <span className="row-title">{entry.title}</span>
        {entry.note ? (
          <span className="row-sub">
            <span className="row-line is-wrap">{entry.note}</span>
          </span>
        ) : null}
      </div>
      <div className="row-end">
        <Button
          small
          busy={mutation.busy}
          onClick={() => mutation.run(() => api().undo.complete(entry.id))}
        >
          {t("inbox.undone")}
        </Button>
      </div>
      {mutation.error ? (
        <div className="row-error">
          <ErrorText error={mutation.error} />
        </div>
      ) : null}
    </li>
  );
}

/** Not findings, but still the user's to settle: below today's work, each with its own button. */
function OtherRows({
  view,
  onHidden,
}: {
  readonly view: InboxView;
  readonly onHidden: (text: string, undo: () => Promise<void>) => void;
}) {
  const t = useT();
  const { failing, undoDue } = view;
  if (failing.length === 0 && undoDue.length === 0) return null;
  return (
    <TodoGroup title={t("inbox.other")}>
      {undoDue.map((u) => (
        <UndoDueRow key={u.id} entry={u} />
      ))}
      {failing.map((f) => (
        <FailedRow key={f.automationId} failing={f} onHidden={onHidden} />
      ))}
    </TodoGroup>
  );
}

/** What a row that needs a look is about: the worst of its actions, in words. */
function needsText(entry: InboxEntryView, t: ReturnType<typeof useT>): string {
  const has = (state: string) => entry.actions.some((a) => a.state === state);
  if (has("unknown")) return t("inbox.needs.unknown");
  if (has("failed")) return t("inbox.needs.failed");
  if (has("stale")) return t("inbox.needs.stale");
  return t("action.state.executing");
}

/**
 * Before a row leaves, focus moves to its neighbour, so the keyboard keeps its
 * place in the list.
 */
function focusNeighbour(row: HTMLElement | null): void {
  const next = row?.nextElementSibling ?? row?.previousElementSibling;
  const target =
    next?.querySelector<HTMLElement>(".row-main") ??
    document.querySelector<HTMLElement>(".page-title h2");
  target?.focus();
}

/** One thing to do. Every string from the agent is plain text. */
function EntryRow({
  entry,
  group,
  open,
  onToggle,
  onLeave,
  attention = false,
  nested = false,
}: {
  readonly entry: InboxEntryView;
  readonly group: Group;
  readonly open: boolean;
  readonly onToggle: () => void;
  /** The row was put away: say so and offer to undo it. */
  readonly onLeave: (text: string, undo: () => Promise<void>) => void;
  /** An action of an item that left the inbox still needs a look. */
  readonly attention?: boolean;
  /** Shown under the newer item about the same subject. */
  readonly nested?: boolean;
}) {
  const t = useT();
  const mutation = useMutation();
  // Once opened it stays mounted, so an edited draft survives closing the row.
  const [opened, setOpened] = useState(open);
  const { item, actions, mark } = entry;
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
    : attention
      ? "is-fail"
      : group === "done"
        ? "is-done"
        : mark || group === "later"
          ? "is-opened"
          : "is-new";
  // Sent while open: no longer a to-do, but not "done by you" either.
  const sent = entry.seen && group === "today";
  const line = plainMarkdown(item.reason || item.body.split("\n").find((l) => l.trim()) || "");
  const title = cleanTitle(item.title);

  const toggle = () => {
    setOpened(true);
    onToggle();
    // Opening it is reading it. Nothing to tell the user if that cannot be saved.
    if (!open && !attention && !mark) {
      api()
        .inbox.mark(item.subject, item.signature, "read")
        .catch(() => undefined);
    }
  };

  /** Puts the row away (or back), then offers to undo it. */
  const move = (row: HTMLElement | null, next: InboxMark | null, text: string) =>
    mutation.run(async () => {
      const before: InboxMark | null = mark === "later" ? "tomorrow" : (mark ?? null);
      const set = (m: InboxMark | null) =>
        m === null
          ? api().inbox.unmark(item.subject)
          : api().inbox.mark(item.subject, item.signature, m);
      await set(next);
      focusNeighbour(row);
      onLeave(text, () => set(before));
    });
  const rowOf = (el: HTMLElement) => el.closest<HTMLElement>("li");

  return (
    <li
      className={cx(
        "row",
        "todo-row",
        kind,
        nested && "is-nested",
        open && "is-open",
        sent && "is-sent",
      )}
    >
      {attention ? (
        <span className="todo-alert" aria-hidden="true">
          <Icon name={oldDraft ? "history" : "warning"} size={18} />
        </span>
      ) : sent ? (
        <span className="todo-alert is-ok" aria-hidden="true">
          <Icon name="check" size={18} />
        </span>
      ) : (
        <button
          type="button"
          className="todo-circle"
          aria-label={t(group === "done" ? "inbox.putBackItem" : "inbox.doneItem", { title })}
          title={t(group === "done" ? "inbox.putBack" : "inbox.done")}
          disabled={mutation.busy}
          onClick={(e) => {
            const row = rowOf(e.currentTarget);
            if (group === "done") void move(row, "read", t("inbox.movedBack"));
            else void move(row, "done", t("inbox.movedDone"));
          }}
        >
          <Icon name="check" size={13} />
        </button>
      )}
      <button type="button" className="row-main" aria-expanded={open} onClick={toggle}>
        <span className="row-title">{title}</span>
        <span className="row-sub">
          {attention ? (
            <span className="row-label">
              {oldDraft ? t("inbox.oldDraft") : needsText(entry, t)}
            </span>
          ) : null}
          {line ? <span className="row-line is-wrap">{line}</span> : null}
        </span>
        {kind === "is-new" ? <span className="sr-only">{t("inbox.unread")}</span> : null}
      </button>
      {attention || sent ? null : (
        <div className="row-end">
          {group === "later" ? (
            <IconButton
              icon="inbox"
              label={t("inbox.putBack")}
              disabled={mutation.busy}
              onClick={(e) => void move(rowOf(e.currentTarget), "read", t("inbox.movedBack"))}
            />
          ) : group === "today" ? (
            <IconButton
              icon="clock"
              label={t("inbox.remind")}
              disabled={mutation.busy}
              onClick={(e) => void move(rowOf(e.currentTarget), "tomorrow", t("inbox.movedLater"))}
            />
          ) : null}
          <IconButton
            icon="trash"
            label={t("inbox.delete")}
            disabled={mutation.busy}
            onClick={(e) => void move(rowOf(e.currentTarget), "deleted", t("inbox.movedDeleted"))}
          />
        </div>
      )}
      {mutation.error ? (
        <div className="row-error">
          <ErrorText error={mutation.error} />
        </div>
      ) : null}
      {open || opened ? (
        <div className="todo-open" hidden={!open}>
          <OpenItem entry={entry} />
        </div>
      ) : null}
    </li>
  );
}

/** What is needed to decide, then the one next step. */
function OpenItem({ entry }: { readonly entry: InboxEntryView }) {
  const t = useT();
  const nav = useNav();
  const mutation = useMutation();
  const { item, actions } = entry;
  const only = actions.length === 1 ? actions[0] : undefined;
  const firstProposed = actions.find((a) => a.state === "proposed")?.id;
  // Something broken is for a coding agent to fix; anything else is opened where it lives.
  const fix = actions.length === 0 && item.tone === "fail";
  // Settled or to be checked: the draft itself says where to look.
  const state = only?.state;
  const sent = state === "done";
  const leads = state === "unknown" || state === "stale";
  const links = sent || leads ? item.links.slice(1) : item.links;
  const handOff = () => nav.push({ screen: "handoff", itemId: item.id });
  return (
    <>
      {sent ? null : (
        <ItemContent entry={entry} source={false} heading={false} compact={actions.length > 0} />
      )}
      {only ? <InlineApproval action={only} entry={entry} /> : null}
      {actions.length > 1 ? (
        <ul className="section-box todo-drafts" aria-label={t("item.actions")}>
          {actions.map((action) => (
            <li key={action.id} className="box-row">
              <span className="box-row-text">{action.label}</span>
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
      ) : null}
      <div className="button-row todo-next">
        {fix ? (
          <Button variant="primary" onClick={handOff}>
            {t("inbox.handoff")}
          </Button>
        ) : null}
        {links.map((link, i) => (
          <Button
            key={link.url}
            variant={i === 0 && !fix && actions.length === 0 ? "primary" : "ghost"}
            title={link.url}
            onClick={() => mutation.run(() => api().app.openExternal(link.url))}
          >
            {link.label}
            <Icon name="external" size={14} />
          </Button>
        ))}
        {fix || sent || leads ? null : (
          <Button variant="ghost" onClick={handOff}>
            {t("inbox.handoff")}
          </Button>
        )}
      </div>
      <ErrorText error={mutation.error} />
    </>
  );
}
