import {
  existsSync,
  type FSWatcher,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  watch,
} from "node:fs";
import { join } from "node:path";
import {
  type Automation,
  isSlug,
  type ParseResult,
  parseAutomationFile,
  serializeAutomation,
  slugify,
} from "@cronbird/core";
import { writeFileAtomic } from "./fs-util.js";

export interface AutomationFile {
  readonly id: string;
  readonly path: string;
  readonly automation: Automation | null;
  readonly errors: readonly string[];
}

/**
 * The automations folder: one Markdown file per automation. The folder is the
 * source of truth; the user may edit files outside the app, and changes are
 * picked up by a watcher.
 */
export class AutomationRepo {
  readonly #dir: string;
  #files = new Map<string, AutomationFile>();
  #watcher: FSWatcher | null = null;
  #debounce: NodeJS.Timeout | null = null;
  readonly #listeners = new Set<() => void>();

  constructor(dir: string) {
    this.#dir = dir;
    mkdirSync(dir, { recursive: true });
    this.reload();
  }

  get dir(): string {
    return this.#dir;
  }

  reload(): void {
    const next = new Map<string, AutomationFile>();
    for (const name of readdirSync(this.#dir)) {
      if (!name.endsWith(".md") || name.startsWith(".")) continue;
      const id = name.slice(0, -3);
      const path = join(this.#dir, name);
      let result: ParseResult;
      try {
        const text = readFileSync(path, "utf8");
        result =
          text.length > 100_000
            ? { ok: false, errors: ["file is larger than 100 kB"] }
            : parseAutomationFile(id, text);
      } catch (error) {
        result = { ok: false, errors: [(error as Error).message] };
      }
      next.set(
        id,
        result.ok
          ? { id, path, automation: result.automation, errors: [] }
          : { id, path, automation: null, errors: result.errors },
      );
    }
    this.#files = next;
  }

  list(): AutomationFile[] {
    return [...this.#files.values()].sort((a, b) =>
      (a.automation?.name ?? a.id).localeCompare(b.automation?.name ?? b.id),
    );
  }

  get(id: string): AutomationFile | null {
    return this.#files.get(id) ?? null;
  }

  /**
   * Validates by serializing and parsing again, exactly as a file on disk would
   * be, then writes. Without an id a new file name is derived from the name.
   */
  save(
    automation: Omit<Automation, "id">,
    id?: string,
  ): { ok: true; id: string } | { ok: false; errors: readonly string[] } {
    if (id !== undefined && !isSlug(id)) return { ok: false, errors: ["invalid automation id"] };
    const targetId = id ?? this.#freeId(slugify(automation.name));
    const text = serializeAutomation({ ...automation, id: targetId });
    const parsed = parseAutomationFile(targetId, text);
    if (!parsed.ok) return { ok: false, errors: parsed.errors };
    writeFileAtomic(join(this.#dir, `${targetId}.md`), text);
    this.reload();
    this.#emit();
    return { ok: true, id: targetId };
  }

  /** Writes a file as given (templates), after checking it parses. */
  saveText(
    name: string,
    text: string,
  ): { ok: true; id: string } | { ok: false; errors: readonly string[] } {
    const id = this.#freeId(slugify(name));
    const parsed = parseAutomationFile(id, text);
    if (!parsed.ok) return { ok: false, errors: parsed.errors };
    writeFileAtomic(join(this.#dir, `${id}.md`), text);
    this.reload();
    this.#emit();
    return { ok: true, id };
  }

  remove(id: string): void {
    const file = this.#files.get(id);
    if (!file) return;
    rmSync(file.path, { force: true });
    this.reload();
    this.#emit();
  }

  #freeId(base: string): string {
    let id = base;
    for (let n = 2; this.#files.has(id) || existsSync(join(this.#dir, `${id}.md`)); n++) {
      id = `${base.slice(0, 56)}-${n}`;
    }
    return id;
  }

  /** Calls `listener` (debounced) when files change on disk. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  watch(): void {
    if (this.#watcher) return;
    try {
      this.#watcher = watch(this.#dir, () => {
        if (this.#debounce) clearTimeout(this.#debounce);
        this.#debounce = setTimeout(() => {
          this.reload();
          this.#emit();
        }, 300);
      });
    } catch {
      // Watching is a convenience; the app also reloads on focus.
    }
  }

  close(): void {
    this.#watcher?.close();
    this.#watcher = null;
    if (this.#debounce) clearTimeout(this.#debounce);
  }

  #emit(): void {
    for (const listener of this.#listeners) listener();
  }
}
