import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import type { Project } from "../shared/api.js";

/** A folder with more repositories than this is probably not what the user meant. */
const MAX_FOUND = 50;

const isRepo = (path: string) => existsSync(join(path, ".git"));

/**
 * The git repositories a chosen folder stands for: the folder itself, or the
 * ones directly inside it (a folder where someone keeps all their projects).
 * Only looks where the user pointed; Cronbird never searches the disk.
 */
export function reposIn(folder: string): string[] {
  let root: string;
  try {
    root = realpathSync(folder);
  } catch {
    return [];
  }
  if (isRepo(root)) return [root];
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => join(root, e.name))
      .filter(isRepo)
      .sort((a, b) => a.localeCompare(b))
      .slice(0, MAX_FOUND);
  } catch {
    return [];
  }
}

/** For the list; null once the folder is gone or is no longer a repository. */
export function toProject(path: string): Project | null {
  if (!isRepo(path)) return null;
  const home = homedir();
  const parent = dirname(path);
  const folder =
    parent === home || parent.startsWith(home + sep) ? `~${parent.slice(home.length)}` : parent;
  return { path, name: basename(path), folder };
}
