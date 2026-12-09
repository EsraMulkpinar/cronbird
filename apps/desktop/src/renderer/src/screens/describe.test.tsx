// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "../test/render.js";

async function openAutomations() {
  await userEvent.click(screen.getByRole("tab", { name: /^Automations/ }));
  return screen.findByRole("textbox", { name: "Describe an automation" });
}

describe("describe it", () => {
  it("asks, then drafts, and saves only on Create", async () => {
    const { api } = await renderApp();
    const draftFromChat = vi.spyOn(api.automations, "draftFromChat");
    const save = vi.spyOn(api.automations, "save");
    const box = await openAutomations();

    await userEvent.type(box, "look at comments on my PRs{Enter}");
    expect(await screen.findByText(/When should it run\?/)).toBeTruthy();
    expect(draftFromChat).toHaveBeenLastCalledWith([
      { role: "user", text: "look at comments on my PRs" },
    ]);

    await userEvent.type(box, "weekdays at 9{Enter}");
    expect(await screen.findByText("New PR comments")).toBeTruthy();
    expect(screen.getByText(/Weekdays at 09:00/)).toBeTruthy();
    expect(screen.getByText(/GitHub/)).toBeTruthy();
    // The question went back as the assistant's turn.
    expect(draftFromChat.mock.lastCall?.[0]).toMatchObject([
      { role: "user" },
      { role: "assistant", text: expect.stringMatching(/When should it run/) },
      { role: "user", text: "weekdays at 9" },
    ]);
    expect(save).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.lastCall?.[0]).toMatchObject({
      name: "New PR comments",
      schedule: { cron: "0 9 * * 1-5" },
      actionTools: [],
    });
    // The new automation's page, where "Try it now" waits.
    expect(await screen.findByRole("heading", { name: "New PR comments" })).toBeTruthy();
  });

  it("points to the catalog when an integration is missing", async () => {
    await renderApp();
    const box = await openAutomations();
    await userEvent.type(box, "every Friday 5pm summarize my unanswered Linear mentions{Enter}");
    expect(await screen.findByText("Linear isn't connected.")).toBeTruthy();
    expect(screen.getByText(/saved off until it has a read tool/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(screen.queryByRole("textbox", { name: "Describe an automation" })).toBeNull();
  });

  it("opens the editor with the draft, unsaved", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.automations, "save");
    const box = await openAutomations();
    await userEvent.type(box, "every morning at 9 check my PRs{Enter}");
    const card = (await screen.findByText("New PR comments")).closest(".chat-card") as HTMLElement;
    await userEvent.click(within(card).getByRole("button", { name: "Edit" }));
    expect(await screen.findByRole("heading", { name: "New automation" })).toBeTruthy();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("New PR comments");
    expect(save).not.toHaveBeenCalled();
  });

  it("offers provider setup when none is ready", async () => {
    await renderApp({}, (api) => {
      api.automations.draftFromChat = async () => ({ kind: "no-provider" });
    });
    const box = await openAutomations();
    await userEvent.type(box, "check my PRs at 9{Enter}");
    expect(await screen.findByText("Set up an AI provider first.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Set up" }));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
  });
});
