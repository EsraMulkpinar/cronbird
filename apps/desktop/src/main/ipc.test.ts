import { describe, expect, it, vi } from "vitest";
import { METHOD_PATHS, METHODS } from "../shared/ipc.js";
import { dispatch } from "./ipc.js";

const trusted = (url: string) => url.startsWith("file:///app/");
const event = (url: string) => ({ senderFrame: { url } });

describe("dispatch", () => {
  const core = { inbox: { get: vi.fn(async () => "ok"), markSeen: vi.fn() } } as never;

  it("calls listed methods from the app's page", async () => {
    await expect(
      dispatch(core, trusted, event("file:///app/index.html"), "inbox.get", []),
    ).resolves.toBe("ok");
  });

  it("refuses other pages, unknown methods and bad arguments", async () => {
    await expect(
      dispatch(core, trusted, event("https://evil.example/"), "inbox.get", []),
    ).rejects.toThrow(/untrusted/);
    await expect(
      dispatch(core, trusted, event("file:///app/"), "inbox.constructor", []),
    ).rejects.toThrow(/Unknown/);
    await expect(dispatch(core, trusted, event("file:///app/"), "__proto__.x", [])).rejects.toThrow(
      /Unknown/,
    );
    await expect(dispatch(core, trusted, event("file:///app/"), "inbox.get", "x")).rejects.toThrow(
      /arguments/,
    );
    await expect(dispatch(core, trusted, { senderFrame: null }, "inbox.get", [])).rejects.toThrow(
      /untrusted/,
    );
  });

  it("passes on only the error message", async () => {
    const failing = {
      inbox: {
        get: async () => {
          throw new TypeError("boom");
        },
      },
    } as never;
    await expect(
      dispatch(failing, trusted, event("file:///app/"), "inbox.get", []),
    ).rejects.toThrow("boom");
  });
});

describe("METHODS", () => {
  it("has unique paths", () => {
    const count = Object.values(METHODS).reduce((n, list) => n + list.length, 0);
    expect(METHOD_PATHS.size).toBe(count);
  });
});
