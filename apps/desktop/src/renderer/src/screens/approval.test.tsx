// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Action } from "../../../shared/api.js";
import { renderApp } from "../test/render.js";
import { parseEdit } from "./approval.js";

async function openReview(title: string) {
  const row = (await screen.findByText(title)).closest("li");
  if (!row) throw new Error("no row");
  await userEvent.click(within(row).getByRole("button", { name: "Review" }));
  await screen.findByRole("heading", { name: "Review the draft" });
}

describe("approval screen", () => {
  it("shows the exact arguments and the promise", async () => {
    await renderApp();
    await openReview("#482 Add retry with backoff to webhook delivery");
    // Where it goes waits under Details, one click away.
    expect(screen.queryByText("github/create_issue_comment")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("github/create_issue_comment")).toBeTruthy();
    expect(
      screen.getByText("Approving checks once more, then sends this exactly once."),
    ).toBeTruthy();
    expect(screen.getByText("acme")).toBeTruthy();
    // Only `body` is editable.
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
  });

  it("sends only the changed editable fields", async () => {
    const { api } = await renderApp();
    const approve = vi.spyOn(api.actions, "approve");
    await openReview("#482 Add retry with backoff to webhook delivery");
    const body = screen.getByRole("textbox", { name: "Body" });
    await userEvent.clear(body);
    await userEvent.type(body, "Thanks, fixed.");
    await userEvent.click(screen.getByRole("button", { name: "Approve & send" }));
    expect(approve).toHaveBeenCalledWith("a1", { body: "Thanks, fixed." });
    expect(await screen.findByText("Sent.")).toBeTruthy();
    // Nothing left to do here: one click back to what is waiting.
    await userEvent.click(screen.getByRole("button", { name: "Back to inbox" }));
    expect(await screen.findByRole("heading", { name: "Inbox" })).toBeTruthy();
  });

  it("sends no edits when nothing changed", async () => {
    const { api } = await renderApp();
    const approve = vi.spyOn(api.actions, "approve");
    await openReview("#482 Add retry with backoff to webhook delivery");
    await userEvent.click(screen.getByRole("button", { name: "Approve & send" }));
    expect(approve).toHaveBeenCalledWith("a1", {});
  });

  it("validates JSON fields before sending", async () => {
    const { api } = await renderApp();
    const approve = vi.spyOn(api.actions, "approve");
    await openReview("Dana asked when the 2.4 release goes out");
    const field = screen.getByRole("textbox", { name: "Unfurl links" });
    await userEvent.clear(field);
    await userEvent.type(field, "nope");
    await userEvent.click(screen.getByRole("button", { name: "Approve & send" }));
    expect(screen.getByText("Enter true or false.")).toBeTruthy();
    expect(approve).not.toHaveBeenCalled();
    // The field with the problem is shown and focused, wherever it is on the page.
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");

    // Valid JSON of another kind is refused too, in plain words.
    await userEvent.clear(field);
    await userEvent.type(field, "[[1,2]");
    await userEvent.click(screen.getByRole("button", { name: "Approve & send" }));
    expect(screen.getByText("Enter true or false.")).toBeTruthy();
    expect(approve).not.toHaveBeenCalled();

    await userEvent.clear(field);
    await userEvent.type(field, "true");
    await userEvent.click(screen.getByRole("button", { name: "Approve & send" }));
    expect(approve).toHaveBeenCalledWith("a2", { unfurl_links: true });
  });

  it("disables the button while in flight, so a double click approves once", async () => {
    let finish: (a: Action) => void = () => undefined;
    const { api } = await renderApp({}, (mock) => {
      mock.actions.approve = vi.fn(() => new Promise<Action>((resolve) => (finish = resolve)));
    });
    await openReview("#482 Add retry with backoff to webhook delivery");
    const button = screen.getByRole("button", { name: "Approve & send" });
    await userEvent.dblClick(button);
    await userEvent.click(button);
    expect(api.actions.approve).toHaveBeenCalledTimes(1);
    const busy = screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    finish({
      id: "a1",
      itemId: "i1",
      runId: "r",
      label: "Reply to the review",
      tool: { integrationId: "github", tool: "create_issue_comment" },
      args: {},
      editable: [],
      state: "done",
      createdAt: new Date().toISOString(),
      result: "ok",
    });
    expect(await screen.findByText("Sent.")).toBeTruthy();
  });

  it.each([
    ["stale", "The source changed since the draft; nothing was sent."],
    ["unknown", "Unclear if it went through, so it won't be sent again."],
    ["failed", "It didn't go through. Nothing was sent."],
  ] as const)("shows the %s outcome", async (outcome, text) => {
    await renderApp({}, (api) => api.outcomes.set("a1", outcome));
    await openReview("#482 Add retry with backoff to webhook delivery");
    await userEvent.click(screen.getByRole("button", { name: "Approve & send" }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve & send" })).toBeNull();
  });

  it("retries a failed action back to proposed", async () => {
    const { api } = await renderApp({}, (mock) => mock.outcomes.set("a1", "failed"));
    const retry = vi.spyOn(api.actions, "retry");
    await openReview("#482 Add retry with backoff to webhook delivery");
    await userEvent.click(screen.getByRole("button", { name: "Approve & send" }));
    expect((await screen.findAllByText(/403 Forbidden/)).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledWith("a1");
    expect(await screen.findByRole("button", { name: "Approve & send" })).toBeTruthy();
  });

  it("shows the action log", async () => {
    await renderApp();
    await openReview("#468 Thank the reviewer");
    await userEvent.click(await screen.findByRole("button", { name: "History" }));
    expect(screen.getAllByText("The connection closed after the request was sent.").length).toBe(2);
  });
});

describe("parseEdit", () => {
  it("keeps the kind of the original value", () => {
    expect(parseEdit("3", 1)).toEqual({ ok: true, value: 3 });
    expect(parseEdit("x", 1)).toEqual({ ok: false, kind: "number" });
    expect(parseEdit("[1,2]", { a: 1 })).toEqual({ ok: false, kind: "object" });
    expect(parseEdit('{"a":2}', { a: 1 })).toEqual({ ok: true, value: { a: 2 } });
    expect(parseEdit("{}", [1])).toEqual({ ok: false, kind: "array" });
    expect(parseEdit("null", null)).toEqual({ ok: true, value: null });
  });
});
