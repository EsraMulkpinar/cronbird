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
});
