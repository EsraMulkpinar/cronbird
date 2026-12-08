import { describe, expect, it } from "vitest";
import { waitingCount } from "./inbox.js";

describe("waitingCount", () => {
  it("counts unseen items and every entry that needs a look", () => {
    expect(waitingCount([{ seen: false }, { seen: true }, { seen: false }], [{}, {}])).toBe(4);
    expect(waitingCount([], [])).toBe(0);
  });
});
