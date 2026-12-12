import { type ReactNode, useId } from "react";
import { cx, fieldLabel } from "../format.js";
import { useT } from "../locale.js";
import { Field, Toggle } from "../ui/ui.js";

/**
 * A drafted change's arguments as readable fields: text as text areas, lists
 * of objects as groups of fields, true/false as a switch. Only the values can
 * be changed, never the shape (keys, list lengths, kinds), so what is sent is
 * exactly the arguments with the edited values in place.
 */

export type Path = readonly (string | number)[];

/** JSON kind of a value, as the main process checks it: an edit keeps the kind. */
export type ArgKind = "string" | "number" | "boolean" | "array" | "object" | "null";
export function kindOf(v: unknown): ArgKind {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "object") return "object";
  return "string";
}

const MAX_DEPTH = 4;
const MAX_ITEMS = 20;
const MAX_LEAVES = 60;

/** Small enough, and plain enough, to show as fields; otherwise it stays JSON. */
export function isStructured(value: unknown): boolean {
  let leaves = 0;
  const walk = (v: unknown, depth: number): boolean => {
    if (depth > MAX_DEPTH) return false;
    if (v === null || ["string", "number", "boolean"].includes(typeof v)) {
      leaves += 1;
      return leaves <= MAX_LEAVES;
    }
    if (Array.isArray(v)) return v.length <= MAX_ITEMS && v.every((x) => walk(x, depth + 1));
    if (typeof v === "object") {
      const entries = Object.values(v as object);
      return entries.length <= MAX_ITEMS && entries.every((x) => walk(x, depth + 1));
    }
    return false;
  };
  return value === undefined || walk(value, 0);
}

/** `root` with the value at `path` replaced; nothing else changes. */
export function setAt(root: unknown, path: Path, leaf: unknown): unknown {
  if (path.length === 0) return leaf;
  const [head, ...rest] = path;
  if (Array.isArray(root)) {
    const copy = [...root];
    copy[head as number] = setAt(root[head as number], rest, leaf);
    return copy;
  }
  const obj = (root ?? {}) as Record<string, unknown>;
  return { ...obj, [head as string]: setAt(obj[head as string], rest, leaf) };
}

/**
 * The edited value, with number fields read back as numbers. A field whose
 * text is not a number gives its path, so the screen can point to it.
 */
export function finalize(
  original: unknown,
  draft: unknown,
  path: Path = [],
): { ok: true; value: unknown } | { ok: false; path: Path; kind: ArgKind } {
  if (typeof original === "number") {
    if (typeof draft === "number") return { ok: true, value: draft };
    const text = String(draft).trim();
    const n = Number(text);
    return text !== "" && Number.isFinite(n)
      ? { ok: true, value: n }
      : { ok: false, path, kind: "number" };
  }
  if (Array.isArray(original) && Array.isArray(draft)) {
    const out: unknown[] = [];
    for (let i = 0; i < original.length; i++) {
      const r = finalize(original[i], draft[i], [...path, i]);
      if (!r.ok) return r;
      out.push(r.value);
    }
    return { ok: true, value: out };
  }
  if (original && typeof original === "object" && draft && typeof draft === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(original)) {
      const r = finalize(v, (draft as Record<string, unknown>)[k], [...path, k]);
      if (!r.ok) return r;
      out[k] = r.value;
    }
    return { ok: true, value: out };
  }
  return { ok: true, value: draft };
}

export const pathKey = (path: Path): string => JSON.stringify(path);

/** Keys whose objects only group other fields; their fields show without a heading. */
const FLAT = new Set(["properties", "fields", "data", "attributes"]);
/** Text that is usually long: shown in a text area even when it is short now. */
const LONG = /body|content|text|message|comment|description|markdown|note|summary/i;

interface ArgProps {
  readonly name: string;
  /** The label: the field's own name made readable, or "Item 2". */
  readonly label?: string;
  readonly original: unknown;
  readonly value: unknown;
  readonly path: Path;
  /** An object that is the only item of its list: its fields, without a heading. */
  readonly flat?: boolean;
  readonly disabled: boolean;
  readonly errors: Readonly<Record<string, string>>;
  readonly onChange: (path: Path, value: unknown) => void;
}

/** One argument, drawn after its shape; the value changes, the shape does not. */
export function ArgFields(props: ArgProps) {
  const t = useT();
  const { name, original, value, path, disabled, errors, onChange } = props;
  const label = props.label ?? fieldLabel(name, t);
  const error = errors[pathKey(path)] ?? null;

  if (Array.isArray(original)) {
    const items = original.map((item, i) => (
      <ArgFields
        key={pathKey([...path, i])}
        name={name}
        label={original.length === 1 ? label : `${label} ${i + 1}`}
        flat={original.length === 1}
        original={item}
        value={(value as unknown[] | undefined)?.[i]}
        path={[...path, i]}
        disabled={disabled}
        errors={errors}
        onChange={onChange}
      />
    ));
    // One object in a list (a page, a review): its fields, without a heading.
    if (original.length === 1) return <>{items}</>;
    return <ArgGroup legend={label}>{items}</ArgGroup>;
  }
  if (original !== null && typeof original === "object") {
    const fields = Object.entries(original).map(([key, item]) => (
      <ArgFields
        key={key}
        name={key}
        original={item}
        value={(value as Record<string, unknown> | undefined)?.[key]}
        path={[...path, key]}
        disabled={disabled}
        errors={errors}
        onChange={onChange}
      />
    ));
    if (props.flat || (typeof path.at(-1) !== "number" && FLAT.has(name.toLowerCase())))
      return <>{fields}</>;
    return <ArgGroup legend={label}>{fields}</ArgGroup>;
  }
  if (typeof original === "boolean") {
    return (
      <div className="arg-editable">
        <Toggle
          label={label}
          checked={value === true}
          disabled={disabled}
          onChange={(next) => onChange(path, next)}
        />
      </div>
    );
  }
  if (original === null) {
    return (
      <div className="arg-editable arg-fixed">
        <span className="field-label">{label}</span>
        <span className="muted">–</span>
      </div>
    );
  }
  const text = value === undefined || value === null ? "" : String(value);
  const number = typeof original === "number";
  const long = !number && (LONG.test(name) || text.includes("\n") || text.length > 80);
  return (
    <Field label={label} className="arg-editable" error={error}>
      {(id, describedBy) =>
        long ? (
          <textarea
            id={id}
            aria-describedby={describedBy}
            aria-invalid={error ? true : undefined}
            className="input"
            rows={Math.min(
              14,
              Math.max(4, text.split("\n").length + 1, Math.ceil(text.length / 70) + 1),
            )}
            value={text}
            disabled={disabled}
            onChange={(e) => onChange(path, e.target.value)}
          />
        ) : (
          <input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={error ? true : undefined}
            className={cx("input", number && "is-number")}
            inputMode={number ? "decimal" : undefined}
            value={text}
            disabled={disabled}
            onChange={(e) => onChange(path, e.target.value)}
          />
        )
      }
    </Field>
  );
}

function ArgGroup({ legend, children }: { readonly legend: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <fieldset className="arg-group" aria-labelledby={id}>
      <legend id={id} className="arg-group-legend">
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}
