import {
  type ButtonHTMLAttributes,
  Component,
  type ErrorInfo,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { cx, plainErrorKey } from "../format.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { Icon, type IconName } from "./icons.js";
import { Markdown } from "./markdown.js";

type Variant = "primary" | "default" | "danger" | "ghost";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: Variant;
  readonly busy?: boolean;
  readonly icon?: IconName;
  readonly small?: boolean;
}

export function Button({
  variant = "default",
  busy = false,
  icon,
  small = false,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type="button"
      className={cx("btn", `btn-${variant}`, small && "btn-small", className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
    >
      {busy ? <Spinner /> : icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly icon: IconName;
  readonly label: string;
}

export function IconButton({ icon, label, className, ...rest }: IconButtonProps) {
  return (
    <button
      {...rest}
      type="button"
      className={cx("icon-btn", className)}
      aria-label={label}
      title={label}
    >
      <Icon name={icon} />
    </button>
  );
}

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

export function Loading({ label }: { readonly label?: string }) {
  const t = useT();
  return (
    <div className="loading" role="status">
      <Spinner />
      {label ?? t("common.loading")}
    </div>
  );
}

export function ErrorText({ error }: { readonly error: string | null | undefined }) {
  const t = useT();
  if (!error) return null;
  return (
    <p className="error-text" role="alert">
      <Icon name="warning" />
      <span>{t.message(error)}</span>
    </p>
  );
}

/** Shown when a query failed before it had any data. */
export function LoadError({
  error,
  onRetry,
}: {
  readonly error: string;
  readonly onRetry: () => void;
}) {
  const t = useT();
  return (
    <div className="load-error">
      <ErrorText error={error} />
      <Button small icon="refresh" onClick={onRetry}>
        {t("common.retry")}
      </Button>
    </div>
  );
}

export type Tone = "fail" | "wait" | "info" | "busy" | "ok" | "neutral";

export function Chip({
  tone = "neutral",
  children,
}: {
  readonly tone?: Tone;
  readonly children: ReactNode;
}) {
  return <span className={cx("chip", `tone-${tone}`)}>{children}</span>;
}

export function ToneDot({ tone, label }: { readonly tone: Tone; readonly label: string }) {
  return <span className={cx("dot", `tone-${tone}`)} role="img" aria-label={label} title={label} />;
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
  hideLabel = false,
}: {
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly label: string;
  readonly hint?: ReactNode;
  readonly disabled?: boolean;
  readonly hideLabel?: boolean;
}) {
  const id = useId();
  const sw = (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={checked}
      aria-label={hideLabel ? label : undefined}
      aria-labelledby={hideLabel ? undefined : `${id}-label`}
      aria-describedby={hint ? `${id}-hint` : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
    </button>
  );
  // Only the switch's accessible name, so no stray text shows or gets copied.
  if (hideLabel) return sw;
  return (
    <div className="toggle-row">
      <div className="toggle-text">
        <span id={`${id}-label`} className="toggle-label">
          {label}
        </span>
        {hint ? (
          <span id={`${id}-hint`} className="hint">
            {hint}
          </span>
        ) : null}
      </div>
      {sw}
    </div>
  );
}

/** A destructive button that asks again inline instead of a modal dialog. */
export function InlineConfirm({
  label,
  prompt,
  confirmLabel,
  onConfirm,
  busy = false,
  small = true,
}: {
  readonly label: string;
  readonly prompt: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly busy?: boolean;
  readonly small?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const confirmRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) confirmRef.current?.querySelector<HTMLButtonElement>(".btn-danger")?.focus();
  }, [open]);
  // Escape closes the question instead of leaving the screen.
  const cancelOnEscape = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    setOpen(false);
  };
  if (!open) {
    return (
      <Button small={small} variant="ghost" icon="trash" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  }
  return (
    <div className="confirm" ref={confirmRef}>
      <span>{prompt}</span>
      <Button small variant="danger" busy={busy} onClick={onConfirm} onKeyDown={cancelOnEscape}>
        {confirmLabel}
      </Button>
      <Button small variant="ghost" onClick={() => setOpen(false)} onKeyDown={cancelOnEscape}>
        {t("common.cancel")}
      </Button>
    </div>
  );
}

export function Disclosure({
  summary,
  children,
  defaultOpen = false,
  className,
  open: controlledOpen,
  onOpenChange,
}: {
  /** A function gets whether it is open, e.g. for "Show more" / "Show less". */
  readonly summary: ReactNode | ((open: boolean) => ReactNode);
  readonly children: ReactNode;
  readonly defaultOpen?: boolean;
  readonly className?: string;
  /** Set with `onOpenChange` when the parent must open it, e.g. to show an error inside. */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  const id = useId();
  return (
    <div className={cx("disclosure", className)}>
      <button
        type="button"
        className="disclosure-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Icon name={open ? "chevron" : "next"} size={14} />
        {typeof summary === "function" ? summary(open) : summary}
      </button>
      {open ? (
        <div id={id} className="disclosure-body">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/**
 * One screen in the main pane: a slim header bar (back control, title, actions),
 * a scrolling body and an optional footer for the screen's main buttons.
 * A stacked screen's title takes focus so screen readers announce it.
 */
export function Page({
  title,
  sub,
  onBack,
  actions,
  footer,
  wide = false,
  children,
}: {
  readonly title: string;
  readonly sub?: ReactNode;
  readonly onBack?: () => void;
  readonly actions?: ReactNode;
  readonly footer?: ReactNode;
  /** Full-width lists instead of a readable column. */
  readonly wide?: boolean;
  readonly children?: ReactNode;
}) {
  const t = useT();
  const ref = useRef<HTMLHeadingElement>(null);
  const stacked = onBack !== undefined;
  // After navigation the title takes focus: always on a stacked screen, and on
  // a tab's screen when focus was lost (Back removed the focused control).
  // A tab chosen in the sidebar keeps focus, so arrow keys still move along.
  useEffect(() => {
    const active = document.activeElement;
    if (stacked || !active || active === document.body) ref.current?.focus();
  }, [stacked]);
  // Escape goes back, unless something inside the screen used it first.
  const backRef = useRef(onBack);
  backRef.current = onBack;
  useEffect(() => {
    if (!stacked) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
      if (isTextEntry(e.target)) return;
      e.preventDefault();
      backRef.current?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [stacked]);
  return (
    <div className="page">
      <header className="page-head">
        {onBack ? (
          <IconButton
            icon="back"
            label={t("common.back")}
            className="page-back no-drag"
            onClick={onBack}
          />
        ) : null}
        <div className="page-title">
          <h2 ref={ref} tabIndex={-1}>
            {title}
          </h2>
          {sub ? <span className="page-sub">{sub}</span> : null}
        </div>
        {actions ? <div className="page-actions no-drag">{actions}</div> : null}
      </header>
      <div className="page-scroll">
        <div className={cx("page-body", wide ? "is-wide" : "is-column")}>{children}</div>
      </div>
      {footer ? <footer className="page-foot">{footer}</footer> : null}
    </div>
  );
}

/** Escape in a text field belongs to the field (e.g. clearing a search), not to Back. */
function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (!(target instanceof HTMLInputElement)) return false;
  return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(
    target.type,
  );
}

export interface MenuItem {
  readonly label: string;
  readonly icon?: IconName;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
}

/** A "more" button with a small popup menu of secondary actions. */
export function Menu({
  label,
  items,
}: {
  readonly label: string;
  readonly items: readonly MenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const list = [
      ...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? []),
    ];
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowDown" ? index + 1 : index - 1;
    list[(next + list.length) % list.length]?.focus();
  };
  return (
    <div className="menu" ref={ref}>
      <button
        ref={trigger}
        type="button"
        className="icon-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={label}
        title={label}
        onClick={() => setOpen(!open)}
      >
        <Icon name="more" />
      </button>
      {open ? (
        <div id={id} role="menu" aria-label={label} className="menu-list" onKeyDown={onKeyDown}>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.icon ? <Icon name={item.icon} /> : null}
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string | null;
  readonly children: (id: string, describedBy: string | undefined) => ReactNode;
  readonly className?: string;
}) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={cx("field", className)}>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {children(id, describedBy || undefined)}
      {hint ? (
        <span id={`${id}-hint`} className="hint">
          {hint}
        </span>
      ) : null}
      {error ? (
        <span id={`${id}-error`} className="field-error">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function Section({
  title,
  children,
  actions,
  description,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly actions?: ReactNode;
  readonly description?: ReactNode;
}) {
  const id = useId();
  return (
    <section className="section" aria-labelledby={id}>
      <div className="section-head">
        <h3 id={id}>{title}</h3>
        {actions ? <div className="section-actions">{actions}</div> : null}
      </div>
      {description ? <p className="section-desc">{description}</p> : null}
      <div className="section-box">{children}</div>
    </section>
  );
}

/** An icon, a title, one short line and at most one button. */
export function EmptyState({
  icon,
  title,
  body,
  children,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly body: string;
  /** The one next step, if there is one. */
  readonly children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon" aria-hidden="true">
        <Icon name={icon} size={22} />
      </span>
      <h2>{title}</h2>
      <p>{body}</p>
      {children ? <div className="empty-actions">{children}</div> : null}
    </div>
  );
}

/** How long "Undo" stays, unless the pointer or focus is on it. */
const UNDO_MS = 5_000;

/** Says what just happened and takes it back on request. */
export function UndoMessage({
  text,
  onUndo,
  onGone,
}: {
  readonly text: string;
  readonly onUndo: () => Promise<void>;
  readonly onGone: () => void;
}) {
  const t = useT();
  const [held, setHeld] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (held || error) return;
    const id = setTimeout(onGone, UNDO_MS);
    return () => clearTimeout(id);
  }, [held, error, onGone]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only holds the message while it is in use
    <div
      className="undo-message"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span role="status">{error ?? text}</span>
      <button
        type="button"
        onClick={() =>
          void onUndo().then(onGone, (e: unknown) =>
            setError(e instanceof Error ? e.message : String(e)),
          )
        }
      >
        {t("common.undo")}
      </button>
    </div>
  );
}

/** Long plain text, clamped with a toggle. Never parsed as HTML. */
/** The first `limit` entries of a long list; `showAll` reveals the rest. */
export function useShowMore<T>(list: readonly T[], limit: number) {
  const [all, setAll] = useState(false);
  const hidden = all ? 0 : Math.max(0, list.length - limit);
  return {
    visible: hidden > 0 ? list.slice(0, limit) : list,
    hidden,
    showAll: () => setAll(true),
  };
}

/** "Show 12 more", under a list cut by useShowMore. */
export function ShowMore({
  hidden,
  onClick,
}: {
  readonly hidden: number;
  readonly onClick: () => void;
}) {
  const t = useT();
  if (hidden <= 0) return null;
  return (
    <button type="button" className="link-btn show-more" onClick={onClick}>
      {t.plural("common.showMoreCount", hidden)}
    </button>
  );
}

export function LongText({
  text,
  className,
  markdown = false,
}: {
  readonly text: string;
  readonly className?: string;
  /** Render the text's Markdown (an automation's item body). */
  readonly markdown?: boolean;
}) {
  const t = useT();
  const long = text.length > 280 || text.split("\n").length > 5;
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={cx("long-text", className)}>
      {markdown ? (
        <div id={id} className={cx(long && !open && "clamped-md")}>
          <Markdown text={text} />
        </div>
      ) : (
        <p id={id} className={cx("pre", long && !open && "clamped")}>
          {text}
        </p>
      )}
      {long ? (
        <button
          type="button"
          className="link-btn"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {open ? t("common.showLess") : t("common.showMore")}
        </button>
      ) : null}
    </div>
  );
}

interface BoundaryProps {
  readonly fallback: (error: Error, reset: () => void) => ReactNode;
  readonly children: ReactNode;
}

export class ErrorBoundary extends Component<BoundaryProps, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (error) return this.props.fallback(error, () => this.setState({ error: null }));
    return this.props.children;
  }
}

/**
 * Asks before leaving a screen with unsaved changes (Back, Escape, a tab).
 * Returns the pending leave, if any, and `done()` to call once the work is
 * saved or used, so leaving no longer asks.
 */
export function useLeaveGuard(dirty: boolean): {
  readonly leaving: (() => void) | null;
  readonly stay: () => void;
  readonly leave: () => void;
  readonly done: () => void;
} {
  const nav = useNav();
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const doneRef = useRef(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  useEffect(
    () =>
      nav.guard((go) => {
        if (doneRef.current || !dirtyRef.current) return true;
        setLeaving(() => go);
        return false;
      }),
    [nav],
  );
  return {
    leaving,
    stay: () => setLeaving(null),
    leave: () => {
      doneRef.current = true;
      const go = leaving;
      setLeaving(null);
      go?.();
    },
    done: () => {
      doneRef.current = true;
    },
  };
}

/** The footer that replaces a screen's buttons while it asks about leaving. */
export function LeaveConfirm({
  onStay,
  onLeave,
}: {
  readonly onStay: () => void;
  readonly onLeave: () => void;
}) {
  const t = useT();
  const id = useId();
  const stayRef = useRef<HTMLButtonElement>(null);
  useEffect(() => stayRef.current?.focus(), []);
  return (
    <div
      className="leave-confirm"
      role="alertdialog"
      aria-labelledby={id}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onStay();
      }}
    >
      <span id={id}>{t("editor.unsaved")}</span>
      <span className="foot-spacer" />
      <button ref={stayRef} type="button" className="btn btn-default" onClick={onStay}>
        {t("editor.keepEditing")}
      </button>
      <Button variant="danger" onClick={onLeave}>
        {t("editor.leave")}
      </Button>
    </div>
  );
}

/**
 * A run or AI error. A known kind (not installed, not signed in, usage limit,
 * no network, too slow) reads as one plain sentence, with the provider's own
 * text under Details; anything else is shown as it is.
 */
export function PlainError({ error }: { readonly error: string }) {
  const t = useT();
  const key = plainErrorKey(error);
  if (!key) return <LongText text={t.message(error)} />;
  return (
    <div className="plain-error">
      <p>{t(key)}</p>
      <Disclosure summary={t("common.details")}>
        <LongText text={t.message(error)} className="hint" />
      </Disclosure>
    </div>
  );
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Every quarter hour of the day, "00:00" … "23:45". */
const QUARTERS: readonly string[] = Array.from(
  { length: 96 },
  (_, i) => `${pad2(Math.floor(i / 4))}:${pad2((i % 4) * 15)}`,
);

/**
 * A time of day as a 24-hour "HH:MM" list. The native time input follows the
 * system's 12/24-hour setting rather than the app's language, so it could show
 * AM/PM in a Turkish window. A time off the quarter hours (from a file) stays
 * selectable.
 */
export function TimeSelect({
  id,
  value,
  onChange,
  describedBy,
}: {
  readonly id: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly describedBy?: string | undefined;
}) {
  const times =
    QUARTERS.includes(value) || !/^\d\d:\d\d$/.test(value) ? QUARTERS : [...QUARTERS, value].sort();
  return (
    <select
      id={id}
      aria-describedby={describedBy}
      className="input"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {times.map((time) => (
        <option key={time} value={time}>
          {time}
        </option>
      ))}
    </select>
  );
}
