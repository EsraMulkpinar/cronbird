// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "../test/render.js";

async function openAssistant() {
  await userEvent.click(screen.getByRole("tab", { name: /^Assistant/ }));
  return screen.findByRole("textbox", { name: "Ask the assistant" });
}

describe("describe it", () => {
  it("asks, then drafts, and saves only on Create", async () => {
    const { api } = await renderApp();
    const ask = vi.spyOn(api.assistant, "ask");
    const save = vi.spyOn(api.automations, "save");
    const box = await openAssistant();

    await userEvent.type(box, "look at comments on my PRs{Enter}");
    expect(await screen.findByText(/When should it run\?/)).toBeTruthy();
    expect(ask).toHaveBeenLastCalledWith([{ role: "user", text: "look at comments on my PRs" }]);

    await userEvent.type(box, "weekdays at 9{Enter}");
    expect(await screen.findByText("New PR comments")).toBeTruthy();
    expect(screen.getByText(/Weekdays at 09:00/)).toBeTruthy();
    expect(screen.getByText(/GitHub/)).toBeTruthy();
    // The question went back as the assistant's turn.
    expect(ask.mock.lastCall?.[0]).toMatchObject([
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
    // The sidebar shows where the page belongs, not the Assistant it came from.
    expect(screen.getByRole("tab", { name: /^Automations/ }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByRole("tab", { name: /^Assistant/ }).getAttribute("aria-selected")).toBe(
      "false",
    );
    // Back in the conversation, the card links to the new automation.
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("button", { name: "Open automation" })).toBeTruthy();
  });

  it("offers to connect a missing integration from the catalog", async () => {
    await renderApp();
    const box = await openAssistant();
    await userEvent.type(box, "every Friday 5pm summarize my unanswered Linear mentions{Enter}");
    expect(await screen.findByText("Linear isn't connected.")).toBeTruthy();
    expect(screen.getByText(/saved off until it has an app to read/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Connect Linear" }));
    expect(screen.getByRole("button", { name: "Sign in with Linear" })).toBeTruthy();
  });

  it("opens the editor with the draft, unsaved", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.automations, "save");
    const box = await openAssistant();
    await userEvent.type(box, "every morning at 9 check my PRs{Enter}");
    const card = (await screen.findByText("New PR comments")).closest(".chat-card") as HTMLElement;
    await userEvent.click(within(card).getByRole("button", { name: "Edit" }));
    expect(await screen.findByRole("heading", { name: "New automation" })).toBeTruthy();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("New PR comments");
    expect(save).not.toHaveBeenCalled();
  });

  it("offers provider setup when none is ready", async () => {
    await renderApp({}, (api) => {
      api.assistant.ask = async () => ({ kind: "no-provider" });
    });
    const box = await openAssistant();
    await userEvent.type(box, "check my PRs at 9{Enter}");
    expect(await screen.findByText("Set up an AI provider first.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Set up" }));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
  });
});
