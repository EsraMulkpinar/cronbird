import { describe, expect, it } from "vitest";
import { localizeMessage } from "./messages.js";

describe("localizeMessage", () => {
  it("translates known main-process messages to Turkish, keeping the details", () => {
    expect(localizeMessage('An integration with the id "chat" already exists.', "tr")).toBe(
      '"chat" kimliğiyle bir entegrasyon zaten var.',
    );
    expect(localizeMessage("Tools are not ready: chat/read_thread (needs-review)", "tr")).toBe(
      "Araçlar hazır değil: chat/read_thread (needs-review)",
    );
    expect(
      localizeMessage(
        "claude-cli: Claude Code is not signed in. Run `claude` once in a terminal and sign in.",
        "tr",
      ),
    ).toMatch(/^claude-cli: Claude Code'da oturum açılmamış/);
  });

  it("translates only one provider prefix, so nested prefixes stay cheap", () => {
    const nested = `${"claude-cli: ".repeat(20000)}The run was cancelled.`;
    const started = Date.now();
    expect(localizeMessage(nested, "tr").startsWith("claude-cli: claude-cli: ")).toBe(true);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("leaves English and unknown messages unchanged", () => {
    expect(localizeMessage("This automation is already running.", "en")).toBe(
      "This automation is already running.",
    );
    expect(localizeMessage("something new", "tr")).toBe("something new");
  });
});
