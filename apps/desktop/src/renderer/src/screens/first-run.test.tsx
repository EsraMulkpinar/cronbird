// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "../test/render.js";

describe("first run", () => {
  it("chooses a provider, then creates from one sentence with an inline connect", async () => {
    const { api } = await renderApp({ onboardingDone: false }, (api) => {
      void api.settings.update({ defaultProvider: "openai-api" });
    });
    const update = vi.spyOn(api.settings, "update");
    const enable = vi.spyOn(api.integrations, "enableReadTools");
    const save = vi.spyOn(api.automations, "save");

    // Step A: the default provider is not ready; one click picks a CLI.
    expect(await screen.findByRole("heading", { name: "Choose your AI" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use Codex" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Enter an OpenAI key" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Use Claude" }));
    expect(update).toHaveBeenCalledWith({ defaultProvider: "claude-cli" });

    // Step B: one box, with examples from the templates.
    expect(await screen.findByRole("heading", { name: "What should I do?" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Morning summary" })).toBeTruthy();
    const box = screen.getByRole("textbox", { name: "Ask the assistant" });
    await userEvent.type(box, "every Friday 5pm summarize my unanswered Linear mentions{Enter}");

    const card = (await screen.findByText("Linear mentions")).closest(".chat-card") as HTMLElement;
    await userEvent.click(within(card).getByRole("button", { name: "Connect Linear" }));
    await userEvent.click(within(card).getByRole("button", { name: "Sign in with Linear" }));

    // Connected: the read tools it will use, named after the tools themselves; nothing on yet.
    expect(await within(card).findByText("You will let it read:")).toBeTruthy();
    expect(within(card).getByText("List items")).toBeTruthy();
    expect(within(card).getByText("Get item")).toBeTruthy();
    expect(within(card).queryByText("Add comment")).toBeNull();
    const linear = (await api.integrations.list()).find((v) => v.integration.id === "linear");
    expect(linear?.integration.tools.every((t) => t.class === "blocked")).toBe(true);
    expect(save).not.toHaveBeenCalled();

    await userEvent.click(within(card).getByRole("button", { name: "Allow and create" }));
    expect(enable).toHaveBeenCalledWith("linear", ["list_items", "get_item"]);
    expect(save.mock.lastCall?.[0]).toMatchObject({
      name: "Linear mentions",
      enabled: true,
      readTools: [
        { integrationId: "linear", tool: "list_items" },
        { integrationId: "linear", tool: "get_item" },
      ],
      actionTools: [],
    });
    const after = (await api.integrations.list()).find((v) => v.integration.id === "linear");
    expect(after?.integration.tools.map((t) => [t.name, t.class])).toEqual([
      ["list_items", "read"],
      ["get_item", "read"],
      ["add_comment", "blocked"],
    ]);

    // Then a test run, then the inbox.
    expect(await screen.findByRole("heading", { name: "Created." })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try it now" }));
    expect(
      await screen.findByText("Checked your open pull requests: one is waiting for your review."),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Go to inbox" }));
    expect(update).toHaveBeenCalledWith({ onboardingDone: true });
    expect((await screen.findByRole("tab", { name: /^Inbox/ })).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("goes straight to the chat when a provider is ready, and keeps the old setup a link away", async () => {
    await renderApp({ onboardingDone: false });
    expect(await screen.findByRole("heading", { name: "What should I do?" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Choose your AI" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Set up step by step" }));
    expect(await screen.findByText("Nothing is sent without your approval.")).toBeTruthy();
  });

  it("links to the install steps when no AI is found", async () => {
    const { api } = await renderApp({ onboardingDone: false }, (api) => {
      void api.settings.update({ defaultProvider: "claude-cli" });
      api.providers.status = async () => [
        { kind: "claude-cli", status: { state: "missing", hint: "Install Claude Code." } },
        { kind: "codex-cli", status: { state: "missing", hint: "Install Codex." } },
        { kind: "openai-api", status: { state: "needs-setup", hint: "Add a key." } },
      ];
    });
    await userEvent.click(await screen.findByRole("button", { name: "Open the install steps" }));
    expect(api.opened).toEqual([expect.stringMatching(/docs\/providers\.md$/)]);
  });

  it("says why a CLI it found cannot be used, instead of 'not found'", async () => {
    await renderApp({ onboardingDone: false }, (api) => {
      void api.settings.update({ defaultProvider: "claude-cli" });
      api.providers.status = async () => [
        {
          kind: "claude-cli",
          status: {
            state: "unsupported",
            version: "2.0.1",
            hint: "Claude Code 2.0.1 is too old; Cronbird needs 2.1.259 or newer. Update it and try again.",
          },
        },
        { kind: "codex-cli", status: { state: "missing", hint: "Install Codex." } },
        { kind: "openai-api", status: { state: "needs-setup", hint: "Add a key." } },
      ];
    });
    expect(await screen.findByRole("heading", { name: "Choose your AI" })).toBeTruthy();
    expect(screen.getByText(/Claude Code 2\.0\.1 is too old/)).toBeTruthy();
    expect(screen.queryByText(/Neither Claude nor Codex/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Use Claude" })).toBeNull();
    expect(screen.getByRole("button", { name: "Enter an OpenAI key" })).toBeTruthy();
  });

  it("takes an OpenAI key in place of a CLI", async () => {
    const { api } = await renderApp({ onboardingDone: false }, (api) => {
      void api.settings.update({ defaultProvider: "openai-api" });
    });
    const setKey = vi.spyOn(api.providers, "setOpenAiKey");
    await userEvent.click(await screen.findByRole("button", { name: "Enter an OpenAI key" }));
    await userEvent.type(screen.getByLabelText("OpenAI API key"), "sk-test-1234567890");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(setKey).toHaveBeenCalledWith("sk-test-1234567890");
    expect(await screen.findByRole("heading", { name: "What should I do?" })).toBeTruthy();
  });
});
