import { describe, expect, it } from "vitest";
import { localizeMessage } from "./messages.js";

describe("localizeMessage", () => {
  it("translates known main-process messages to Turkish, keeping the details", () => {
    expect(localizeMessage('An integration with the id "chat" already exists.', "tr")).toBe(
      '"chat" kimliğiyle bir uygulama zaten var.',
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
    expect(
      localizeMessage(
        "Claude Code 2.1.340 is newer than the newest version Cronbird was tested with (2.1.339). It should work; report a bug if runs fail.",
        "tr",
      ),
    ).toBe(
      "Claude Code 2.1.340, Cronbird'ün denendiği en yeni sürümden (2.1.339) daha yeni. Çalışması beklenir; çalışmalar başarısız olursa hata bildir.",
    );
  });

  it("translates the item prefix of run warnings", () => {
    expect(
      localizeMessage(
        "item 1 (chat:T1): action tool chat/delete is not allowed for this automation",
        "tr",
      ),
    ).toBe("1. öğe (chat:T1): chat/delete bu otomasyonda değişiklik önermek için izinli değil");
    expect(localizeMessage("item 12 (a (b)): duplicate subject, dropped", "tr")).toBe(
      "12. öğe (a (b)): aynı konu tekrar geldi, çıkarıldı",
    );
    expect(
      localizeMessage("item 2 (x): editable fields that are not arguments: meta", "tr"),
    ).toMatch(/^2\. öğe \(x\): /);
  });

  it("says which kind an edited value must keep, in plain words", () => {
    expect(localizeMessage("meta must stay a group of fields.", "tr")).toBe(
      "meta bir alan grubu kalmalı.",
    );
    expect(localizeMessage("count must stay a number.", "tr")).toBe("count bir sayı kalmalı.");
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
