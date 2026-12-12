/**
 * CLI versions the runners were written and tested against.
 *
 * `min` is the oldest version that has every flag the runner passes. A version
 * below it is `unsupported`; one above `testedMax` still runs, with a warning,
 * because CLI flags and output formats drift between releases.
 */
export const SUPPORTED_VERSIONS: Record<
  "claude-cli" | "codex-cli",
  { readonly min: string; readonly testedMax?: string }
> = {
  // 2.1.259 added `--permission-prompts none`, the newest flag we pass
  // (`--restricted` came in 2.1.248, `--safe-mode` in 2.1.169).
  "claude-cli": { min: "2.1.259", testedMax: "2.1.340" },
  // `codex exec` rejects unknown `--disable <feature>` names, and the feature
  // list in codex-cli.ts was checked against 0.174.0 (`codex features list`).
  // `--ignore-user-config` and `--ignore-rules` exist since 0.122.0.
  "codex-cli": { min: "0.174.0", testedMax: "0.174.0" },
};

export type Semver = readonly [number, number, number];

/** Finds the first `x.y.z` in a `--version` output such as `2.1.339 (Claude Code)`. */
export function parseVersion(text: string): Semver | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(a: Semver, b: Semver): number {
  for (let i = 0; i < 3; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

export function formatVersion(v: Semver): string {
  return v.join(".");
}

export type VersionCheck =
  | { readonly ok: true; readonly warning?: string }
  | { readonly ok: false; readonly hint: string };

/** Compares a detected version with the supported range of a CLI. */
export function checkVersion(
  version: Semver,
  range: { readonly min: string; readonly testedMax?: string },
  displayName: string,
): VersionCheck {
  const min = parseVersion(range.min);
  if (min && compareVersions(version, min) < 0) {
    return {
      ok: false,
      hint: `${displayName} ${formatVersion(version)} is too old; Cronbird needs ${range.min} or newer. Update it and try again.`,
    };
  }
  const max = range.testedMax ? parseVersion(range.testedMax) : null;
  if (max && compareVersions(version, max) > 0) {
    return {
      ok: true,
      warning: `${displayName} ${formatVersion(version)} is newer than the newest version Cronbird was tested with (${range.testedMax}). It should work; report a bug if runs fail.`,
    };
  }
  return { ok: true };
}
