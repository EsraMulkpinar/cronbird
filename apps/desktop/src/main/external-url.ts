/**
 * Only plain web links leave the app. A link in an inbox item comes from an
 * outside service, so `file:`, `javascript:` and custom app schemes are refused.
 */
export function isSafeExternalUrl(raw: string): boolean {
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
