// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "../test/render.js";

const open = async () => {
  await userEvent.click(screen.getByRole("tab", { name: /^Automations/ }));
  await userEvent.click(await screen.findByRole("button", { name: "Choose a project" }));
  return screen.findByRole("dialog", { name: "Where should coding work start?" });
};

describe("project palette", () => {
  it("filters as you type and picks with the keyboard", async () => {
    const { api } = await renderApp();
    const choose = vi.spyOn(api.projects, "choose");
    const dialog = within(await open());
    expect(dialog.getAllByRole("option")).toHaveLength(5);
    await userEvent.keyboard("web");
    // Two projects match; the commands stay.
    expect(dialog.getAllByRole("option")).toHaveLength(4);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(choose).toHaveBeenCalledWith("/Users/me/code/webhooks");
    expect(await screen.findByRole("button", { name: "webhooks" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes with Escape without choosing", async () => {
    const { api } = await renderApp();
    const choose = vi.spyOn(api.projects, "choose");
    await open();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(choose).not.toHaveBeenCalled();
  });

  it("adds a folder and chooses it", async () => {
    await renderApp();
    const dialog = within(await open());
    await userEvent.click(dialog.getByRole("option", { name: /Add a folder/ }));
    expect(await screen.findByRole("button", { name: "docs" })).toBeTruthy();
  });
});
