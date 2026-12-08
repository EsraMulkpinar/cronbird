/** One line, at most `max` characters. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
}

/** Parses a line that holds one JSON object; null for anything else. */
export function parseJsonObject(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const value: unknown = JSON.parse(trimmed);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The last non-empty line of a process's error output, clipped. */
export function lastLine(text: string): string {
  const lines = text.trim().split(/\r?\n/);
  return clip(lines[lines.length - 1] ?? "", 500);
}
