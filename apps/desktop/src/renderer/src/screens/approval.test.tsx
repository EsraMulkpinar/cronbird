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
  // Rows open in place; the draft is inside.
  const head = row.querySelector(".row-main") as HTMLElement;
  await userEvent.click(head);
  expect(head.getAttribute("aria-expanded")).toBe("true");
}

describe("approval screen", () => {
  it("shows the exact arguments and the promise", async () => {
    await renderApp();
    await openReview("#482 Add retry with backoff to webhook delivery");
    // Where it goes waits under Details, one click away.
    expect(screen.queryByText("github/create_issue_comment")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("github/create_issue_comment")).toBeTruthy();
    expect(screen.getByText("Checked once more, then sent exactly once.")).toBeTruthy();
    expect(screen.getByText("acme")).toBeTruthy();
    // Only `body` is editable.
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
  });

  it("shows the automation's current name after a rename", async () => {
    const { api } = await renderApp();
    await openReview("#482 Add retry with backoff to webhook delivery");
    const inbox = await api.inbox.get();
    const entry = inbox.entries.find((e) => e.item.title.startsWith("#482"));
    if (!entry) throw new Error("no entry");
    const view = await api.automations.get(entry.item.automationId);
    if (!view?.automation) throw new Error("no automation");
    const { id, ...input } = view.automation;
    await api.automations.save({ ...input, name: "Renamed checks" }, id);
    // Its own screen names the automation.
    await vi.waitFor(async () =>
      expect(
        (await api.inbox.get()).entries.some((e) => e.automationName === "Renamed checks"),
      ).toBe(true),
    );
  });

  it("sends only the changed editable fields", async () => {
    const { api } = await renderApp();
    const approve = vi.spyOn(api.actions, "approve");
    await openReview("#482 Add retry with backoff to webhook delivery");
    const body = screen.getByRole("textbox", { name: "Body" });
    await userEvent.clear(body);
    await userEvent.type(body, "Thanks, fixed.");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(approve).toHaveBeenCalledWith("a1", { body: "Thanks, fixed." });
    expect(await screen.findByText("Sent.")).toBeTruthy();
    // The result stays readable until the row is closed; then it is done.
    const row = screen.getByText("Sent.").closest("li") as HTMLElement;
    await userEvent.click(row.querySelector(".row-main") as HTMLElement);
    await vi.waitFor(() => expect(screen.queryByText("Sent.")).toBeNull());
    expect(screen.getByRole("button", { name: "2 done" })).toBeTruthy();
  });

  it("links to what was sent when the answer points to an allowed host", async () => {
    const { api } = await renderApp();
    await openReview("#482 Add retry with backoff to webhook delivery");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Sent.")).toBeTruthy();
    // The raw answer waits under Details.
    expect(screen.queryByText(/"html_url"/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open in GitHub" }));
    expect(api.opened).toEqual([
      "https://github.com/acme/webhooks/pull/482#issuecomment-2481993201",
    ]);
    const outcome = screen.getByText("Sent.").closest(".outcome") as HTMLElement;
    await userEvent.click(within(outcome).getByRole("button", { name: "Details" }));
    expect(within(outcome).getByText(/"html_url"/)).toBeTruthy();
  });

  it("offers no link when the answer has none on an allowed host", async () => {
    await renderApp();
    await openReview("Dana asked when the 2.4 release goes out");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Sent.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Open in/ })).toBeNull();
  });

  it("sends no edits when nothing changed", async () => {
    const { api } = await renderApp();
    const approve = vi.spyOn(api.actions, "approve");
    await openReview("#482 Add retry with backoff to webhook delivery");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(approve).toHaveBeenCalledWith("a1", {});
  });

  it("shows true or false as a switch", async () => {
    const { api } = await renderApp();
    const approve = vi.spyOn(api.actions, "approve");
    await openReview("Dana asked when the 2.4 release goes out");
    expect(screen.queryByText("JSON. Checked before sending.")).toBeNull();
    // How it is set reads without opening anything.
    await userEvent.click(screen.getByRole("button", { name: "Unfurl links: Off" }));
    await userEvent.click(screen.getByRole("switch", { name: "Unfurl links" }));
    expect(screen.getByRole("button", { name: "Unfurl links: On" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(approve).toHaveBeenCalledWith("a2", { unfurl_links: true });
  });

  it("validates number fields before sending, pointing at the field", async () => {
    const { api } = await renderApp({}, (mock) => {
      const get = mock.inbox.get;
      mock.inbox.get = async () => {
        const view = await get();
        return {
          ...view,
          entries: view.entries.map((e) => ({
            ...e,
            actions: e.actions.map((a) =>
              a.id === "a1" ? { ...a, editable: [...a.editable, "issue_number"] } : a,
            ),
          })),
        };
      };
    });
    const approve = vi.spyOn(api.actions, "approve");
    await openReview("#482 Add retry with backoff to webhook delivery");
    const field = screen.getByRole("textbox", { name: "Issue number" });
    await userEvent.clear(field);
    await userEvent.type(field, "nope");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByText("Enter a number, like 3.")).toBeTruthy();
    expect(approve).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");

    await userEvent.clear(field);
    await userEvent.type(field, "483");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(approve).toHaveBeenCalledWith("a1", { issue_number: 483 });
  });

  it("shows a list of pages as readable fields and sends exactly what is shown", async () => {
    const { api } = await renderApp({ heavy: true });
    const approve = vi.spyOn(api.actions, "approve");
    await openReview("New page: What is Claude Duet?");
    expect(screen.queryByText(/JSON\. Checked before sending/)).toBeNull();
    const title = screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement;
    expect(title.value).toBe("What is Claude Duet?");
    const content = screen.getByRole("textbox", { name: "Content" }) as HTMLTextAreaElement;
    expect(content.value).toMatch(/^Claude Duet is a way of working/);
    await userEvent.clear(title);
    await userEvent.type(title, "Claude Duet in short");

    // The raw arguments wait under Details, with the edit in place.
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText(/"title": "Claude Duet in short"/)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(approve).toHaveBeenCalledWith("notion-act", {
      pages: [{ properties: { title: "Claude Duet in short" }, content: content.value }],
    });
  });

  it("disables the button while in flight, so a double click approves once", async () => {
    let finish: (a: Action) => void = () => undefined;
    const { api } = await renderApp({}, (mock) => {
      mock.actions.approve = vi.fn(() => new Promise<Action>((resolve) => (finish = resolve)));
    });
    await openReview("#482 Add retry with backoff to webhook delivery");
    const button = screen.getByRole("button", { name: "Send" });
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
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("retries a failed action back to proposed", async () => {
    const { api } = await renderApp({}, (mock) => mock.outcomes.set("a1", "failed"));
    const retry = vi.spyOn(api.actions, "retry");
    await openReview("#482 Add retry with backoff to webhook delivery");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findAllByText(/403 Forbidden/)).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledWith("a1");
    expect(await screen.findByRole("button", { name: "Send" })).toBeTruthy();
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
