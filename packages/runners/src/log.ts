/** How much of the combined output a result keeps. */
export const LOG_TAIL_BYTES = 4096;

const REDACTED = "[redacted]";

/** Replaces every occurrence of each secret. Secrets shorter than 8 characters are ignored. */
export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length < 8) continue;
    out = out.split(secret).join(REDACTED);
  }
  return out;
}

/**
 * Keeps the last few kilobytes of a run's output with secrets removed.
 *
 * It holds more raw text than it returns, so a secret that arrived split
 * across two chunks is still whole when it is redacted.
 */
export class LogTail {
  private raw = "";
  private readonly keep: number;

  constructor(
    private readonly secrets: readonly string[],
    private readonly maxBytes = LOG_TAIL_BYTES,
  ) {
    const longest = secrets.reduce((n, s) => Math.max(n, s.length), 0);
    this.keep = maxBytes * 2 + longest;
  }

  append(text: string): void {
    this.raw += text;
    if (this.raw.length > this.keep * 2) this.raw = this.raw.slice(-this.keep);
  }

  line(text: string): void {
    this.append(text.endsWith("\n") ? text : `${text}\n`);
  }

  toString(): string {
    const clean = redact(this.raw, this.secrets);
    return tailBytes(clean, this.maxBytes);
  }
}

/** The end of `text` that fits in `max` UTF-8 bytes, cut at a character boundary. */
export function tailBytes(text: string, max: number): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= max) return text;
  let start = buf.length - max;
  // Skip UTF-8 continuation bytes so the cut does not split a character.
  while (start < buf.length && ((buf[start] ?? 0) & 0xc0) === 0x80) start++;
  return buf.subarray(start).toString("utf8");
}
