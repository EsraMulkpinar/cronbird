import {
  type ButtonHTMLAttributes,
  Component,
  type ErrorInfo,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { cx } from "../format.js";
import { useT } from "../locale.js";
import { Icon, type IconName } from "./icons.js";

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
      <Icon name={icon} size={16} />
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
  if (!error) return null;
  return (
    <p className="error-text" role="alert">
      <Icon name="warning" />
      <span>{error}</span>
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
      aria-labelledby={`${id}-label`}
      aria-describedby={hint ? `${id}-hint` : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
    </button>
  );
  if (hideLabel) {
    return (
      <>
        <span id={`${id}-label`} className="sr-only">
          {label}
        </span>
        {sw}
      </>
    );
  }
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
      <Button small variant="danger" busy={busy} onClick={onConfirm}>
        {confirmLabel}
      </Button>
      <Button small variant="ghost" onClick={() => setOpen(false)}>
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
}: {
  readonly summary: ReactNode;
  readonly children: ReactNode;
  readonly defaultOpen?: boolean;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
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
        <Icon name={open ? "chevron" : "next"} size={12} />
        {summary}
      </button>
      {open ? (
        <div id={id} className="disclosure-body">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** Header of a stacked screen. The title takes focus so screen readers announce it. */
export function SubHeader({
  title,
  onBack,
  actions,
  sub,
}: {
  readonly title: string;
  readonly onBack?: () => void;
  readonly actions?: ReactNode;
  readonly sub?: ReactNode;
}) {
  const t = useT();
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="subheader">
      {onBack ? <IconButton icon="back" label={t("common.back")} onClick={onBack} /> : null}
      <div className="subheader-text">
        <h2 ref={ref} tabIndex={-1}>
          {title}
        </h2>
        {sub ? <div className="subheader-sub">{sub}</div> : null}
      </div>
      {actions ? <div className="subheader-actions">{actions}</div> : null}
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
      {children}
    </section>
  );
}

export function EmptyState({
  title,
  body,
  children,
}: {
  readonly title: string;
  readonly body: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <h2>{title}</h2>
      <p>{body}</p>
      {children ? <div className="empty-actions">{children}</div> : null}
    </div>
  );
}

/** Long plain text, clamped with a toggle. Never parsed as HTML. */
export function LongText({
  text,
  className,
}: {
  readonly text: string;
  readonly className?: string;
}) {
  const t = useT();
  const long = text.length > 280 || text.split("\n").length > 5;
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={cx("long-text", className)}>
      <p id={id} className={cx("pre", long && !open && "clamped")}>
        {text}
      </p>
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
