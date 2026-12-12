// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AssistantResult, AutomationInput } from "../../../shared/api.js";
import { type MockApi, mockVersion } from "../dev/mock-api.js";
import { renderApp } from "../test/render.js";

async function openAssistant() {
  const tabs = screen.getAllByRole("tab");
  expect(tabs[0]?.textContent).toMatch(/Assistant/);
  await userEvent.click(tabs[0] as HTMLElement);
  return screen.findByRole("textbox", { name: "Ask the assistant" });
}

async function current(api: MockApi, id: string): Promise<AutomationInput> {
  const view = await api.automations.get(id);
  if (!view?.automation) throw new Error("no automation");
  const { id: _id, ...rest } = view.automation;
  return rest;
}

describe("assistant", () => {
  it("shows a plain-language diff and applies it through automations.save", async () => {
    const { api } = await renderApp();
    const now = await current(api, "my-pull-requests");
    const before = { ...now, schedule: { ...now.schedule, cron: "0 9 * * *" } };
    const after = { ...now, schedule: { ...now.schedule, cron: "0 10 * * 1" } };
    api.assistant.ask = async (): Promise<AssistantResult> => ({
      kind: "update",
      automationId: "my-pull-requests",
      before,
      after,
      version: mockVersion(now),
      summary: "Only Mondays at 10.",
      dropped: [],
      writeTools: [],
    });
    const save = vi.spyOn(api.automations, "save");
    const box = await openAssistant();
    await userEvent.type(box, "only check PRs on Mondays at 10{Enter}");

    const card = (await screen.findByText("Change “My pull requests”")).closest(
      ".chat-card",
    ) as HTMLElement;
    const rows = within(card)
      .getAllByRole("listitem")
      .map((li) => li.textContent?.replace(/\s+/g, " "));
    expect(rows).toEqual(["Time: 09:00 → 10:00", "Days: every day → Monday"]);
    expect(save).not.toHaveBeenCalled();

    await userEvent.click(within(card).getByRole("button", { name: "Apply" }));
    expect(save).toHaveBeenCalledWith(after, "my-pull-requests", mockVersion(now));
    expect(await within(card).findByText("Applied.")).toBeTruthy();
    expect((await current(api, "my-pull-requests")).schedule.cron).toBe("0 10 * * 1");
  });

  it("does not apply over a change made after the card appeared", async () => {
    const { api } = await renderApp();
    const now = await current(api, "my-pull-requests");
    const after = { ...now, schedule: { ...now.schedule, cron: "0 10 * * 1" } };
    api.assistant.ask = async (): Promise<AssistantResult> => ({
      kind: "update",
      automationId: "my-pull-requests",
      before: now,
      after,
      version: mockVersion(now),
      summary: "Only Mondays at 10.",
      dropped: [],
      writeTools: [],
    });
    const box = await openAssistant();
    await userEvent.type(box, "only check PRs on Mondays at 10{Enter}");
    const card = (await screen.findByText("Change “My pull requests”")).closest(
      ".chat-card",
    ) as HTMLElement;
    // Edited by hand (the editor, or the file) while the card is open.
    await api.automations.save({ ...now, prompt: "Edited by hand." }, "my-pull-requests");

    await userEvent.click(within(card).getByRole("button", { name: "Apply" }));
    expect(
      await within(card).findByText("This automation changed after you saw this card. Ask again."),
    ).toBeTruthy();
    expect(within(card).queryByText("Applied.")).toBeNull();
    // The card is out of date: neither Apply nor Edit is offered again.
    expect(within(card).queryByRole("button", { name: "Apply" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Edit" })).toBeNull();
    const saved = await current(api, "my-pull-requests");
    expect(saved.prompt).toBe("Edited by hand.");
    expect(saved.schedule.cron).toBe(now.schedule.cron);
  });

  it("allows the change tools a write request needs with the one click, as asks first", async () => {
    const { api } = await renderApp();
    const enableWrite = vi.spyOn(api.integrations, "enableWriteTools");
    const enableRead = vi.spyOn(api.integrations, "enableReadTools");
    const save = vi.spyOn(api.automations, "save");
    const box = await openAssistant();
    await userEvent.type(box, "review PR #482 and prepare a review comment{Enter}");

    const card = (await screen.findByText("Review PR #482")).closest(".chat-card") as HTMLElement;
    expect(within(card).getByText("Changes you will allow (it asks you first):")).toBeTruthy();
    expect(within(card).getByText("Create issue comment")).toBeTruthy();
    expect(enableWrite).not.toHaveBeenCalled();

    await userEvent.click(within(card).getByRole("button", { name: "Allow and create" }));
    expect(enableWrite).toHaveBeenCalledWith("github", ["create_issue_comment"]);
    expect(enableRead).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        actionTools: [{ integrationId: "github", tool: "create_issue_comment" }],
      }),
    );
  });

  it("turns an Off change tool on as asks first, never as read", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.automations, "save");
    const now = await current(api, "my-pull-requests");
    api.assistant.ask = async (): Promise<AssistantResult> => ({
      kind: "create",
      draft: { ...now, name: "Open an issue", actionTools: [] },
      summary: "Drafts an issue for you to approve.",
      missing: [],
      dropped: [],
      writeTools: [{ integrationId: "github", tool: "update_issue" }],
    });
    const box = await openAssistant();
    await userEvent.type(box, "open an issue{Enter}");
    const card = (await screen.findByText("Open an issue")).closest(".chat-card") as HTMLElement;
    await userEvent.click(within(card).getByRole("button", { name: "Allow and create" }));
    await vi.waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[0].actionTools).toEqual([
      { integrationId: "github", tool: "update_issue" },
    ]);
    const github = (await api.integrations.list()).find((v) => v.integration.id === "github");
    const tool = github?.integration.tools.find((t) => t.name === "update_issue");
    expect(tool?.class).toBe("write");
    expect(tool?.reviewedHash).toBe(tool?.hash);
  });

  it("keeps the conversation after following a link and coming back", async () => {
    await renderApp();
    await openAssistant();
    await userEvent.click(
      await screen.findByRole("button", { name: "What's waiting for me today?" }),
    );
    expect(await screen.findByText(/items are waiting for you/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "#482 Add retry with backoff to webhook delivery" }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Back" }));
    expect(await screen.findByText(/items are waiting for you/)).toBeTruthy();
    await userEvent.click(screen.getAllByRole("tab")[1] as HTMLElement);
    await userEvent.click(screen.getAllByRole("tab")[0] as HTMLElement);
    expect(await screen.findByText(/items are waiting for you/)).toBeTruthy();
  });

  it("opens the editor prefilled with the change, unsaved", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.automations, "save");
    const box = await openAssistant();
    await userEvent.type(box, "only Mondays at 10{Enter}");
    const card = (await screen.findByText("Change “My pull requests”")).closest(
      ".chat-card",
    ) as HTMLElement;
    await userEvent.click(within(card).getByRole("button", { name: "Edit" }));
    expect(await screen.findByRole("heading", { name: "Edit automation" })).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it("asks in the app before deleting", async () => {
    const { api } = await renderApp();
    const remove = vi.spyOn(api.automations, "remove");
    const box = await openAssistant();
    await userEvent.type(box, "delete my pull requests{Enter}");
    const card = (await screen.findByText("My pull requests", { selector: ".chat-card-title" }))
      .parentElement as HTMLElement;
    await userEvent.click(within(card).getByRole("button", { name: "Delete" }));
    expect(within(card).getByText("Delete it and its history?")).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(remove).not.toHaveBeenCalled();

    await userEvent.click(within(card).getByRole("button", { name: "Delete" }));
    await userEvent.click(within(card).getByRole("button", { name: "Yes, delete" }));
    expect(remove).toHaveBeenCalledWith("my-pull-requests");
    expect(await within(card).findByText("Deleted.")).toBeTruthy();
  });

  it("pauses with one click", async () => {
    const { api } = await renderApp();
    const setEnabled = vi.spyOn(api.automations, "setEnabled");
    const box = await openAssistant();
    await userEvent.type(box, "pause my pull requests{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "Pause" }));
    expect(setEnabled).toHaveBeenCalledWith("my-pull-requests", false);
    expect(await screen.findByText("Paused.")).toBeTruthy();
  });

  it("answers about the user's day with links to real items", async () => {
    const { api } = await renderApp();
    const ask = vi.spyOn(api.assistant, "ask");
    await openAssistant();
    await userEvent.click(
      await screen.findByRole("button", { name: "What's waiting for me today?" }),
    );
    expect(ask).toHaveBeenCalledWith([{ role: "user", text: "What's waiting for me today?" }]);
    expect(await screen.findByText(/items are waiting for you/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "#482 Add retry with backoff to webhook delivery" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "#482 Add retry with backoff to webhook delivery",
      }),
    ).toBeTruthy();
  });
});
