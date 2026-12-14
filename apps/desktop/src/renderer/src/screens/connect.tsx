/**
 * Connecting a tool in one step: pick it from the catalog, sign in in the
 * browser, done. Also "Sign in again" for an integration whose sign-in expired.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { DeviceCodeView, IntegrationInput, IntegrationView } from "../../../shared/api.js";
import { CATALOG, type CatalogEntry, catalogEntryFor, monogram } from "../../../shared/catalog.js";
import { api, useQuery } from "../data.js";
import { errorMessage, slugFromName } from "../format.js";
import type { MessageKey } from "../i18n.js";
import { useT } from "../locale.js";
import { useNav } from "../nav.js";
import { BRAND_ICONS } from "../ui/brand-icons.js";
import { Icon } from "../ui/icons.js";
import { Button, Disclosure, Field, Spinner } from "../ui/ui.js";
import { ClaudeCodeOffer, ClaudeCodeSection } from "./claude-code-apps.js";

// Pick ------------------------------------------------------------------------

/** The id of the integration already made from each catalog entry, if any. */
function addedIds(views: readonly IntegrationView[] | undefined): ReadonlyMap<string, string> {
  const added = new Map<string, string>();
  for (const view of views ?? []) {
    const t = view.integration.transport;
    const entry = t.type === "http" ? catalogEntryFor(t.url) : undefined;
    if (entry && !added.has(entry.id)) added.set(entry.id, view.integration.id);
  }
  return added;
}

/**
 * The catalog as small tiles with a search box; "Something else" is last. An
 * app already added shows as such and opens the one there is (`onOpen`)
 * instead of adding it twice; "Something else" still adds any by hand.
 */
