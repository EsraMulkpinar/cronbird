/**
 * Apps the user already connected in Claude Code itself (ADR 18): a section
 * on the catalog screen with one switch per app, and the one-click offer on a
 * catalog app that is connected there. Cronbird uses them through Claude Code,
 * with Claude Code's sign-in; it never sees those credentials.
 */
import type { ClaudeCodeServer } from "@cronbird/core/types";
import { useState } from "react";
import type { ClaudeCodeAppsView } from "../../../shared/api.js";
import type { CatalogEntry } from "../../../shared/catalog.js";
import { api, useMutation, useQuery } from "../data.js";
import { useT } from "../locale.js";
import { Button, ErrorText, Spinner, Toggle } from "../ui/ui.js";

/** Same endpoint, trailing slash aside. */
const sameUrl = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

/** `claude mcp list` checks every server (a few seconds); one answer serves the screen. */
let cached: { at: number; value: Promise<ClaudeCodeAppsView> } | null = null;
const CACHE_MS = 30_000;

function loadApps(fresh = false): Promise<ClaudeCodeAppsView> {
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  const value = api().integrations.claudeCodeApps();
  cached = { at: Date.now(), value };
  value.catch(() => {
    cached = null;
  });
  return value;
}

function useClaudeCodeApps() {
  return useQuery(["integrations", "settings"], () => loadApps());
}

/** The name to show: "Gmail" for "claude.ai Gmail". */
const displayName = (server: ClaudeCodeServer) => server.name.replace(/^claude\.ai\s+/i, "");

/** "Connected in Claude Code": one switch per app that Cronbird can use. */
export function ClaudeCodeSection({ onOpen }: { readonly onOpen?: (id: string) => void }) {
  const t = useT();
  const q = useClaudeCodeApps();
  const change = useMutation();
  const [busy, setBusy] = useState<string | null>(null);
  const view = q.data;

  const toggle = async (server: ClaudeCodeServer, integrationId: string | null, on: boolean) => {
    setBusy(server.name);
    await change.run(async () => {
      if (on) await api().integrations.addClaudeCodeApp(server.name);
      else if (integrationId) await api().integrations.remove(integrationId);
      return true;
    });
    cached = null;
    setBusy(null);
    q.reload();
  };

  let body: React.ReactNode;
  if (!view) {
    body = q.error ? (
      <p className="hint">{t("claudeCode.unavailable")}</p>
    ) : (
      <p className="hint cc-checking" role="status">
        <Spinner />
        {t("claudeCode.checking")}
      </p>
    );
  } else if (view.state === "other-provider") {
    body = <p className="hint">{t("claudeCode.needsClaude")}</p>;
  } else if (view.state === "unavailable") {
    body = (
      <p className="hint">
        {t("claudeCode.unavailable")}
        {view.error ? ` ${t.message(view.error)}` : ""}
      </p>
    );
  } else {
    const usable = view.servers.filter((s) => s.server.usable);
    const skipped = view.servers.length - usable.length;
    body = (
      <>
        {usable.length === 0 ? <p className="hint">{t("claudeCode.none")}</p> : null}
        <ul className="cc-list">
          {usable.map(({ server, integrationId }) => {
            const note =
              server.status === "needs-auth"
                ? t("claudeCode.status.needsAuth")
                : server.status === "failed"
                  ? t("claudeCode.status.failed")
                  : server.kind === "claudeai"
                    ? t("claudeCode.kind.claudeai")
                    : t("claudeCode.kind.remote");
            return (
              <li key={server.name} className="cc-row">
                <Toggle
                  checked={integrationId !== null}
                  disabled={busy !== null}
                  label={displayName(server)}
                  hint={busy === server.name ? t("claudeCode.working") : note}
                  onChange={(on) => void toggle(server, integrationId, on)}
                />
                {integrationId && onOpen ? (
                  <Button small variant="ghost" onClick={() => onOpen(integrationId)}>
                    {t("claudeCode.open")}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {skipped > 0 ? <p className="hint">{t.plural("claudeCode.skipped", skipped)}</p> : null}
      </>
    );
  }

  return (
    <section className="cc-section" aria-labelledby="cc-title">
      <h3 id="cc-title" className="cc-title">
        {t("claudeCode.title")}
      </h3>
      <p className="hint">{t("claudeCode.lead")}</p>
      {body}
      <ErrorText error={change.error} />
    </section>
  );
}

/**
 * On a catalog app's page: when that app is connected in Claude Code, the
 * one-click path comes first; the app's own setup stays below as the
 * alternative. Renders nothing otherwise.
 */
export function ClaudeCodeOffer({
  entry,
  onConnected,
}: {
  readonly entry: CatalogEntry;
  readonly onConnected: (id: string) => void;
}) {
  const t = useT();
  const q = useClaudeCodeApps();
  const adding = useMutation();
  const view = q.data;
  if (view?.state !== "ready") return null;
  const match = view.servers.find(
    (s) => s.server.usable && s.server.status === "connected" && sameUrl(s.server.url, entry.url),
  );
  if (!match) return null;
  return (
    <div className="cc-offer">
      <span className="cc-offer-title">{t("claudeCode.offer.title", { name: entry.name })}</span>
      <span className="hint">{t("claudeCode.offer.body")}</span>
      <div>
        <Button
          variant="primary"
          busy={adding.busy}
          onClick={async () => {
            if (match.integrationId) {
              onConnected(match.integrationId);
              return;
            }
            const result = await adding.run(() =>
              api().integrations.addClaudeCodeApp(match.server.name),
            );
            cached = null;
            if (result) onConnected(result.integration.id);
          }}
        >
          {match.integrationId ? t("claudeCode.open") : t("claudeCode.offer.use")}
        </Button>
      </div>
      <ErrorText error={adding.error} />
      <span className="hint cc-offer-or">{t("claudeCode.offer.or")}</span>
    </div>
  );
}
