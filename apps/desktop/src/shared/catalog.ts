/**
 * Remote MCP servers that connect with one sign-in in the browser.
 *
 * Every "oauth" entry was checked live (see docs/adr/0009-tool-catalog.md):
 * the server answers 401 with standard MCP OAuth discovery, and its
 * authorization server offers Dynamic Client Registration, so Cronbird
 * registers itself on first sign-in with no client secret and nothing to
 * paste. Re-check before adding or changing an entry.
 *
 * GitHub's server has no Dynamic Client Registration; it signs in with the
 * OAuth device flow or the GitHub CLI instead (docs/adr/0010-github-sign-in.md).
 */
export interface CatalogEntry {
  /** Stable id; also the suggested integration id. */
  readonly id: string;
  readonly name: string;
  /** Three to five words. */
  readonly description: { readonly en: string; readonly tr: string };
  /** Streamable HTTP endpoint, from the vendor's own docs. */
  readonly url: string;
  readonly auth: "oauth" | "github";
  /** Web domains the tool's links point to (subdomains included). */
  readonly allowedLinkHosts: readonly string[];
}

export const CATALOG: readonly CatalogEntry[] = [
  {
    id: "github",
    name: "GitHub",
    description: { en: "Code, issues and pull requests", tr: "Kod, issue ve PR'lar" },
    url: "https://api.githubcopilot.com/mcp/",
    auth: "github",
    allowedLinkHosts: ["github.com"],
  },
  {
    id: "linear",
    name: "Linear",
    description: { en: "Issues and projects", tr: "Görevler ve projeler" },
    url: "https://mcp.linear.app/mcp",
    auth: "oauth",
    allowedLinkHosts: ["linear.app"],
  },
  {
    id: "notion",
    name: "Notion",
    description: { en: "Pages and databases", tr: "Sayfalar ve veritabanları" },
    url: "https://mcp.notion.com/mcp",
    auth: "oauth",
    allowedLinkHosts: ["notion.so", "notion.site"],
  },
  {
    id: "sentry",
    name: "Sentry",
    description: { en: "Errors and performance issues", tr: "Hatalar ve performans sorunları" },
    url: "https://mcp.sentry.dev/mcp",
    auth: "oauth",
    allowedLinkHosts: ["sentry.io"],
  },
  {
    id: "atlassian",
    name: "Atlassian",
    description: { en: "Jira issues and Confluence pages", tr: "Jira görevleri ve Confluence" },
    url: "https://mcp.atlassian.com/v2/mcp",
    auth: "oauth",
    allowedLinkHosts: ["atlassian.net"],
  },
  {
    id: "stripe",
    name: "Stripe",
    description: { en: "Payments and customers", tr: "Ödemeler ve müşteriler" },
    url: "https://mcp.stripe.com",
    auth: "oauth",
    allowedLinkHosts: ["dashboard.stripe.com"],
  },
  {
    id: "vercel",
    name: "Vercel",
    description: { en: "Projects and deployments", tr: "Projeler ve dağıtımlar" },
    url: "https://mcp.vercel.com",
    auth: "oauth",
    allowedLinkHosts: ["vercel.com"],
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    description: { en: "Your account and services", tr: "Hesabın ve servislerin" },
    url: "https://mcp.cloudflare.com/mcp",
    auth: "oauth",
    allowedLinkHosts: ["dash.cloudflare.com"],
  },
  {
    id: "intercom",
    name: "Intercom",
    description: { en: "Customer conversations", tr: "Müşteri konuşmaları" },
    url: "https://mcp.intercom.com/mcp",
    auth: "oauth",
    allowedLinkHosts: ["app.intercom.com"],
  },
  {
    id: "square",
    name: "Square",
    description: { en: "Orders, catalog and payments", tr: "Siparişler, katalog, ödemeler" },
    url: "https://mcp.squareup.com/mcp",
    auth: "oauth",
    allowedLinkHosts: ["squareup.com"],
  },
  {
    id: "zapier",
    name: "Zapier",
    description: { en: "Actions across many apps", tr: "Birçok uygulamada işlem" },
    url: "https://mcp.zapier.com/api/v1/connect",
    auth: "oauth",
    allowedLinkHosts: ["zapier.com"],
  },
  {
    id: "webflow",
    name: "Webflow",
    description: { en: "Sites and CMS content", tr: "Siteler ve CMS içeriği" },
    url: "https://mcp.webflow.com/mcp",
    auth: "oauth",
    allowedLinkHosts: ["webflow.com"],
  },
  {
    id: "monday",
    name: "monday.com",
    description: { en: "Boards and work items", tr: "Panolar ve iş öğeleri" },
    url: "https://mcp.monday.com/mcp",
    auth: "oauth",
    allowedLinkHosts: ["monday.com"],
  },
];

/** The catalog entry an integration was made from, matched by its server URL. */
export function catalogEntryFor(url: string): CatalogEntry | undefined {
  return CATALOG.find((e) => e.url === url);
}

/** A one- or two-letter monogram for a tile (no third-party logos). */
export function monogram(name: string): string {
  const words = name
    .replace(/\.[a-z]+$/i, "")
    .split(/[\s.-]+/)
    .filter(Boolean);
  const first = words[0] ?? name;
  return (first[0] ?? "?").toUpperCase();
}
