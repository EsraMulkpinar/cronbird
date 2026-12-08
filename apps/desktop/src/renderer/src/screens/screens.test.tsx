// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "../test/render.js";

async function openTab(name: string) {
  await userEvent.click(screen.getByRole("tab", { name: new RegExp(`^${name}`) }));
}

describe("automation editor", () => {
  async function openBlankEditor() {
    await openTab("Automations");
    await userEvent.click(await screen.findByRole("button", { name: "New automation" }));
    await userEvent.click(await screen.findByRole("button", { name: "Create blank" }));
    await screen.findByRole("heading", { name: "New automation" });
  }

  it("needs a read tool before an enabled automation can be saved", async () => {
    await renderApp();
    await openBlankEditor();
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getAllByText(/Choose at least one read tool/).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("switch", { name: "Run on its schedule" }));
    expect(save.disabled).toBe(false);
  });

  it("shows friendly errors next to the fields", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.automations, "save");
    await openBlankEditor();
    const read = within(screen.getByRole("group", { name: "Read tools" }));
    await userEvent.click(read.getByText("GitHub / search_pull_requests"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(save).not.toHaveBeenCalled();
    expect(await screen.findByText("Some fields need a fix before saving.")).toBeTruthy();
    const name = screen.getByLabelText("Name");
    expect(name.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText("Give the automation a name.")).toBeTruthy();
    expect(screen.getByText("Write what the agent should look for.")).toBeTruthy();

    // Errors the main process returns land next to their fields too.
    await userEvent.type(name, "Mine");
    await userEvent.type(screen.getByLabelText("Prompt"), "Look.");
    save.mockResolvedValueOnce({ ok: false, errors: ["limits.maxItems: Too big: expected <=100"] });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Max items must be a number of zero or more.")).toBeTruthy();
    expect(screen.queryByText(/Too big/)).toBeNull();
  });

  it("previews the schedule and shows a schedule error", async () => {
    const { api } = await renderApp();
    const preview = vi.spyOn(api.automations, "previewSchedule");
    await openBlankEditor();
    const box = (await screen.findByText(/^Next runs \(.+\)$/)).parentElement as HTMLElement;
    await vi.waitFor(() => expect(within(box).getAllByRole("listitem")).toHaveLength(3));
    expect(preview).toHaveBeenLastCalledWith("0 9 * * 1-5", expect.any(String));

    await userEvent.selectOptions(screen.getByLabelText("Repeat"), "custom");
    const cron = screen.getByLabelText("Cron expression");
    await userEvent.clear(cron);
    await userEvent.type(cron, "every day");
    await vi.waitFor(() =>
      expect(within(box).getByText(/This schedule is not valid/)).toBeTruthy(),
    );
  });

  it("only offers reviewed tools of the right class", async () => {
    await renderApp();
    await openBlankEditor();
    const read = within(screen.getByRole("group", { name: "Read tools" }));
    const write = within(screen.getByRole("group", { name: "Action tools" }));
    const box = (scope: typeof read, label: string) =>
      scope.getByText(label).closest("label")?.querySelector("input") as HTMLInputElement;
    expect(box(read, "GitHub / search_pull_requests").disabled).toBe(false);
    expect(box(read, "GitHub / create_issue_comment").disabled).toBe(true);
    expect(box(write, "GitHub / create_issue_comment").disabled).toBe(false);
    // Changed since review: blocked for both.
    expect(box(write, "GitHub / add_labels").disabled).toBe(true);
  });

  it("saves a new automation from a template", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.automations, "save");
    await openTab("Automations");
    await userEvent.click(await screen.findByRole("button", { name: "New automation" }));
    const template = (
      await screen.findByText("Unanswered mentions", { selector: ".template-name" })
    ).closest("li") as HTMLElement;
    await userEvent.click(within(template).getByRole("button", { name: "Use" }));
    await userEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Unanswered mentions",
        readTools: [
          { integrationId: "chat", tool: "search_mentions" },
          { integrationId: "chat", tool: "get_thread" },
        ],
        actionTools: [{ integrationId: "chat", tool: "post_reply" }],
      }),
      undefined,
    );
  });
});

