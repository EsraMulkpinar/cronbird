import { describe, expect, it } from "vitest";
import type { ToolCall } from "./domain.js";
import { acceptSubmission, type SubmissionContext, submissionJsonSchema } from "./items.js";

const read = { integrationId: "chat", tool: "read_thread" };
const post = { integrationId: "chat", tool: "post_reply" };

const call: ToolCall = {
  id: "c1",
  runId: "r1",
  tool: read,
  args: { thread: "T1" },
  ok: true,
  resultSignature: "sig-T1",
  durationMs: 5,
  at: "2026-01-01T09:00:00Z",
};

let n = 0;
const ctx = (over: Partial<SubmissionContext> = {}): SubmissionContext => ({
  runId: "r1",
  automationId: "a1",
  actionTools: [post],
  readTools: [read],
  gatewayNames: new Map([["chat__read_thread", read]]),
  allowedLinkHosts: ["chat.example.com"],
  calls: [call],
  maxItems: 10,
  now: "2026-01-01T09:01:00Z",
  newId: () => `id-${++n}`,
  ...over,
});

const item = (over: Record<string, unknown> = {}) => ({
  subject: "chat:T1",
  title: "Unanswered question",
  reason: "Ada asked you something an hour ago.",
  facts: { lastMessage: "m9" },
  ...over,
});

const reply = (over: Record<string, unknown> = {}) => ({
  label: "Reply in thread",
  tool: "chat/post_reply",
  args: { thread: "T1", text: "On it" },
  editable: ["text"],
  precondition: { tool: "chat__read_thread", args: { thread: "T1" } },
  ...over,
});

describe("acceptSubmission", () => {
  it("accepts items and actions, taking the precondition signature from the call log", () => {
    const result = acceptSubmission({ items: [item({ actions: [reply()] })] }, ctx());
    expect(result.warnings).toEqual([]);
    const [accepted] = result.items;
    expect(accepted?.item.subject).toBe("chat:T1");
    expect(accepted?.actions[0]).toMatchObject({
      tool: post,
      state: "proposed",
      editable: ["text"],
      precondition: { tool: read, signature: "sig-T1" },
    });
    expect(accepted?.actions[0]?.itemId).toBe(accepted?.item.id);
  });

  it("refuses an action tool the automation does not list", () => {
    const result = acceptSubmission(
      { items: [item({ actions: [reply({ tool: "chat/delete_channel" })] })] },
      ctx(),
    );
    expect(result.items[0]?.actions).toEqual([]);
    expect(result.warnings[0]).toMatch(/not allowed/);
  });

  it("refuses an action whose target was not read in this run", () => {
    const result = acceptSubmission(
      {
        items: [
          item({
            actions: [
              reply({ precondition: { tool: "chat/read_thread", args: { thread: "T2" } } }),
            ],
          }),
        ],
      },
      ctx(),
    );
    expect(result.items[0]?.actions).toEqual([]);
    expect(result.warnings[0]).toMatch(/was not read/);
  });

  it("refuses an action whose precondition is not a read tool", () => {
    const result = acceptSubmission(
      {
        items: [
          item({ actions: [reply({ precondition: { tool: "chat/post_reply", args: {} } })] }),
        ],
      },
      ctx(),
    );
    expect(result.items[0]?.actions).toEqual([]);
  });

  it("refuses editable fields that are not arguments", () => {
    const result = acceptSubmission(
      { items: [item({ actions: [reply({ editable: ["channel"] })] })] },
      ctx(),
    );
    expect(result.items[0]?.actions).toEqual([]);
  });

  it("drops links that are not allowed", () => {
    const result = acceptSubmission(
      {
        items: [
          item({
            links: [
              { label: "thread", url: "https://chat.example.com/T1" },
              { label: "evil", url: "https://evil.example.net/" },
              { label: "file", url: "file:///etc/passwd" },
            ],
          }),
        ],
      },
      ctx(),
    );
    expect(result.items[0]?.item.links).toEqual([
      { label: "thread", url: "https://chat.example.com/T1" },
    ]);
    expect(result.warnings).toHaveLength(2);
  });

  it("caps the number of items and drops duplicate subjects", () => {
    const many = [item(), item(), item({ subject: "b" }), item({ subject: "c" })];
    const result = acceptSubmission({ items: many }, ctx({ maxItems: 2 }));
    expect(result.items.map((i) => i.item.subject)).toEqual(["chat:T1", "b"]);
  });

  it("rejects input that does not match the schema", () => {
    expect(() => acceptSubmission({ items: [{ title: "no subject" }] }, ctx())).toThrow();
    expect(() => acceptSubmission({ items: [item({ title: "x".repeat(500) })] }, ctx())).toThrow();
  });

  it("signs by facts, so a reworded title does not bring a seen item back", () => {
    const a = acceptSubmission({ items: [item()] }, ctx());
    const b = acceptSubmission({ items: [item({ title: "Reworded" })] }, ctx());
    const c = acceptSubmission({ items: [item({ facts: { lastMessage: "m10" } })] }, ctx());
    expect(a.items[0]?.item.signature).toBe(b.items[0]?.item.signature);
    expect(a.items[0]?.item.signature).not.toBe(c.items[0]?.item.signature);
  });
});

describe("submissionJsonSchema", () => {
  it("is an object schema with an items array", () => {
    const schema = submissionJsonSchema();
    expect(schema.type).toBe("object");
    expect((schema.properties as Record<string, unknown>).items).toBeDefined();
  });
});
