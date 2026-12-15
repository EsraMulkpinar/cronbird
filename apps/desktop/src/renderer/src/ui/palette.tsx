import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { cx } from "../format.js";
import { useT } from "../locale.js";
import { Icon, type IconName } from "./icons.js";

export interface PaletteItem {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly icon?: IconName;
  readonly current?: boolean;
  /** A command, not a result: stays in the list whatever is typed. */
  readonly always?: boolean;
  readonly onSelect: () => void;
}

const isMac = /mac/i.test(navigator.platform);

/** Up to two letters for a name: "react-web-monorepo" is RW. */
function initials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map((w) => w.charAt(0)) : [name.slice(0, 2)];
  return letters.join("").toUpperCase();
}

/**
 * Search and pick one thing. Focus stays in the search field; the arrows move
 * the marked row, Enter picks it, Escape or a click outside closes.
 */
export function Palette({
  label,
  hint,
  items,
  error,
  onClose,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly items: readonly PaletteItem[];
  readonly error?: string | null;
  readonly onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [marked, setMarked] = useState(() =>
    Math.max(
      0,
      items.findIndex((i) => i.current),
    ),
  );

  // A modal dialog: the page behind is inert, and focus returns on close.
  useEffect(() => {
    const el = dialog.current;
    const before = document.activeElement;
    if (el && !el.open) el.showModal();
    search.current?.focus();
    return () => {
      el?.close();
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  const fold = (s: string) => s.toLocaleLowerCase(t.locale);
  const wanted = fold(query.trim());
  const shown = items.filter(
    (i) => i.always || fold(`${i.title} ${i.detail ?? ""}`).includes(wanted),
  );
  const at = Math.min(marked, shown.length - 1);
  // The number keys pick results, not commands.
  const numbered = shown.filter((i) => !i.always).slice(0, 9);

  useEffect(() => {
    list.current?.children[at]?.scrollIntoView?.({ block: "nearest" });
  }, [at]);

  const onKeyDown = (e: KeyboardEvent) => {
    // Nothing typed here reaches the screen behind.
    e.stopPropagation();
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step !== undefined) {
      e.preventDefault();
      setMarked((at + step + shown.length) % shown.length);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      shown[at]?.onSelect();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if ((isMac ? e.metaKey : e.ctrlKey) && /^[1-9]$/.test(e.key)) {
      e.preventDefault();
      numbered[Number(e.key) - 1]?.onSelect();
    }
  };

  return (
    // Escape does the same as a click outside.
    <dialog
      ref={dialog}
      className="palette"
      aria-label={label}
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
    >
      <div className="palette-in">
        <input
          ref={search}
          className="palette-search"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined}
          aria-label={label}
          placeholder={t("palette.search")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setMarked(0);
          }}
        />
        <p className="palette-hint">{hint ?? label}</p>
        <div
          id={`${id}-list`}
          ref={list}
          role="listbox"
          aria-label={label}
          className="palette-list"
        >
          {shown.map((item, i) => {
            const n = numbered.indexOf(item);
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the search field handles the keys
              <div
                key={item.id}
                id={`${id}-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={i === at}
                className={cx("palette-item", i === at && "is-marked")}
                onMouseMove={() => setMarked(i)}
                onClick={item.onSelect}
              >
                <span className="palette-tile" aria-hidden="true">
                  {item.icon ? <Icon name={item.icon} /> : initials(item.title)}
                </span>
                <span className="palette-text">
                  <span className="palette-title">{item.title}</span>
                  {item.detail ? <span className="palette-detail">{item.detail}</span> : null}
                </span>
                {item.current ? (
                  <span className="palette-current">
                    <Icon name="check" />
                    <span className="sr-only">{t("palette.current")}</span>
                  </span>
                ) : null}
                {n >= 0 ? (
                  <span className="kbd" aria-hidden="true">
                    {isMac ? `⌘${n + 1}` : `Ctrl ${n + 1}`}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
        {error ? (
          <p className="palette-error" role="alert">
            {error}
          </p>
        ) : null}
        <p className="palette-keys" aria-hidden="true">
          <span className="kbd">↑</span>
          <span className="kbd">↓</span> {t("palette.move")} <span className="kbd">Enter</span>{" "}
          {t("palette.pick")} <span className="kbd">Esc</span> {t("common.close")}
        </p>
      </div>
    </dialog>
  );
}
