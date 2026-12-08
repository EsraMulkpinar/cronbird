/**
 * GitHub's OAuth device flow (RFC 8628): Cronbird shows a short code, the user
 * enters it at github.com/login/device, and Cronbird polls for the token. The
 * only requests go to github.com.
 */

export const DEVICE_CODE_URL = "https://github.com/login/device/code";
export const TOKEN_URL = "https://github.com/login/oauth/access_token";
export const VERIFICATION_URL = "https://github.com/login/device";
const GRANT = "urn:ietf:params:oauth:grant-type:device_code";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface DeviceCode {
  readonly deviceCode: string;
  readonly userCode: string;
  readonly verificationUri: string;
  /** Seconds the code is valid. */
  readonly expiresIn: number;
  /** Seconds to wait between polls. */
  readonly interval: number;
}

export interface DeviceToken {
  readonly accessToken: string;
  readonly tokenType: string;
  readonly scope: string;
  readonly refreshToken?: string;
  readonly expiresIn?: number;
}

/** Messages the window recognises; keep in sync with the renderer's sign-in errors. */
export const DEVICE_ERRORS = {
  cancelled: "authorization cancelled",
  expired: "authorization timed out",
  denied: "authorization failed: access_denied",
} as const;

async function post(
  fetcher: FetchLike,
  url: string,
  body: Record<string, string>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetcher(url, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
    ...(signal ? { signal } : {}),
  });
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new Error(`GitHub answered ${response.status} without JSON.`);
  }
  if (json === null || typeof json !== "object")
    throw new Error("GitHub sent an unexpected answer.");
  return json as Record<string, unknown>;
}

function githubError(data: Record<string, unknown>): Error {
  const code = String(data.error);
  if (code === "access_denied") return new Error(DEVICE_ERRORS.denied);
  if (code === "expired_token" || code === "token_expired") return new Error(DEVICE_ERRORS.expired);
  const detail = typeof data.error_description === "string" ? `: ${data.error_description}` : "";
  // incorrect_client_credentials, device_flow_disabled, unsupported_grant_type, ...
  return new Error(`GitHub sign-in failed (${code})${detail}`);
}

export async function requestDeviceCode(
  fetcher: FetchLike,
  clientId: string,
  scopes: readonly string[],
  signal?: AbortSignal,
): Promise<DeviceCode> {
  const data = await post(
    fetcher,
    DEVICE_CODE_URL,
    { client_id: clientId, scope: scopes.join(" ") },
    signal,
  );
  if (data.error !== undefined) throw githubError(data);
  const { device_code, user_code, verification_uri, expires_in, interval } = data;
  if (typeof device_code !== "string" || typeof user_code !== "string") {
    throw new Error("GitHub sent an unexpected answer.");
  }
  return {
    deviceCode: device_code,
    userCode: user_code,
    // Only ever open GitHub's own page.
    verificationUri:
      typeof verification_uri === "string" && verification_uri.startsWith("https://github.com/")
        ? verification_uri
        : VERIFICATION_URL,
    expiresIn: typeof expires_in === "number" && expires_in > 0 ? expires_in : 900,
    interval: typeof interval === "number" && interval > 0 ? interval : 5,
  };
}

export interface PollOptions {
  readonly fetch: FetchLike;
  readonly clientId: string;
  readonly code: DeviceCode;
  readonly signal?: AbortSignal;
  /** Waits `ms` or rejects when `signal` aborts. Replaceable in tests. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly now?: () => number;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(DEVICE_ERRORS.cancelled));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error(DEVICE_ERRORS.cancelled));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Polls until the user approved (token), denied, the code expired or `signal`
 * aborted. Waits `interval` seconds between polls and five more after each
 * `slow_down`, as GitHub asks.
 */
export async function pollForToken(options: PollOptions): Promise<DeviceToken> {
  const sleep = options.sleep ?? abortableSleep;
  const now = options.now ?? Date.now;
  const deadline = now() + options.code.expiresIn * 1000;
  let interval = options.code.interval;
  for (;;) {
    await sleep(interval * 1000, options.signal);
    if (options.signal?.aborted) throw new Error(DEVICE_ERRORS.cancelled);
    if (now() >= deadline) throw new Error(DEVICE_ERRORS.expired);
    let data: Record<string, unknown>;
    try {
      data = await post(
        options.fetch,
        TOKEN_URL,
        { client_id: options.clientId, device_code: options.code.deviceCode, grant_type: GRANT },
        options.signal,
      );
    } catch (error) {
      if (options.signal?.aborted) throw new Error(DEVICE_ERRORS.cancelled);
      throw error;
    }
    if (typeof data.access_token === "string" && data.access_token !== "") {
      return {
        accessToken: data.access_token,
        tokenType: typeof data.token_type === "string" ? data.token_type : "bearer",
        scope: typeof data.scope === "string" ? data.scope : "",
        ...(typeof data.refresh_token === "string" ? { refreshToken: data.refresh_token } : {}),
        ...(typeof data.expires_in === "number" ? { expiresIn: data.expires_in } : {}),
      };
    }
    if (data.error === "authorization_pending") continue;
    if (data.error === "slow_down") {
      interval =
        typeof data.interval === "number" && data.interval > interval
          ? data.interval
          : interval + 5;
      continue;
    }
    throw githubError(data);
  }
}
