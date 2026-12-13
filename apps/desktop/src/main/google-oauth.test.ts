import { describe, expect, it } from "vitest";
import { GOOGLE_OAUTH_CLIENT_ID, googleClient, resolveGoogleClient } from "./google-oauth.js";

describe("the built-in Google client", () => {
  it("is off while no id is committed or built in", () => {
    expect(resolveGoogleClient({}, { clientId: "", clientSecret: "" })).toBeNull();
    expect(resolveGoogleClient({ clientId: "  " }, { clientId: "", clientSecret: "s" })).toBeNull();
  });

  it("uses the committed client, trimmed", () => {
    expect(
      resolveGoogleClient({}, { clientId: " id.apps.googleusercontent.com ", clientSecret: " s " }),
    ).toEqual({ clientId: "id.apps.googleusercontent.com", clientSecret: "s" });
  });

  it("prefers the build's client and never mixes in the committed secret", () => {
    expect(
      resolveGoogleClient(
        { clientId: "build-id", clientSecret: "" },
        { clientId: "committed-id", clientSecret: "committed-secret" },
      ),
    ).toEqual({ clientId: "build-id", clientSecret: "" });
  });

  it("follows the committed constant when nothing is built in", () => {
    expect(googleClient()?.clientId ?? "").toBe(GOOGLE_OAUTH_CLIENT_ID);
  });
});