export function ConnectPicker({
  onPick,
  onManual,
  onOpen,
}: {
  readonly onPick: (entry: CatalogEntry) => void;
  readonly onManual: () => void;
  readonly onOpen?: (id: string) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const existing = useQuery(["integrations"], () => api().integrations.list());
  const added = onOpen ? addedIds(existing.data) : new Map<string, string>();
  const q = query.trim().toLowerCase();
  const shown = q
    ? CATALOG.filter((e) =>
        [e.name, e.description.en, e.description.tr].some((s) => s.toLowerCase().includes(q)),
      )
    : CATALOG;
  return (
    <div className="catalog">
      <input
        type="search"
        className="input catalog-search"
        aria-label={t("connect.search")}
        placeholder={t("connect.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="catalog-grid">
        {shown.map((entry) => {
          const id = added.get(entry.id);
          return (
            <li key={entry.id}>
              <button
                type="button"
                className={id ? "catalog-tile is-added" : "catalog-tile"}
                data-catalog={entry.id}
                onClick={() => (id && onOpen ? onOpen(id) : onPick(entry))}
              >
                <Monogram name={entry.name} id={entry.id} />
                <span className="catalog-text">
                  <span className="catalog-name">{entry.name}</span>
                  {id ? (
                    <span className="catalog-added">
                      <Icon name="check" size={12} />
                      {t("connect.added")}
                    </span>
                  ) : (
                    <span className="catalog-desc" title={entry.description[t.locale]}>
                      {entry.description[t.locale]}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            className="catalog-tile is-other"
            data-catalog="other"
            onClick={onManual}
          >
            <span className="monogram is-other" aria-hidden="true">
              <Icon name="plus" size={14} />
            </span>
            <span className="catalog-text">
              <span className="catalog-name">{t("connect.other")}</span>
              <span className="catalog-desc">{t("connect.otherBody")}</span>
            </span>
          </button>
        </li>
      </ul>
      {shown.length === 0 ? <p className="muted">{t("connect.noMatch")}</p> : null}
      <ClaudeCodeSection {...(onOpen ? { onOpen } : {})} />
    </div>
  );
}

/**
 * An app's tile: its brand mark (Simple Icons, in the text color) for a
 * catalog app that has one, otherwise a neutral letter.
 */
export function Monogram({
  name,
  id,
  large = false,
  small = false,
}: {
  readonly name: string;
  /** Catalog id, for the brand mark. */
  readonly id?: string | undefined;
  readonly large?: boolean;
  readonly small?: boolean;
}) {
  const path = id ? BRAND_ICONS[id] : undefined;
  const size = large ? "is-large" : small ? "is-small" : "";
  return (
    <span className={`monogram ${size}`.trim()} aria-hidden="true">
      {path ? (
        <svg
          className="brand-mark"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
          focusable="false"
        >
          <path d={path} />
        </svg>
      ) : (
        monogram(name)
      )}
    </span>
  );
}

// Sign-in state -----------------------------------------------------------------

type Failure = "cancelled" | "timeout" | "denied" | "other";

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "waiting"; readonly id: string }
  | { readonly kind: "device"; readonly id: string; readonly code: DeviceCodeView }
  | { readonly kind: "failed"; readonly reason: Failure; readonly detail?: string };

/** Sorts a sign-in error into what the user can do about it. */
export function signInFailure(error: unknown): { reason: Failure; detail?: string } {
  const message = errorMessage(error);
  if (message.includes("authorization cancelled")) return { reason: "cancelled" };
  if (message.includes("authorization timed out")) return { reason: "timeout" };
  if (message.includes("access_denied")) return { reason: "denied" };
  return { reason: "other", detail: message };
}

/**
 * Runs a sign-in and keeps its phase. Leaving the screen while waiting cancels
 * it, so no sign-in is left listening in the background.
 */
function useSignIn(onDone: (view: IntegrationView) => void) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const live = useRef<string | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  useEffect(
    () => () => {
      if (live.current) void api().integrations.cancelSignIn(live.current);
    },
    [],
  );
  const finish = (view: IntegrationView) => {
    live.current = null;
    if (view.connection.state === "error") {
      setPhase({ kind: "failed", reason: "other", detail: view.connection.error });
      return;
    }
    if (view.connection.state === "needs-auth") {
      setPhase({ kind: "failed", reason: "denied" });
      return;
    }
    setPhase({ kind: "idle" });
    doneRef.current(view);
  };
  const fail = (error: unknown) => {
    live.current = null;
    setPhase({ kind: "failed", ...signInFailure(error) });
  };
  return {
    phase,
    busy: phase.kind === "waiting" || phase.kind === "device",
    fail,
    /** Browser sign-in (MCP OAuth), or a fresh GitHub CLI token. */
    async browser(id: string) {
      live.current = id;
      setPhase({ kind: "waiting", id });
      try {
        finish(await api().integrations.authorize(id));
      } catch (error) {
        fail(error);
      }
    },
    /** GitHub device flow: show the code, wait for approval. */
    async device(id: string) {
      live.current = id;
      setPhase({ kind: "waiting", id });
      try {
        const code = await api().integrations.githubDeviceStart(id);
        setPhase({ kind: "device", id, code });
        finish(await api().integrations.githubDeviceFinish(id));
      } catch (error) {
        fail(error);
      }
    },
    cancel() {
      if (live.current) void api().integrations.cancelSignIn(live.current);
    },
  };
}

type SignIn = ReturnType<typeof useSignIn>;

/** The calm waiting line, the device code, or what went wrong. */
function SignInStatus({
  signIn,
  waitingLabel,
  waitingHint = true,
}: {
  readonly signIn: SignIn;
  readonly waitingLabel: string;
  readonly waitingHint?: boolean;
}) {
  const t = useT();
  const { phase } = signIn;
  if (phase.kind === "device") return <DeviceCode code={phase.code} onCancel={signIn.cancel} />;
  if (phase.kind === "waiting") {
    return (
      <div className="signin-wait" role="status">
        <Spinner />
        <span className="signin-wait-text">
          <span>{waitingLabel}</span>
          {waitingHint ? <span className="hint">{t("connect.waitingHint")}</span> : null}
        </span>
        <Button small variant="ghost" onClick={signIn.cancel}>
          {t("common.cancel")}
        </Button>
      </div>
    );
  }
  if (phase.kind === "failed") {
    return (
      <p className={phase.reason === "cancelled" ? "hint" : "signin-error"} role="alert">
        {t(`connect.failed.${phase.reason}`)}
        {phase.detail ? <span className="signin-detail">{t.message(phase.detail)}</span> : null}
      </p>
    );
  }
  return null;
}

function DeviceCode({
  code,
  onCancel,
}: {
  readonly code: DeviceCodeView;
  readonly onCancel: () => void;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code.userCode);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="device" role="status">
      <p className="hint">{t("github.codeLead")}</p>
      <div className="device-code-row">
        <output className="device-code mono" aria-label={t("github.code")}>
          {code.userCode}
        </output>
        <Button small {...(copied ? { icon: "check" as const } : {})} onClick={copy}>
          {copied ? t("github.copied") : t("github.copy")}
        </Button>
      </div>
      <div className="device-actions">
        <Button
          variant="primary"
          icon="external"
          onClick={async () => {
            await copy();
            await api().app.openExternal(code.verificationUri);
          }}
        >
          {t("github.open")}
        </Button>
        <span className="signin-wait-inline">
          <Spinner />
          <span className="hint">{t("github.waiting")}</span>
        </span>
        <Button small variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}

// Connect one catalog entry ---------------------------------------------------------

function uniqueId(base: string, taken: readonly string[]): string {
  const start = base || "tool";
  if (!taken.includes(start)) return start;
  for (let n = 2; ; n++) {
    const id = `${start.slice(0, 58)}-${n}`;
    if (!taken.includes(id)) return id;
  }
}

/**
 * A chosen catalog entry: the name, prefilled, and one button that creates the
 * integration and signs in. Leaving before it worked removes what it created.
 */
export function CatalogConnect({
  entry,
  onConnected,
  onBack,
  backLabel,
  tokenForm,
}: {
  readonly entry: CatalogEntry;
  readonly onConnected: (id: string) => void;
  readonly onBack: () => void;
  /** The back link's text; "All tools" by default. */
  readonly backLabel?: string;
  /** GitHub's token form, under Advanced (and the only way when no sign-in exists). */
  readonly tokenForm?: ReactNode;
}) {
  const t = useT();
  const [name, setName] = useState(entry.name);
  const [method, setMethod] = useState<"browser" | "device" | "cli">("browser");
  const created = useRef<string | null>(null);
  const connected = useRef(false);
  const signIn = useSignIn((view) => {
    connected.current = true;
    onConnected(view.integration.id);
  });
  const github = entry.auth === "github";
  const own = entry.ownClient;
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const options = useQuery([], () =>
    github ? api().integrations.githubOptions() : Promise.resolve(null),
  );
  // Cronbird's own client for this provider, if the build has one (ADR 16):
  // then one button signs in, and the setup panel waits behind a link.
  const builtIns = useQuery([], () =>
    own ? api().integrations.builtInClients() : Promise.resolve([] as readonly string[]),
  );
  const [ownMode, setOwnMode] = useState(false);
  const hasBuiltIn = own !== undefined && (builtIns.data ?? []).includes(own.provider);
  const useOwn = own !== undefined && (!hasBuiltIn || ownMode);

  useEffect(
    () => () => {
      // Nothing to keep: no tools, no sign-in.
      const id = created.current;
      if (id && !connected.current)
        void api()
          .integrations.remove(id)
          .catch(() => undefined);
    },
    [],
  );

  /** Saves the integration (once; later only its sign-in method) and returns its id. */
  const save = async (auth?: "github-device" | "gh-cli"): Promise<string | null> => {
    let id = created.current;
    if (!id) {
      const list = await api().integrations.list();
      id = uniqueId(
        slugFromName(name),
        list.map((v) => v.integration.id),
      );
    }
    const input: IntegrationInput = {
      id,
      name: name.trim() || entry.name,
      transport: {
        type: "http",
        url: entry.url,
        ...(auth ? { auth } : {}),
        ...(useOwn
          ? { oauthClient: { clientId: clientId.trim(), clientSecret: clientSecret.trim() } }
          : own
            ? { oauthClient: { builtIn: true as const } }
            : {}),
      },
      allowedLinkHosts: [...entry.allowedLinkHosts],
      ...(created.current ? {} : { isNew: true }),
    };
    const result = await api().integrations.save(input);
    if (!result.ok) {
      signIn.fail(new Error(result.error));
      return null;
    }
    created.current = id;
    return id;
  };

  const start = async (method: "browser" | "device" | "cli") => {
    setMethod(method);
    try {
      const id = await save(
        method === "device" ? "github-device" : method === "cli" ? "gh-cli" : undefined,
      );
      if (!id) return;
      if (method === "device") await signIn.device(id);
      else await signIn.browser(id);
    } catch (error) {
      signIn.fail(error);
    }
  };

  const failed = signIn.phase.kind === "failed" && signIn.phase.reason !== "cancelled";
  const opts = options.data;
  const ready = (!github || opts !== undefined) && (!own || builtIns.data !== undefined);
  const methods: readonly ("browser" | "device" | "cli")[] = !github
    ? ["browser"]
    : [
        ...(opts?.deviceFlow ? (["device"] as const) : []),
        ...(opts?.cli ? (["cli"] as const) : []),
      ];
  const label = (m: "browser" | "device" | "cli") =>
    m === "cli" ? t("github.cli") : t("connect.signIn", { name: own?.provider ?? entry.name });
  // Google issues a secret with every client and wants it back on sign-in.
  const missingClient = useOwn && (clientId.trim() === "" || clientSecret.trim() === "");

  return (
    <div className="connect">
      <button type="button" className="link-btn connect-back" onClick={onBack}>
        <Icon name="back" size={12} />
        {backLabel ?? t("connect.all")}
      </button>
      <div className="connect-head">
        <Monogram name={entry.name} id={entry.id} large />
        <div className="connect-title">
          <span className="connect-name">{entry.name}</span>
          <span className="hint">{entry.description[t.locale]}</span>
        </div>
      </div>
      <ClaudeCodeOffer
        entry={entry}
        onConnected={(id) => {
          connected.current = true;
          onConnected(id);
        }}
      />
      <Field label={t("integrationForm.name")}>
        {(fid, d) => (
          <input
            id={fid}
            aria-describedby={d}
            className="input"
            value={name}
            disabled={signIn.busy || created.current !== null}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      {own && useOwn && builtIns.data !== undefined ? (
        <OwnClientSetup
          own={own}
          clientId={clientId}
          clientSecret={clientSecret}
          disabled={signIn.busy}
          onClientId={setClientId}
          onClientSecret={setClientSecret}
        />
      ) : null}
      <SignInStatus
        signIn={signIn}
        waitingLabel={method === "browser" ? t("connect.waiting") : t("connect.connecting")}
        waitingHint={method === "browser"}
      />
      {!ready ? (
        <Spinner />
      ) : signIn.busy ? null : methods.length === 0 ? (
        <>
          <p className="hint">{t("github.noSignIn")}</p>
          {tokenForm}
        </>
      ) : (
        <>
          <div className="connect-actions">
            {methods.map((m, i) => (
              <Button
                key={m}
                variant={i === 0 ? "primary" : "default"}
                {...(i === 0 && failed ? { icon: "refresh" as const } : {})}
                disabled={missingClient}
                onClick={() => start(m)}
              >
                {i === 0 && failed ? t("connect.tryAgain") : label(m)}
              </Button>
            ))}
          </div>
          {own && hasBuiltIn ? (
            <button type="button" className="link-btn" onClick={() => setOwnMode((v) => !v)}>
              {ownMode
                ? t("connect.useBuiltInClient", { provider: own.provider })
                : t("connect.useOwnClient", { provider: own.provider })}
            </button>
          ) : null}
          {tokenForm ? (
            <Disclosure className="advanced" summary={t("github.token")}>
              {tokenForm}
            </Disclosure>
          ) : null}
        </>
      )}
    </div>
  );
}

/** The setup steps, and the guide's label, for each provider whose apps sign in with the user's own client. */
const OWN_CLIENT_SETUP: Readonly<
  Record<
    string,
    { readonly lead: MessageKey; readonly steps: readonly MessageKey[]; readonly guide: MessageKey }
  >
> = {
  Google: {
    lead: "google.lead",
    steps: ["google.step1", "google.step2", "google.step3"],
    guide: "google.guide",
  },
  Slack: {
    lead: "slack.lead",
    steps: ["slack.step1", "slack.step2", "slack.step3"],
    guide: "slack.guide",
  },
};

/**
 * For an app without Dynamic Client Registration (Gmail, Slack): what to
 * create with the vendor, a link to its guide, the exact redirect URL and
 * scopes where the vendor wants them entered, and the client's id and secret.
 */
function OwnClientSetup({
  own,
  clientId,
  clientSecret,
  disabled,
  onClientId,
  onClientSecret,
}: {
  readonly own: NonNullable<CatalogEntry["ownClient"]>;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly disabled: boolean;
  readonly onClientId: (value: string) => void;
  readonly onClientSecret: (value: string) => void;
}) {
  const t = useT();
  const setup = OWN_CLIENT_SETUP[own.provider];
  return (
    <div className="own-client">
      {setup ? (
        <>
          <p className="hint">{t(setup.lead)}</p>
          <ol className="own-client-steps">
            {setup.steps.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ol>
        </>
      ) : null}
      <div>
        <Button
          small
          icon="external"
          onClick={() => {
            void api()
              .app.openExternal(own.guideUrl)
              .catch(() => undefined);
          }}
        >
          {setup ? t(setup.guide) : own.provider}
        </Button>
      </div>
      {own.redirectPort ? (
        <>
          <CopyField
            label={t("ownClient.redirectUrl")}
            value={`http://localhost:${own.redirectPort}/callback`}
          />
          <CopyField label={t("ownClient.scopes")} value={own.scope.split(" ").join(", ")} />
        </>
      ) : null}
      <Field label={t("ownClient.clientId")}>
        {(fid, d) => (
          <input
            id={fid}
            aria-describedby={d}
            className="input mono"
            value={clientId}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onClientId(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("ownClient.clientSecret")} hint={t("ownClient.secretHint")}>
        {(fid, d) => (
          <input
            id={fid}
            aria-describedby={d}
            className="input mono"
            type="password"
            value={clientSecret}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onClientSecret(e.target.value)}
          />
        )}
      </Field>
    </div>
  );
}

/** A read-only value to paste into the vendor's settings, with a copy button. */
function CopyField({ label, value }: { readonly label: string; readonly value: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Field label={label}>
      {(fid, d) => (
        <div className="copy-field">
          <input
            id={fid}
            aria-describedby={d}
            className="input mono"
            value={value}
            readOnly
            spellCheck={false}
            onFocus={(e) => e.target.select()}
          />
          <Button small {...(copied ? { icon: "check" as const } : {})} onClick={copy}>
            {copied ? t("ownClient.copied") : t("ownClient.copy")}
          </Button>
        </div>
      )}
    </Field>
  );
}

// Sign in again ---------------------------------------------------------------

/**
 * For an integration whose sign-in expired: one button that signs in again
 * the way it signed in first (browser, GitHub code, or GitHub CLI).
 */
export function SignInAgain({
  view,
  autoStart = false,
}: {
  readonly view: IntegrationView;
  readonly autoStart?: boolean;
}) {
  const t = useT();
  const signIn = useSignIn(() => undefined);
  const tr = view.integration.transport;
  const id = view.integration.id;
  const device = tr.type === "http" && tr.auth === "github-device";
  const run = () => (device ? signIn.device(id) : signIn.browser(id));
  const started = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: starts once, on the user's click in the list
  useEffect(() => {
    if (autoStart && !started.current) {
      started.current = true;
      void run();
    }
  }, [autoStart]);
  if (tr.type !== "http") return null;
  return (
    <div className="signin-again">
      {signIn.busy ? null : (
        <div className="banner">
          <Icon name="key" />
          <span className="banner-text">{t("signIn.expired")}</span>
          <Button small variant="primary" onClick={run}>
            {signIn.phase.kind === "failed" && signIn.phase.reason !== "cancelled"
              ? t("connect.tryAgain")
              : t("signIn.again")}
          </Button>
        </div>
      )}
      <SignInStatus
        signIn={signIn}
        waitingLabel={tr.auth === "gh-cli" ? t("connect.connecting") : t("connect.waiting")}
        waitingHint={tr.auth === undefined}
      />
    </div>
  );
}

/** A small "Sign in again" for rows: opens the integration and starts the sign-in. */
export function SignInAgainLink({ onClick }: { readonly onClick: () => void }) {
  const t = useT();
  return (
    <Button small variant="primary" icon="key" onClick={onClick}>
      {t("signIn.again")}
    </Button>
  );
}

/** Integrations in use whose sign-in expired, each with "Sign in again". For the Inbox. */
export function ExpiredSignIns() {
  const t = useT();
  const nav = useNav();
  const q = useQuery(["integrations", "automations"], () => api().integrations.list());
  const expired = (q.data ?? []).filter(
    (v) =>
      v.connection.state === "needs-auth" &&
      v.usedBy.length > 0 &&
      v.integration.transport.type === "http",
  );
  if (expired.length === 0) return null;
  return (
    <div className="banners">
      {expired.map((v) => (
        <div key={v.integration.id} className="banner">
          <Icon name="key" />
          <span className="banner-text">
            <span className="banner-title">{v.integration.name}</span>
            <span className="banner-detail">{t("signIn.expired")}</span>
          </span>
          <SignInAgainLink
            onClick={() => nav.push({ screen: "integration", id: v.integration.id, signIn: true })}
          />
        </div>
      ))}
    </div>
  );
}
