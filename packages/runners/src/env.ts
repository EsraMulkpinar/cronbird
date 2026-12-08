import path from "node:path";
import { searchDirs } from "./find-executable.js";

/**
 * Variables every child process gets from the app's environment, if set:
 * what a CLI needs to find its home, temp dir, locale, proxy and certificates.
 * Anything else (NODE_OPTIONS, ELECTRON_*, the app's own secrets) is dropped.
 */
const BASE_NAMES = [
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LANGUAGE",
  "TZ",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "XDG_RUNTIME_DIR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "all_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  // Windows
  "SystemRoot",
  "SYSTEMROOT",
  "SystemDrive",
  "windir",
  "ComSpec",
  "PATHEXT",
  "APPDATA",
  "LOCALAPPDATA",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "CommonProgramFiles",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
];
const BASE_PREFIXES = ["LC_"];

export interface ChildEnvOptions {
  /** More variable names to pass through. */
  readonly names?: readonly string[];
  /** Pass through every variable starting with one of these. */
  readonly prefixes?: readonly string[];
  /** Variables to drop even if a prefix matches. */
  readonly drop?: readonly string[];
  /** Set or override these. */
  readonly set?: Readonly<Record<string, string>>;
  /** The executable being run; its directory goes first on PATH. */
  readonly executable?: string;
}

/**
 * Builds the environment of a provider CLI from the app's environment.
 *
 * The CLI keeps working with the user's own sign-in because its config and
 * credential locations (HOME, the CLI's own *_HOME / CONFIG_DIR variables and
 * provider variables the user exported) pass through untouched. Cronbird never
 * reads those values; it only decides which names the child inherits.
 */
export function buildChildEnv(
  base: NodeJS.ProcessEnv,
  opts: ChildEnvOptions = {},
): NodeJS.ProcessEnv {
  const names = new Set([...BASE_NAMES, ...(opts.names ?? [])]);
  const prefixes = [...BASE_PREFIXES, ...(opts.prefixes ?? [])];
  const drop = new Set(opts.drop ?? []);
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || drop.has(key)) continue;
    if (names.has(key) || prefixes.some((p) => key.startsWith(p))) env[key] = value;
  }
  // GUI apps start with a minimal PATH; add the usual install dirs so a CLI
  // that is itself a script (e.g. `#!/usr/bin/env node`) finds its runtime.
  const dirs = searchDirs(base);
  if (opts.executable) dirs.unshift(path.dirname(opts.executable));
  const pathKey = process.platform === "win32" ? "Path" : "PATH";
  env[pathKey] = [...new Set(dirs)].join(path.delimiter);
  for (const [key, value] of Object.entries(opts.set ?? {})) env[key] = value;
  return env;
}
