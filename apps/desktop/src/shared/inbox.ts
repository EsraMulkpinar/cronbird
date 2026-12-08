/**
 * How many inbox rows wait for the user: unseen items plus actions that need a
 * look after their item left the inbox (failed, stale, unknown). The header,
 * the sidebar, the tray and the dock badge all count this way, so the number
 * always matches the rows.
 */
export function waitingCount(
  entries: readonly { readonly seen: boolean }[],
  attention: readonly unknown[],
): number {
  return entries.filter((e) => !e.seen).length + attention.length;
}
