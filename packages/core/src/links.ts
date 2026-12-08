/**
 * Links in inbox items come from outside services, through the agent. They are
 * shown only if they are plain web links to a host the user allowed for one of
 * the automation's integrations.
 */
export function isSafeWebUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.username || url.password) return false;
  return url.hostname.length > 0;
}

/** True if `host` is one of `allowed` or a subdomain of one. */
export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allowed.some((a) => {
    const base = a.toLowerCase().trim().replace(/^\*\./, "").replace(/\.$/, "");
    return base.length > 0 && (h === base || h.endsWith(`.${base}`));
  });
}

export function isAllowedLink(raw: string, allowedHosts: readonly string[]): boolean {
  if (!isSafeWebUrl(raw)) return false;
  return hostAllowed(new URL(raw).hostname, allowedHosts);
}

/** Validates a host the user types into the allowlist: a domain name, no scheme or path. */
export function isValidHostPattern(value: string): boolean {
  return /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(
    value.trim(),
  );
}
