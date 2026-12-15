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
    // The body is inside the open row.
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

  it("finishes an item with its signature, and undoes it", async () => {
    const { api } = await renderApp();
    const mark = vi.spyOn(api.inbox, "mark");
    await screen.findByText("#477 Bump tokenizer to 3.2");
    await userEvent.click(
      rowOf("#477 Bump tokenizer to 3.2").getByRole("button", { name: /^Mark .* as done$/ }),
    );
    expect(mark).toHaveBeenCalledWith("acme/parser#477", "sig-i2", "done");
    // It waits in the closed Done group.
    await vi.waitFor(() => expect(screen.queryByText("#477 Bump tokenizer to 3.2")).toBeNull());
    expect(screen.getByRole("button", { name: "2 done" })).toBeTruthy();
    // Focus moved to another row, not to nowhere.
    expect(document.activeElement?.className).toContain("row-main");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("#477 Bump tokenizer to 3.2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("puts an item off until tomorrow and deletes one, without touching its draft", async () => {
    const { api } = await renderApp();
    const approve = vi.spyOn(api.actions, "approve");
    const title = "Dana asked when the 2.4 release goes out";
    await screen.findByText(title);
    await userEvent.click(rowOf(title).getByRole("button", { name: "Remind me tomorrow" }));
    const group = await screen.findByRole("region", { name: "Tomorrow" });
    expect(within(group).getByText(title)).toBeTruthy();
    await userEvent.click(rowOf(title).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(screen.queryByText(title)).toBeNull());
    expect(screen.getByText("Deleted from Cronbird")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText(title)).toBeTruthy();
    expect(approve).not.toHaveBeenCalled();
  });

  it("keeps an edited draft when the row is closed and opened again", async () => {
    await renderApp();
    const title = await screen.findByText("#482 Add retry with backoff to webhook delivery");
    const head = title.closest("button") as HTMLElement;
    await userEvent.click(head);
    const body = screen.getByRole("textbox", { name: "Body" }) as HTMLTextAreaElement;
    await userEvent.clear(body);
    await userEvent.type(body, "My own words.");
    await userEvent.click(head);
    expect(screen.queryByRole("textbox", { name: "Body" })).toBeNull();
    await userEvent.click(head);
    expect((screen.getByRole("textbox", { name: "Body" }) as HTMLTextAreaElement).value).toBe(
      "My own words.",
    );
  });

  it("gives a failed automation and a due undo their own rows with one button", async () => {
    await renderApp();
    const also = within(await screen.findByRole("region", { name: "Also" }));
    expect(also.getByText("Broken builds could not run")).toBeTruthy();
    expect(also.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(also.getByText("Turn branch protection on main back on")).toBeTruthy();
    await userEvent.click(also.getByRole("button", { name: "I changed it back" }));
    await vi.waitFor(() =>
      expect(screen.queryByText("Turn branch protection on main back on")).toBeNull(),
    );
  });

  it("takes a failed run off the list, with undo", async () => {
    await renderApp();
    const title = "Broken builds could not run";
    await screen.findByText(title);
    await userEvent.click(screen.getByRole("button", { name: "Remove from the list" }));
    await vi.waitFor(() => expect(screen.queryByText(title)).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText(title)).toBeTruthy();
  });

  it("shows what was sent and where, apart from items marked done", async () => {
    await renderApp();
    const title = "#482 Add retry with backoff to webhook delivery";
    const row = (await screen.findByText(title)).closest("li") as HTMLElement;
    await userEvent.click(row.querySelector(".row-main") as HTMLElement);
    expect(within(row).getByText("GitHub · acme/webhooks #482")).toBeTruthy();
    await userEvent.click(within(row).getByRole("button", { name: "Send" }));
    expect(await within(row).findByText("Sent.")).toBeTruthy();
    expect(within(row).getByText(/I'll make the retry budget per endpoint/)).toBeTruthy();
    await vi.waitFor(() =>
      expect(within(row).queryByRole("button", { name: /Mark “/ })).toBeNull(),
    );
    expect(within(row).queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("labels what needs a look and counts every row", async () => {
    await renderApp();
    const stale = await screen.findByText("Lee asked about rotating the staging keys");
    const view = await window.cronbird.inbox.get();
    const rows = document.querySelectorAll('[aria-label="Today"] > ul.list > li.row').length;
    // The header number matches the rows: unseen items plus what needs a look.
    expect(screen.getByText(`${rows} waiting`)).toBeTruthy();
    expect(view.attention.length).toBe(2);
    expect(
      within(stale.closest("li") as HTMLElement).getByText("Not sent: something changed there"),
    ).toBeTruthy();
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
    expect(within(row).getByText("May have been sent, check it")).toBeTruthy();
    expect(within(row).queryByText("Old draft")).toBeNull();
    expect(row.classList.contains("is-fail")).toBe(true);
  });

  it("clears an unknown outcome only when the user says they checked it", async () => {
    const { api } = await renderApp();
    const markChecked = vi.spyOn(api.actions, "markChecked");
    const row = (await screen.findByText("#468 Thank the reviewer")).closest("li") as HTMLElement;
    await userEvent.click(row.querySelector(".row-main") as HTMLElement);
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
    await userEvent.click(row.querySelector(".row-main") as HTMLElement);
    // It is failing, so handing it to a coding agent is the next step.
    await userEvent.click(within(row).getByRole("button", { name: "Give to a coding agent" }));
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
