import type {
  OAuthClientProvider,
  OAuthDiscoveryState,
} from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { NeedsAuthError } from "./classify.js";

/**
 * What Cronbird keeps per HTTP integration between launches: the client it
 * registered with the authorization server and the tokens it got. JSON; the app
 * stores it in the OS keychain. Contains secrets: never log it.
 */
export interface StoredOAuth {
  readonly clientInformation?: OAuthClientInformationMixed;
  readonly tokens?: OAuthTokens;
  /** Redirect URL the client was registered with (loopback, fixed port). */
  readonly redirectUrl?: string;
  readonly discoveryState?: OAuthDiscoveryState;
}

export interface OAuthStorage {
  load(integrationId: string): Promise<StoredOAuth | null>;
  save(integrationId: string, value: StoredOAuth): Promise<void>;
  clear(integrationId: string): Promise<void>;
}

/** Used only so non-interactive connections have a redirect URL; never listened on. */
const PLACEHOLDER_REDIRECT = "http://127.0.0.1/callback";

export interface StoredOAuthProviderOptions {
  readonly integrationId: string;
  readonly clientName: string;
  readonly storage: OAuthStorage;
  readonly initial: StoredOAuth | null;
  /**
   * Set for an interactive sign-in the user started: the loopback redirect, the
   * expected `state` and how to open the browser. Without it the provider never
   * registers a client or opens a browser; it throws `NeedsAuthError` instead,
   * so a scheduled run can never pop up a sign-in page.
   */
  readonly interactive?: {
    readonly redirectUrl: string;
    readonly state: string;
    openBrowser(url: URL): Promise<void>;
  };
}

/** An `OAuthClientProvider` backed by `OAuthStorage`. PKCE is done by the SDK. */
export class StoredOAuthProvider implements OAuthClientProvider {
  private data: StoredOAuth;
  private verifier: string | undefined;
  private saving: Promise<void> = Promise.resolve();

  constructor(private readonly options: StoredOAuthProviderOptions) {
    this.data = options.initial ?? {};
  }

  get redirectUrl(): string {
    return this.options.interactive?.redirectUrl ?? this.data.redirectUrl ?? PLACEHOLDER_REDIRECT;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: this.options.clientName,
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  state(): string {
    if (!this.options.interactive) throw new NeedsAuthError();
    return this.options.interactive.state;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    if (!this.data.clientInformation && !this.options.interactive) {
      // Registering a client is part of signing in; a background connection does not do it.
      throw new NeedsAuthError();
    }
    return this.data.clientInformation;
  }

  async saveClientInformation(clientInformation: OAuthClientInformationMixed): Promise<void> {
    await this.update({ clientInformation, redirectUrl: this.redirectUrl });
  }

  tokens(): OAuthTokens | undefined {
    return this.data.tokens;
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    await this.update({ tokens });
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    if (!this.options.interactive) throw new NeedsAuthError();
    await this.options.interactive.openBrowser(authorizationUrl);
  }

  saveCodeVerifier(codeVerifier: string): void {
    this.verifier = codeVerifier;
  }

  codeVerifier(): string {
    if (this.verifier === undefined) throw new Error("no PKCE code verifier for this sign-in");
    return this.verifier;
  }

  async saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> {
    await this.update({ discoveryState: state });
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.data.discoveryState;
  }

  async invalidateCredentials(
    scope: "all" | "client" | "tokens" | "verifier" | "discovery",
  ): Promise<void> {
    if (scope === "verifier" || scope === "all") this.verifier = undefined;
    if (scope === "verifier") return;
    const { clientInformation, tokens, discoveryState, ...rest } = this.data;
    const next: StoredOAuth = {
      ...rest,
      ...(scope !== "all" && scope !== "client" && clientInformation ? { clientInformation } : {}),
      ...(scope !== "all" && scope !== "tokens" && tokens ? { tokens } : {}),
      ...(scope !== "all" && scope !== "discovery" && discoveryState ? { discoveryState } : {}),
    };
    this.data = next;
    await this.persist();
  }

  private async update(patch: StoredOAuth): Promise<void> {
    this.data = { ...this.data, ...patch };
    await this.persist();
  }

  private persist(): Promise<void> {
    const snapshot = this.data;
    const id = this.options.integrationId;
    this.saving = this.saving.then(
      () => this.options.storage.save(id, snapshot),
      () => this.options.storage.save(id, snapshot),
    );
    return this.saving;
  }
}
