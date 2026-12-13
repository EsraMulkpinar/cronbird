import { Fragment, type ReactNode } from "react";

/**
 * The little Markdown that automations write into the inbox: paragraphs,
 * headings, lists, quotes, code, bold, italics and links. Built as React
 * elements, never as HTML, so nothing in the text can run or load anything.
 * Links show their text (the address on hover); they are not followed from here.
 */
export function Markdown({
  text,
  className,
}: {
  readonly text: string;
  readonly className?: string;
}) {
  return <div className={className ? `md ${className}` : "md"}>{blocks(text)}</div>;
}

/** One line of Markdown as plain text: "**Urgent:** see `x`" → "Urgent: see x". */
export function plainMarkdown(line: string): string {
  return line
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+(?=\S))/, "")
    .replace(/\[([^\]\n]+)\]\((?:[^)\s]+)\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w])_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)/g, "$1$2")
    .replace(/`([^`\n]+)`/g, "$1");
}

type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "h"; text: string }
  | { kind: "ul" | "ol"; items: string[] }
  | { kind: "quote"; lines: string[] }
  | { kind: "code"; lines: string[] };

function parse(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  const last = () => out.at(-1);
  while (i < lines.length) {
    const line = lines[i] ?? "";
    i++;
    if (/^\s*```/.test(line)) {
      const code: string[] = [];
      while (i < lines.length && !/^\s*```/.test(lines[i] ?? "")) code.push(lines[i++] ?? "");
      i++;
      out.push({ kind: "code", lines: code });
      continue;
    }
    if (line.trim() === "" || /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push({ kind: "p", lines: [] });
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      out.push({ kind: "h", text: heading[1] ?? "" });
      continue;
    }
    const bullet = /^\s*[-*+•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d{1,3}[.)]\s+(.*)$/.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      const kind = bullet ? "ul" : "ol";
      const prev = last();
      if (prev && prev.kind === kind) prev.items.push(item[1] ?? "");
      else out.push({ kind, items: [item[1] ?? ""] });
      continue;
    }
    const quote = /^\s{0,3}>\s?(.*)$/.exec(line);
    if (quote) {
      const prev = last();
      if (prev?.kind === "quote") prev.lines.push(quote[1] ?? "");
      else out.push({ kind: "quote", lines: [quote[1] ?? ""] });
      continue;
    }
    const prev = last();
    // A line right under a list item continues it.
    if (prev && (prev.kind === "ul" || prev.kind === "ol") && /^\s+\S/.test(line)) {
      prev.items[prev.items.length - 1] += ` ${line.trim()}`;
    } else if (prev?.kind === "p" && prev.lines.length > 0) prev.lines.push(line);
    else out.push({ kind: "p", lines: [line] });
  }
  return out.filter((b) => b.kind !== "p" || b.lines.length > 0);
}

function blocks(text: string): ReactNode[] {
  return parse(text).map((b, i) => {
    const key = `${b.kind}-${i}`;
    switch (b.kind) {
      case "h":
        return (
          <p key={key} className="md-h">
            <strong>{inline(b.text)}</strong>
          </p>
        );
      case "ul":
      case "ol": {
        const List = b.kind;
        return (
          <List key={key}>
            {b.items.map((item, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the order is the identity.
              <li key={j}>{inline(item)}</li>
            ))}
          </List>
        );
      }
      case "quote":
        return <blockquote key={key}>{lines(b.lines)}</blockquote>;
      case "code":
        return (
          <pre key={key} className="code-box">
            {b.lines.join("\n")}
          </pre>
        );
      default:
        return <p key={key}>{lines(b.lines)}</p>;
    }
  });
}

function lines(list: readonly string[]): ReactNode[] {
  return list.map((l, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the order is the identity.
    <Fragment key={i}>
      {i > 0 ? <br /> : null}
      {inline(l)}
    </Fragment>
  ));
}

const INLINE =
  /`([^`\n]+)`|(\*\*|__)(?=\S)(.+?)(?<=\S)\2|(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])|(?<!\w)_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

function inline(text: string): ReactNode {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    if (start > at) out.push(text.slice(at, start));
    const key = `i-${start}`;
    if (m[1] !== undefined) out.push(<code key={key}>{m[1]}</code>);
    else if (m[3] !== undefined) out.push(<strong key={key}>{inline(m[3])}</strong>);
    else if (m[4] !== undefined) out.push(<em key={key}>{inline(m[4])}</em>);
    else if (m[5] !== undefined) out.push(<em key={key}>{inline(m[5])}</em>);
    else if (m[6] !== undefined)
      out.push(
        <span key={key} className="md-link" title={m[7]}>
          {inline(m[6])}
        </span>,
      );
    at = start + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out.length === 1 ? out[0] : out;
}
