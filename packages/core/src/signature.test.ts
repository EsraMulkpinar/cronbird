import { describe, expect, it } from "vitest";
import { canonicalJson, signatureOf } from "./signature.js";

describe("canonicalJson", () => {
  it("ignores key order at every level", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
      canonicalJson({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });

  it("keeps array order", () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  it("drops undefined values like JSON.stringify does", () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });
});

describe("signatureOf", () => {
  it("is stable for equal values", () => {
    expect(signatureOf({ x: [1, { y: 2, z: 3 }] })).toBe(signatureOf({ x: [1, { z: 3, y: 2 }] }));
  });

  it("changes when a value changes", () => {
    expect(signatureOf({ comments: 1 })).not.toBe(signatureOf({ comments: 2 }));
  });
});