describe("tool classification", () => {
  it("calls classify for a class change and for re-confirming a changed tool", async () => {
    const { api } = await renderApp();
    const classify = vi.spyOn(api.integrations, "classify");
    await openTab("Integrations");
    await userEvent.click(await screen.findByRole("button", { name: /GitHub/ }));

    const changed = (await screen.findByText("add_labels")).closest("li") as HTMLElement;
    expect(within(changed).getByText("Changed since you reviewed")).toBeTruthy();
    await userEvent.click(within(changed).getByRole("button", { name: "Keep as Write" }));
    expect(classify).toHaveBeenCalledWith("github", "add_labels", "write");
    await vi.waitFor(() =>
      expect(within(changed).queryByText("Changed since you reviewed")).toBeNull(),
    );

    const merge = screen.getByText("merge_pull_request").closest("li") as HTMLElement;
    await userEvent.click(within(merge).getByRole("radio", { name: "Read" }));
    expect(classify).toHaveBeenCalledWith("github", "merge_pull_request", "read");
  });

  it("validates allowed host patterns", async () => {
    const { api } = await renderApp();
    const setHosts = vi.spyOn(api.integrations, "setAllowedHosts");
    await openTab("Integrations");
    await userEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
    const input = await screen.findByLabelText("Add host");
    await userEvent.type(input, "https://evil.example/path");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText(/is not a host like example.com/)).toBeTruthy();
    expect(setHosts).not.toHaveBeenCalled();
    await userEvent.clear(input);
    await userEvent.type(input, "*.githubusercontent.com");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(setHosts).toHaveBeenCalledWith("github", ["github.com", "*.githubusercontent.com"]);
  });
});

describe("settings", () => {
  it("switches the language without a reload", async () => {
    const { api } = await renderApp();
    const update = vi.spyOn(api.settings, "update");
    await openTab("Settings");
    await userEvent.selectOptions(await screen.findByLabelText("Language"), "tr");
    expect(update).toHaveBeenCalledWith({ language: "tr" });
    expect(await screen.findByRole("tab", { name: /Bekleyenler/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Otomasyonlar/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Ayarlar" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("tr");
  });

  it("never shows the stored OpenAI key back", async () => {
    const { api } = await renderApp();
    const setKey = vi.spyOn(api.providers, "setOpenAiKey");
    await openTab("Settings");
    const input = await screen.findByLabelText("OpenAI API key");
    await userEvent.type(input, "sk-secret");
    await userEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(setKey).toHaveBeenCalledWith("sk-secret");
    expect(await screen.findByText("A key is stored in your keychain.")).toBeTruthy();
    expect(screen.queryByDisplayValue("sk-secret")).toBeNull();
  });
});

describe("onboarding", () => {
  it("can be completed against the mock", async () => {
    const { api } = await renderApp({ onboardingDone: false });
    const update = vi.spyOn(api.settings, "update");
    const next = () =>
      userEvent.click(screen.getByRole("button", { name: /^(Next|Get started)$/ }));

    expect(
      screen.getByText("Nothing is sent on your behalf until you click Approve."),
    ).toBeTruthy();
    await next();
    expect(await screen.findByText("Claude Code CLI")).toBeTruthy();
    await next();

    await userEvent.type(screen.getByLabelText("Name"), "Wiki");
    await userEvent.type(screen.getByLabelText("Command"), "wiki-mcp");
    await userEvent.click(screen.getByRole("button", { name: "Save and connect" }));

    const tool = (await screen.findByText("list_items")).closest("li") as HTMLElement;
    expect(within(tool).getByText("New — choose a class")).toBeTruthy();
    await userEvent.click(within(tool).getByRole("radio", { name: "Read" }));
    await vi.waitFor(() => expect(within(tool).queryByText("New — choose a class")).toBeNull());
    await next();

    const template = (await screen.findByText("Morning summary")).closest("li") as HTMLElement;
    await userEvent.click(within(template).getByRole("button", { name: "Use" }));
    await userEvent.click(await screen.findByRole("button", { name: "Save" }));

    await userEvent.click(await screen.findByRole("button", { name: "Start dry run" }));
    expect(await screen.findByText("Dry run: nothing was added to the inbox.")).toBeTruthy();
    expect(screen.getByText("#491 Speed up the export job")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(update).toHaveBeenCalledWith({ onboardingDone: true });
    expect(await screen.findByRole("tablist")).toBeTruthy();
  });

  it("can be skipped", async () => {
    const { api } = await renderApp({ onboardingDone: false });
    const update = vi.spyOn(api.settings, "update");
    await userEvent.click(screen.getByRole("button", { name: "Skip setup" }));
    expect(update).toHaveBeenCalledWith({ onboardingDone: true });
    expect(await screen.findByRole("tablist")).toBeTruthy();
  });
});
