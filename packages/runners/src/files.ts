import { chmod, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Writes a file only the current user can read (mode 0600). Fails if it
 * exists, so a file planted in the work dir beforehand is never reused.
 * Windows ignores the mode; files under the user's profile are private there.
 */
export async function writePrivateFile(
  dir: string,
  name: string,
  content: string,
): Promise<string> {
  const file = path.join(dir, name);
  await writeFile(file, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
  // The mode given to writeFile is filtered by the umask; make it exact.
  if (process.platform !== "win32") await chmod(file, 0o600);
  return file;
}
