import type { InboxEntryView } from "../../../shared/api.js";
import { api, useMutation, useNow } from "../data.js";
import { cleanTitle, dateTime, relativeTime } from "../format.js";
import { useT } from "../locale.js";
import type { Nav } from "../nav.js";
import { Icon } from "../ui/icons.js";
import { Markdown } from "../ui/markdown.js";
import { Disclosure, ErrorText, LongText } from "../ui/ui.js";

/** Where a row leads: straight to the approval when there is one action, else the item. */
export function openEntry(nav: Nav, entry: InboxEntryView) {
  const only = entry.actions.length === 1 ? entry.actions[0] : undefined;
  if (only) nav.push({ screen: "approval", actionId: only.id });
  else nav.push({ screen: "item", itemId: entry.item.id });
}

/** The item's own content: reason, body and links. Shared by the inbox, item and approval screens. */
export function ItemContent({
  entry,
  compact = false,
  source = true,
  heading = true,
}: {
  readonly entry: InboxEntryView;
  /** The automation and time above the title; off where the page header shows them. */
  readonly source?: boolean;
  /** Title and reason; off in an open inbox row, which already shows them. */
  readonly heading?: boolean;
  /** Above a proposed change: the body waits behind "Show more". */
  readonly compact?: boolean;
}) {
  const t = useT();
  const now = useNow();
  const mutation = useMutation();
  const { item } = entry;
  return (
    <div className="item-content">
      {source ? (
        <p className="item-from">
          {entry.automationName} ·{" "}
          <time dateTime={item.createdAt} title={dateTime(item.createdAt, t.locale)}>
            {relativeTime(item.createdAt, t.locale, now)}
          </time>
        </p>
      ) : null}
      {heading ? <h3 className="item-title">{cleanTitle(item.title)}</h3> : null}
      {heading && item.reason ? <p className="item-reason">{item.reason}</p> : null}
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
      {source && item.links.length > 0 ? (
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
