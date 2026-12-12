// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "../test/render.js";

const rowOf = (title: string) => {
  const row = screen.getByText(title).closest("li");
  if (!row) throw new Error(`no row for ${title}`);
  return within(row);
};

describe("inbox", () => {
  it("renders text from the agent literally, never as HTML", async () => {
    const evil = '<img src=x onerror="window.__pwned=1">';
    await renderApp({}, (api) => {
      const get = api.inbox.get;
      api.inbox.get = async () => {
        const view = await get();
        const [first, ...rest] = view.entries;
        if (!first) throw new Error("no entries");
        const item = {
          ...first.item,
          title: evil,
          reason: "<b>bold</b>",
          body: "<script>x()</script>",
        };
        return { ...view, entries: [{ ...first, item }, ...rest] };
      };
    });
    const title = await screen.findByText(evil);
    expect(screen.getByText("<b>bold</b>")).toBeTruthy();
    expect(document.querySelector("img, b, script")).toBeNull();
    // The body is on the item's own screen.
    await userEvent.click(title.closest("button") as HTMLElement);
    // Above a proposed change the body waits behind Show more.
    await userEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await screen.findByText("<script>x()</script>")).toBeTruthy();
    expect(screen.getAllByText(evil).length).toBeGreaterThan(0);
    expect(document.querySelector("img, b, script")).toBeNull();
    expect((window as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it("opens links through openExternal and renders no outside anchors", async () => {
    const { api } = await renderApp();
    const open = vi.spyOn(api.app, "openExternal");
    const title = await screen.findByText("#482 Add retry with backoff to webhook delivery");
    await userEvent.click(title.closest("button") as HTMLElement);
    await userEvent.click(await screen.findByRole("button", { name: "acme/webhooks#482" }));
    expect(open).toHaveBeenCalledWith("https://github.com/acme/webhooks/pull/482");
    expect(document.querySelector("a[href]")).toBeNull();
  });

  it("marks an item seen with its signature", async () => {
    const { api } = await renderApp();
    const markSeen = vi.spyOn(api.inbox, "markSeen");
    await screen.findByText("#477 Bump tokenizer to 3.2");
    await userEvent.click(
      rowOf("#477 Bump tokenizer to 3.2").getByRole("button", { name: "Mark as seen" }),
    );
    expect(markSeen).toHaveBeenCalledWith("acme/parser#477", "sig-i2");
    // The row is hidden until "show seen" is on.
    await vi.waitFor(() => expect(screen.queryByText("#477 Bump tokenizer to 3.2")).toBeNull());
    await userEvent.click(screen.getByRole("switch", { name: /Show 2 seen/ }));
    expect(await screen.findByText("#477 Bump tokenizer to 3.2")).toBeTruthy();
  });

  it("shows failing automations and due undo entries in the header", async () => {
    await renderApp();
    expect(await screen.findByText("1 automation failed")).toBeTruthy();
    expect(screen.getByText("1 change to undo is due")).toBeTruthy();
    expect(screen.getByText("Turn branch protection on main back on")).toBeTruthy();
  });

  it("labels what needs a look and counts every row", async () => {
    await renderApp();
    const stale = await screen.findByText("Lee asked about rotating the staging keys");
    const view = await window.cronbird.inbox.get();
    const rows = document.querySelectorAll("ul.list > li.row").length;
    // The header number matches the rows: unseen items plus what needs a look.
    expect(screen.getByText(`${rows} waiting`)).toBeTruthy();
    expect(view.attention.length).toBe(2);
    expect(within(stale.closest("li") as HTMLElement).getByText("Needs a look")).toBeTruthy();
  });

  it("puts an old draft under the item that replaced it", async () => {
    let currentTitle = "";
    await renderApp({}, (api) => {
      const get = api.inbox.get;
      api.inbox.get = async () => {
        const view = await get();
        const [current] = view.entries;
        if (!current) throw new Error("no entries");
        currentTitle = current.item.title;
        const attention = view.attention.map((a, k) =>
          k === 0
            ? { ...a, item: { ...a.item, title: currentTitle }, replacedBy: current.item.id }
            : a,
        );
        return { ...view, attention };
      };
    });
    const oldRow = (await screen.findByText("Old draft")).closest("li") as HTMLElement;
    expect(oldRow.classList.contains("is-nested")).toBe(true);
    // Right under the current item with the same title, not among the red rows.
    const prev = oldRow.previousElementSibling as HTMLElement;
    expect(prev.querySelector(".row-title")?.textContent).toBe(currentTitle);
    expect(oldRow.classList.contains("is-fail")).toBe(false);
  });

  it("does not call an action with an unknown outcome an old draft", async () => {
    await renderApp({}, (api) => {
      const get = api.inbox.get;
      api.inbox.get = async () => {
        const view = await get();
        const [current] = view.entries;
        if (!current) throw new Error("no entries");
        const attention = view.attention.map((a) =>
          a.actions.some((x) => x.state === "unknown") ? { ...a, replacedBy: current.item.id } : a,
        );
        return { ...view, attention };
      };
    });
    const row = (await screen.findByText("#468 Thank the reviewer")).closest("li") as HTMLElement;
    expect(row.classList.contains("is-nested")).toBe(true);
    expect(within(row).getByText("Needs a look")).toBeTruthy();
    expect(within(row).queryByText("Old draft")).toBeNull();
    expect(row.classList.contains("is-fail")).toBe(true);
  });

  it("clears an unknown outcome only when the user says they checked it", async () => {
    const { api } = await renderApp();
    const markChecked = vi.spyOn(api.actions, "markChecked");
    const row = (await screen.findByText("#468 Thank the reviewer")).closest("li") as HTMLElement;
    await userEvent.click(within(row).getAllByRole("button")[0] as HTMLElement);
    await userEvent.click(await screen.findByRole("button", { name: "I checked it" }));
    expect(markChecked).toHaveBeenCalled();
    await screen.findByRole("heading", { name: "Inbox" });
    await vi.waitFor(() => expect(screen.queryByText("#468 Thank the reviewer")).toBeNull());
  });
});

describe("hand-off", () => {
  it("asks before leaving with an edited prompt", async () => {
    await renderApp();
    const row = (await screen.findByText("#477 Bump tokenizer to 3.2")).closest(
      "li",
    ) as HTMLElement;
    await userEvent.click(within(row).getByRole("button", { name: "Hand off" }));
    const prompt = (await screen.findByLabelText("Prompt")) as HTMLTextAreaElement;
    await userEvent.type(prompt, " Also add a test.");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("You have unsaved changes.")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Keep editing");
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(prompt.value).toMatch(/Also add a test\.$/);
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await userEvent.click(await screen.findByRole("button", { name: "Leave without saving" }));
    expect(await screen.findByRole("heading", { name: "Inbox" })).toBeTruthy();
  });
});
