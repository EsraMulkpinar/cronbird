import { describe, expect, it } from "vitest";
import { locales, pickLocale } from "./i18n.js";

describe("locales", () => {
  it("all have the same keys as English", () => {
    const keys = Object.keys(locales.en).sort();
    for (const messages of Object.values(locales)) {
      expect(Object.keys(messages).sort()).toEqual(keys);
    }
  });

  it("have no empty strings", () => {
    for (const messages of Object.values(locales)) {
      for (const value of Object.values(messages)) expect(value.trim()).not.toBe("");
    }
  });
});

describe("pickLocale", () => {
  it("matches on the language part of the tag", () => {
    expect(pickLocale(["tr-TR", "en-US"])).toBe("tr");
  });

  it("falls back to English", () => {
    expect(pickLocale(["de-DE"])).toBe("en");
    expect(pickLocale([])).toBe("en");
  });
});
