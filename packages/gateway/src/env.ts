import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * The only variables a stdio MCP server inherits from Cronbird's environment.
 * Everything else it needs (API tokens) comes from the integration's
 * `secretEnv`, resolved from the OS keychain.
 */
export const INHERITED_ENV_VARS: readonly string[] = [
  "PATH",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "SystemRoot",
  "TEMP",
  "TMP",
  "LANG",
];

export function minimalEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of INHERITED_ENV_VARS) {
    const value = source[name];
    // A value starting with "()" is an exported shell function; never pass those on.
    if (value === undefined || value.startsWith("()")) continue;
    env[name] = value;
  }
  return env;
}

/**
 * The environment for a stdio server. The SDK's transport merges its own default
 * set of inherited variables (USER, SHELL, ...) under the one we give it; those
 * are masked with `undefined`, which Node's spawn leaves out of the child's
 * environment.
 */
export function stdioEnv(
  secrets: Readonly<Record<string, string>>,
  source: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const given = { ...minimalEnv(source), ...secrets };
  // Windows names are case-insensitive: a masked SYSTEMROOT would shadow the
  // SystemRoot we pass on, so names we set are never masked in any case.
  const set = new Set(Object.keys(given).map((n) => n.toLowerCase()));
  const masked: Record<string, string | undefined> = {};
  for (const name of Object.keys(getDefaultEnvironment())) {
    if (!set.has(name.toLowerCase())) masked[name] = undefined;
  }
  return { ...masked, ...given } as Record<string, string>;
}
