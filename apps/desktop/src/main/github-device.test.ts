import { describe, expect, it } from "vitest";
import {
  DEVICE_CODE_URL,
  DEVICE_ERRORS,
  type DeviceCode,
  type FetchLike,
  pollForToken,
  requestDeviceCode,
  TOKEN_URL,
} from "./github-device.js";

const code: DeviceCode = {
  deviceCode: "dev-123",
  userCode: "ABCD-1234",
  verificationUri: "https://github.com/login/device",
  expiresIn: 900,
  interval: 5,
};

/** A fetch that answers each call with the next body and records the requests. */
function fakeFetch(bodies: readonly Record<string, unknown>[]) {
  const calls: { url: string; body: URLSearchParams }[] = [];
  let i = 0;
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, body: new URLSearchParams(String(init.body)) });
    const body = bodies[Math.min(i++, bodies.length - 1)];
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  };
  return { fetch, calls };
}

function fakeClock() {
  let t = 0;
  const waits: number[] = [];
  return {
    waits,
    now: () => t,
    sleep: async (ms: number) => {
      waits.push(ms);
      t += ms;
    },
  };
}

describe("GitHub device flow", () => {
  it("asks for a device code with the client id and scopes", async () => {
    const { fetch, calls } = fakeFetch([
      {
        device_code: "dev-123",
        user_code: "ABCD-1234",
        verification_uri: "https://github.com/login/device",
        expires_in: 899,
        interval: 5,
      },
    ]);
    const result = await requestDeviceCode(fetch, "client-1", ["repo", "read:org"]);
    expect(result).toEqual({ ...code, expiresIn: 899 });
    expect(calls[0]?.url).toBe(DEVICE_CODE_URL);
    expect(calls[0]?.body.get("client_id")).toBe("client-1");
    expect(calls[0]?.body.get("scope")).toBe("repo read:org");
  });

  it("never opens a verification page outside github.com", async () => {
    const { fetch } = fakeFetch([
      { device_code: "d", user_code: "U", verification_uri: "https://evil.example/" },
    ]);
    expect((await requestDeviceCode(fetch, "c", [])).verificationUri).toBe(
      "https://github.com/login/device",
    );
  });

  it("reports a client id GitHub does not accept", async () => {
    const { fetch } = fakeFetch([{ error: "device_flow_disabled" }]);
    await expect(requestDeviceCode(fetch, "c", [])).rejects.toThrow("device_flow_disabled");
  });

  it("waits while pending, slows down when asked, then returns the token", async () => {
    const { fetch, calls } = fakeFetch([
      { error: "authorization_pending" },
      { error: "slow_down", interval: 10 },
      { error: "authorization_pending" },
      { access_token: "gho_abc", token_type: "bearer", scope: "repo" },
    ]);
    const clock = fakeClock();
    const token = await pollForToken({ fetch, clientId: "c", code, ...clock });
    expect(token).toEqual({ accessToken: "gho_abc", tokenType: "bearer", scope: "repo" });
    expect(clock.waits).toEqual([5000, 5000, 10000, 10000]);
    expect(calls.every((c) => c.url === TOKEN_URL)).toBe(true);
    expect(calls[0]?.body.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:device_code");
    expect(calls[0]?.body.get("device_code")).toBe("dev-123");
  });

  it("adds five seconds on slow_down without a new interval", async () => {
    const { fetch } = fakeFetch([{ error: "slow_down" }, { access_token: "t" }]);
    const clock = fakeClock();
    await pollForToken({ fetch, clientId: "c", code, ...clock });
    expect(clock.waits).toEqual([5000, 10000]);
  });

  it("stops when the code expired", async () => {
    const { fetch } = fakeFetch([{ error: "expired_token" }]);
    await expect(pollForToken({ fetch, clientId: "c", code, ...fakeClock() })).rejects.toThrow(
      DEVICE_ERRORS.expired,
    );
  });

  it("stops at the deadline even if GitHub keeps saying pending", async () => {
    const { fetch } = fakeFetch([{ error: "authorization_pending" }]);
    const short = { ...code, expiresIn: 12 };
    await expect(
      pollForToken({ fetch, clientId: "c", code: short, ...fakeClock() }),
    ).rejects.toThrow(DEVICE_ERRORS.expired);
  });

  it("stops when the user denied access", async () => {
    const { fetch } = fakeFetch([{ error: "authorization_pending" }, { error: "access_denied" }]);
    await expect(pollForToken({ fetch, clientId: "c", code, ...fakeClock() })).rejects.toThrow(
      DEVICE_ERRORS.denied,
    );
  });

  it("stops when cancelled", async () => {
    const { fetch, calls } = fakeFetch([{ error: "authorization_pending" }]);
    const controller = new AbortController();
    const done = pollForToken({ fetch, clientId: "c", code, signal: controller.signal });
    controller.abort();
    await expect(done).rejects.toThrow(DEVICE_ERRORS.cancelled);
    expect(calls).toHaveLength(0);
  });
});
