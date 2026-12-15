// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { IntegrationView } from "../../../shared/api.js";
import { renderApp } from "../test/render.js";

async function openTab(name: string) {
  await userEvent.click(screen.getByRole("tab", { name: new RegExp(`^${name}`) }));
}

describe("automation editor", () => {
  async function openBlankEditor() {
    await openTab("Automations");
    await userEvent.click(await screen.findByRole("button", { name: "New automation" }));
    await userEvent.click(await screen.findByRole("button", { name: "Use the full form" }));
    await screen.findByRole("heading", { name: "New automation" });
  }

  it("needs a read tool before an enabled automation can be saved", async () => {
    await renderApp();
    await openBlankEditor();
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    // A blank automation starts with the few reviewed read tools ticked.
    const read = screen.getByRole("group", { name: "Tools it can read" });
    const chips = within(read).getAllByRole("button", { name: /^Remove / });
    expect(chips.length).toBeGreaterThan(0);
    expect(save.disabled).toBe(false);
    for (const x of chips) await userEvent.click(x);
    expect(save.disabled).toBe(true);
    expect(screen.getAllByText(/Pick at least one tool it can read/).length).toBeGreaterThan(0);
    // Turning off the schedule (under More options) allows saving without one.
    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    await userEvent.click(screen.getByRole("switch", { name: "Run on its schedule" }));
    expect(save.disabled).toBe(false);
  });

  it("shows friendly errors next to the fields", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.automations, "save");
    await openBlankEditor();
    const read = within(screen.getByRole("group", { name: "Tools it can read" }));
    expect(read.getByRole("button", { name: "Remove Search pull requests" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(save).not.toHaveBeenCalled();
    expect(await screen.findByText("Some fields need a fix before saving.")).toBeTruthy();
    const name = screen.getByLabelText("Name");
    expect(name.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText("Give the automation a name.")).toBeTruthy();
    expect(screen.getByText("Write what the AI should look for.")).toBeTruthy();

    // Errors the main process returns land next to their fields too.
    await userEvent.type(name, "Mine");
    await userEvent.type(screen.getByLabelText("What to look for"), "Look.");
    save.mockResolvedValueOnce({ ok: false, errors: ["limits.maxItems: Too big: expected <=100"] });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Most findings per run must be a number of zero or more."),
    ).toBeTruthy();
    expect(screen.queryByText(/Too big/)).toBeNull();
  });

  it("previews the schedule and shows a schedule error", async () => {
    const { api } = await renderApp();
    const preview = vi.spyOn(api.automations, "previewSchedule");
    await openBlankEditor();
    const box = (await screen.findByText(/^Next runs \(.+\)$/)).parentElement as HTMLElement;
    await vi.waitFor(() => expect(within(box).getAllByRole("listitem")).toHaveLength(3));
    expect(preview).toHaveBeenLastCalledWith("0 9 * * 1-5", expect.any(String));

    // Raw cron waits under Advanced; it starts from the schedule chosen above.
    await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
    const cron = screen.getByLabelText("Cron expression") as HTMLInputElement;
    expect(cron.value).toBe("0 9 * * 1-5");
    await userEvent.clear(cron);
    await userEvent.type(cron, "every day");
    await vi.waitFor(() =>
      expect(within(box).getByText(/This schedule is not valid/)).toBeTruthy(),
    );
    expect((screen.getByLabelText("Repeat") as HTMLSelectElement).value).toBe("custom");
  });

  it("runs a window past midnight and offers only reachable last runs", async () => {
    const { api } = await renderApp();
    const preview = vi.spyOn(api.automations, "previewSchedule");
    await openBlankEditor();
    await userEvent.selectOptions(screen.getByLabelText("Repeat"), "hours");
    await userEvent.selectOptions(screen.getByLabelText("How often"), "2");
    // A 24-hour list, whatever the system's clock format.
    await userEvent.selectOptions(screen.getByLabelText("First run"), "22:00");
    const last = screen.getByLabelText("Last run") as HTMLSelectElement;
    const options = [...last.options].map((o) => o.textContent);
    expect(options).toContain("06:00 (next day)");
    expect(options).not.toContain("05:00 (next day)");
    await userEvent.selectOptions(last, "6");
    await userEvent.selectOptions(screen.getByLabelText("Days"), "*");
    await vi.waitFor(() =>
      expect(preview).toHaveBeenLastCalledWith("0 22,0,2,4,6 * * *", expect.any(String)),
    );
  });

  it("picks days of the week without cron", async () => {
    const { api } = await renderApp();
    const preview = vi.spyOn(api.automations, "previewSchedule");
    await openBlankEditor();
    await userEvent.selectOptions(screen.getByLabelText("Repeat"), "days");
    // Weekdays are ticked; take Tuesday and Thursday off.
    await userEvent.click(screen.getByRole("checkbox", { name: "Tuesday" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Thursday" }));
    await vi.waitFor(() =>
      expect(preview).toHaveBeenLastCalledWith("0 9 * * 1,3,5", expect.any(String)),
    );
  });

  it("offers only tools that are on, of the right class, as chips and a picker", async () => {
    const { api } = await renderApp();
    const enableRead = vi.spyOn(api.integrations, "enableReadTools");
    await openBlankEditor();
    const read = within(screen.getByRole("group", { name: "Tools it can read" }));
    // No long list and no integration prefix: chips, then "Add a tool".
    expect(read.queryByRole("checkbox")).toBeNull();
    expect(read.queryByText(/GitHub ·/)).toBeNull();
    await userEvent.click(read.getByRole("button", { name: "Add a tool" }));
    // Every read tool that is on is already a chip; write and off tools are never offered.
    expect(read.getByText("No other tools are on.")).toBeTruthy();
    expect(read.queryByText("Create issue comment")).toBeNull();
    expect(read.queryByText("Merge pull request")).toBeNull();
    await userEvent.click(read.getByRole("button", { name: "Remove Get pull request" }));
    await userEvent.click(read.getByRole("button", { name: "Get pull request" }));
    expect(read.getByRole("button", { name: "Remove Get pull request" })).toBeTruthy();

    // Off read tools: one line per integration that turns on only the read-only ones.
    expect(read.getByText(/GitHub: 5 read tools are off/)).toBeTruthy();
    await userEvent.click(read.getByRole("button", { name: "Turn on" }));
    expect(enableRead.mock.calls[0]?.[0]).toBe("github");
    expect(enableRead.mock.calls[0]?.[1]).toHaveLength(5);
    expect(enableRead.mock.calls[0]?.[1]).not.toContain("merge_pull_request");

    // Suggesting changes waits behind its own question.
    expect(screen.queryByRole("group", { name: "Drafts it can prepare" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Should it prepare drafts?" }));
    const write = within(screen.getByRole("group", { name: "Drafts it can prepare" }));
    await userEvent.click(write.getByRole("button", { name: "Add a tool" }));
    expect(write.getByRole("button", { name: "Create issue comment" })).toBeTruthy();
    // Changed since review, or a read tool: not offered for changes.
    expect(write.queryByText("Add labels")).toBeNull();
    expect(write.queryByText("Search pull requests")).toBeNull();
    expect(write.queryByText(/read tool/)).toBeNull();
  });
});

describe("new automation wizard", () => {
  async function openWizard() {
    await openTab("Automations");
    await userEvent.click(await screen.findByRole("button", { name: "New automation" }));
    await screen.findByRole("heading", { name: "What should it do?" });
  }
  const next = () => userEvent.click(screen.getByRole("button", { name: "Next" }));

  it("saves a template in four steps, one question each", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.automations, "save");
    await openWizard();
    expect(screen.getByText("1/4")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^Unanswered mentions/ }));
    // Where: the template's tools on the integration it names.
    expect(await screen.findByRole("heading", { name: "Where should it look?" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Team chat", pressed: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove Search mentions" })).toBeTruthy();
    await next();
    expect(screen.getByRole("heading", { name: "How often?" })).toBeTruthy();
    await next();
    expect(screen.getByRole("heading", { name: "Summary" })).toBeTruthy();
    // Suggesting changes waits behind its own question.
    expect(screen.queryByRole("group", { name: "Drafts it can prepare" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Unanswered mentions",
        readTools: [
          { integrationId: "chat", tool: "search_mentions" },
          { integrationId: "chat", tool: "get_thread" },
        ],
        actionTools: [{ integrationId: "chat", tool: "post_reply" }],
      }),
    );
    expect(await screen.findByRole("heading", { name: "Unanswered mentions" })).toBeTruthy();
  });

  it("asks for a name and what to look for when written by hand", async () => {
    await renderApp();
    await openWizard();
    const nextButton = screen.getByRole("button", { name: "Next" }) as HTMLButtonElement;
    expect(nextButton.disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: /^I'll write it myself/ }));
    await next();
    expect(screen.getByText("Give the automation a name.")).toBeTruthy();
    expect(screen.getByText("Write what the AI should look for.")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Name"), "Mine");
    await userEvent.type(screen.getByLabelText("What to look for"), "Look.");
    await next();
    // Nothing picked yet: at least one read tool before going on.
    expect(await screen.findByRole("heading", { name: "Where should it look?" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "GitHub", pressed: false }));
    expect(screen.getAllByRole("button", { name: /^Remove / }).length).toBeGreaterThan(0);
    await next();
    expect(screen.getByRole("heading", { name: "How often?" })).toBeTruthy();
  });

  it("turns a schedule choice into its cron and shows the next runs", async () => {
    const { api } = await renderApp();
    const preview = vi.spyOn(api.automations, "previewSchedule");
    const save = vi.spyOn(api.automations, "save");
    const dryRun = vi.spyOn(api.automations, "dryRun");
    await openWizard();
    await userEvent.click(screen.getByRole("button", { name: /^Unanswered mentions/ }));
    await next();
    await userEvent.click(screen.getByRole("button", { name: "Once a week" }));
    await userEvent.selectOptions(screen.getByLabelText("Day"), "5");
    await vi.waitFor(() =>
      expect(preview).toHaveBeenLastCalledWith("0 9 * * 5", expect.any(String)),
    );
    expect(await screen.findByText(/^Next: /)).toBeTruthy();
    await next();
    await userEvent.click(screen.getByRole("button", { name: "Save and try now" }));
    expect(save.mock.calls[0]?.[0].schedule.cron).toBe("0 9 * * 5");
    await vi.waitFor(() => expect(dryRun).toHaveBeenCalled());
    // The test says what it was, and leads on to the automation.
    expect(await screen.findByText(/^Test: nothing was sent/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Open automation" }));
    expect(await screen.findByRole("heading", { name: "Unanswered mentions" })).toBeTruthy();
  });

  it("keeps the chat in the Assistant, not above the automations", async () => {
    await renderApp();
    await openTab("Automations");
    expect(await screen.findByRole("button", { name: "New automation" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await openTab("Assistant");
    expect(await screen.findByRole("heading", { name: "What should I do?" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Ask the assistant" })).toBeTruthy();
  });

  it("lists ready templates first", async () => {
    await renderApp();
    await openWizard();
    const tags = [...document.querySelectorAll(".wizard-card-tag")].map((e) => e.textContent ?? "");
    const firstNotReady = tags.findIndex((l) => l.startsWith("Needs"));
    const lastReady = tags.lastIndexOf("Ready to use");
    expect(lastReady).toBeGreaterThanOrEqual(0);
    if (firstNotReady >= 0) expect(lastReady).toBeLessThan(firstNotReady);
  });
});

describe("tool classification", () => {
  it("calls classify for a class change and for re-confirming a changed tool", async () => {
    const { api } = await renderApp();
    const classify = vi.spyOn(api.integrations, "classify");
    await openTab("Apps");
    await userEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
    // Changed tools are never hidden: the banner opens their group.
    await userEvent.click(await screen.findByRole("button", { name: "Show" }));

    const changed = (await screen.findByTitle("add_labels")).closest("li") as HTMLElement;
    expect(within(changed).getByText("Add labels")).toBeTruthy();
    expect(within(changed).getByRole("img", { name: "Changed" })).toBeTruthy();
    await userEvent.click(
      within(changed).getByRole("button", { name: "Turn back on (Asks first)" }),
    );
    expect(classify).toHaveBeenCalledWith("github", "add_labels", "write");
    await vi.waitFor(() =>
      expect(within(changed).queryByRole("img", { name: "Changed" })).toBeNull(),
    );

    const merge = screen.getByTitle("merge_pull_request").closest("li") as HTMLElement;
    // The 3-way choice sits in the details; each choice explains itself in a tooltip.
    await userEvent.click(within(merge).getByRole("button", { name: "Merge pull request" }));
    expect(within(merge).getByText("Read").getAttribute("title")).toBe("Used to look things up.");
    await userEvent.click(within(merge).getByRole("radio", { name: "Read" }));
    expect(classify).toHaveBeenCalledWith("github", "merge_pull_request", "read");
  });

  it("turns tools on and off with a switch, by group, or only the read ones", async () => {
    const { api } = await renderApp();
    const setOn = vi.spyOn(api.integrations, "setToolOn");
    const setAll = vi.spyOn(api.integrations, "setAllToolsOn");
    const enableRead = vi.spyOn(api.integrations, "enableReadTools");
    await openTab("Apps");
    await userEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
    // Turning on every write tool is no top-level click.
    expect(screen.queryByRole("button", { name: "Turn all on" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: /^Makes changes/ }));
    const merge = screen.getByTitle("merge_pull_request").closest("li") as HTMLElement;
    const sw = within(merge).getByRole("switch");
    const wasOn = sw.getAttribute("aria-checked") === "true";
    await userEvent.click(sw);
    expect(setOn).toHaveBeenCalledWith("github", "merge_pull_request", !wasOn);
    await userEvent.click(screen.getByRole("button", { name: "Turn all off" }));
    expect(setAll).toHaveBeenCalledWith("github", false);
    await vi.waitFor(() =>
      expect(
        screen.getAllByRole("switch").every((s) => s.getAttribute("aria-checked") === "false"),
      ).toBe(true),
    );
    // The recommended action turns on read-only tools and nothing else.
    await userEvent.click(screen.getByRole("button", { name: "Turn on read tools (8)" }));
    expect(enableRead.mock.calls[0]?.[1]).toHaveLength(8);
    expect(enableRead.mock.calls[0]?.[1]).not.toContain("merge_pull_request");
    await vi.waitFor(() =>
      expect(screen.queryByRole("button", { name: /Turn on read tools/ })).toBeNull(),
    );
    expect(within(merge).getByRole("switch").getAttribute("aria-checked")).toBe("false");
    // Inside "Makes changes", Turn all on makes them ask first.
    await userEvent.click(screen.getByRole("button", { name: "Turn all on" }));
    await vi.waitFor(() => expect(within(merge).getByText("Asks first")).toBeTruthy());
  });

  it("validates allowed host patterns", async () => {
    const { api } = await renderApp();
    const setHosts = vi.spyOn(api.integrations, "setAllowedHosts");
    await openTab("Apps");
    await userEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
    // Sites and Remove wait under Advanced.
    expect(screen.queryByLabelText("Add a site")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove app" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Advanced" }));
    const input = await screen.findByLabelText("Add a site");
    await userEvent.type(input, "https://evil.example/path");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText(/is not a site like example.com/)).toBeTruthy();
    expect(setHosts).not.toHaveBeenCalled();
    await userEvent.clear(input);
    await userEvent.type(input, "*.githubusercontent.com");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(setHosts).toHaveBeenCalledWith("github", ["github.com", "*.githubusercontent.com"]);
  });
});

describe("integration add", () => {
  async function openAdd() {
    await openTab("Apps");
    await userEvent.click(await screen.findByRole("button", { name: "Connect an app" }));
  }

  it("shows the catalog and connects a tool with one sign-in", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.integrations, "save");
    const authorize = vi.spyOn(api.integrations, "authorize");
    await openAdd();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search apps" }), "issues");
    expect(screen.queryByRole("button", { name: /^Stripe/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^Linear/ }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Linear");
    expect(screen.queryByLabelText("Address (URL)")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Sign in with Linear" }));
    await vi.waitFor(() => expect(authorize).toHaveBeenCalledWith("linear"));
    expect(save.mock.calls[0]?.[0]).toEqual({
      id: "linear",
      name: "Linear",
      transport: { type: "http", url: "https://mcp.linear.app/mcp" },
      allowedLinkHosts: ["linear.app"],
      isNew: true,
    });
    // Signed in: on to the tools, every one Off.
    expect(await screen.findByRole("heading", { name: "Linear" })).toBeTruthy();
    for (const group of await screen.findAllByRole("button", { name: /^(Reads|Makes changes)/ })) {
      await userEvent.click(group);
    }
    const switches = await screen.findAllByRole("switch");
    expect(switches.every((s) => s.getAttribute("aria-checked") === "false")).toBe(true);
  });

  it("shows Slack's redirect URL and scopes to paste, and none for Gmail", async () => {
    await renderApp();
    await openAdd();
    await userEvent.click(screen.getByRole("button", { name: /^Slack/ }));
    expect(await screen.findByRole("button", { name: "Slack's guide" })).toBeTruthy();
    expect((screen.getByLabelText("Redirect URL") as HTMLInputElement).value).toBe(
      "http://localhost:47321/callback",
    );
    expect((screen.getByLabelText("Scopes") as HTMLInputElement).value).toContain("chat:write");
    expect(screen.getByRole("button", { name: "Sign in with Slack" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /All apps/ }));
    await userEvent.click(await screen.findByRole("button", { name: /^Gmail/ }));
    await screen.findByRole("button", { name: "Google's guide" });
    expect(screen.queryByLabelText("Redirect URL")).toBeNull();
  });

  it("connects Gmail with the user's own Google client", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.integrations, "save");
    const authorize = vi.spyOn(api.integrations, "authorize");
    await openAdd();
    await userEvent.click(screen.getByRole("button", { name: /^Gmail/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Google's guide" }));
    expect(api.opened).toEqual([
      "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server",
    ]);
    const signIn = screen.getByRole("button", { name: "Sign in with Google" }) as HTMLButtonElement;
    expect(signIn.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText("Client ID"), "123-abc.apps.googleusercontent.com");
    expect(signIn.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText("Client secret"), "GOCSPX-secret");
    expect(signIn.disabled).toBe(false);
    await userEvent.click(signIn);
    await vi.waitFor(() => expect(authorize).toHaveBeenCalledWith("gmail"));
    expect(save.mock.calls[0]?.[0]).toEqual({
      id: "gmail",
      name: "Gmail",
      transport: {
        type: "http",
        url: "https://gmailmcp.googleapis.com/mcp/v1",
        oauthClient: {
          clientId: "123-abc.apps.googleusercontent.com",
          clientSecret: "GOCSPX-secret",
        },
      },
      allowedLinkHosts: ["mail.google.com"],
      isNew: true,
    });
    // Signed in: the tools are all Off, sends and drafts among the ones that ask first.
    expect(await screen.findByRole("heading", { name: "Gmail" })).toBeTruthy();
    for (const group of await screen.findAllByRole("button", { name: /^(Reads|Makes changes)/ })) {
      await userEvent.click(group);
    }
    const switches = await screen.findAllByRole("switch");
    expect(switches.every((s) => s.getAttribute("aria-checked") === "false")).toBe(true);
  });

  it("waits calmly, can be cancelled, and offers Try again", async () => {
    const { api } = await renderApp();
    api.signIn.ms = 60_000;
    await openAdd();
    await userEvent.click(screen.getByRole("button", { name: /^Notion/ }));
    await userEvent.click(screen.getByRole("button", { name: "Sign in with Notion" }));
    expect(await screen.findByText("Waiting for your browser…")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Sign-in cancelled.")).toBeTruthy();
    api.signIn.ms = 1;
    api.signIn.outcome = "timeout";
    await userEvent.click(screen.getByRole("button", { name: "Sign in with Notion" }));
    expect(
      await screen.findByText("No answer from the browser. It may have been closed."),
    ).toBeTruthy();
    api.signIn.outcome = "error";
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Couldn't sign in.")).toBeTruthy();
    api.signIn.outcome = "ok";
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Notion" })).toBeTruthy();
  });

  it("removes what it created when you leave before signing in", async () => {
    const { api } = await renderApp();
    const remove = vi.spyOn(api.integrations, "remove");
    api.signIn.outcome = "denied";
    await openAdd();
    await userEvent.click(screen.getByRole("button", { name: /^Sentry/ }));
    await userEvent.click(screen.getByRole("button", { name: "Sign in with Sentry" }));
    expect(await screen.findByText("Access was not granted.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "All apps" }));
    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith("sentry"));
  });

  it("signs in to GitHub with a code, or with the GitHub CLI", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.integrations, "save");
    api.signIn.ms = 60_000;
    await openAdd();
    await userEvent.click(screen.getByRole("button", { name: /^GitHub/ }));
    expect(await screen.findByRole("button", { name: "Use my GitHub CLI sign-in" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Sign in with GitHub" }));
    expect(await screen.findByText("WDJB-MJHT")).toBeTruthy();
    expect(save.mock.calls[0]?.[0].transport).toEqual({
      type: "http",
      url: "https://api.githubcopilot.com/mcp/",
      auth: "github-device",
    });
    await userEvent.click(screen.getByRole("button", { name: "Copy code and open GitHub" }));
    expect(api.opened).toContain("https://github.com/login/device");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Sign-in cancelled.")).toBeTruthy();
    api.signIn.ms = 1;
    await userEvent.click(screen.getByRole("button", { name: "Use my GitHub CLI sign-in" }));
    expect(await screen.findByRole("heading", { name: "GitHub" })).toBeTruthy();
    expect(save.mock.calls.at(-1)?.[0].transport).toMatchObject({ auth: "gh-cli" });
  });

  it("signs in to Gmail with one click when the build has a Google client", async () => {
    const { api } = await renderApp();
    api.signIn.builtIn = ["Google"];
    const save = vi.spyOn(api.integrations, "save");
    const authorize = vi.spyOn(api.integrations, "authorize");
    await openAdd();
    await userEvent.click(screen.getByRole("button", { name: /^Gmail/ }));
    const signIn = await screen.findByRole("button", { name: "Sign in with Google" });
    expect(screen.queryByLabelText("Client ID")).toBeNull();
    expect((signIn as HTMLButtonElement).disabled).toBe(false);
    // The user's own client stays one link away.
    await userEvent.click(screen.getByRole("button", { name: "Use my own Google client" }));
    expect(screen.getByLabelText("Client ID")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Back to the one-click sign-in" }));
    expect(screen.queryByLabelText("Client ID")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
    await vi.waitFor(() => expect(authorize).toHaveBeenCalledWith("gmail"));
    expect(save.mock.calls[0]?.[0].transport).toEqual({
      type: "http",
      url: "https://gmailmcp.googleapis.com/mcp/v1",
      oauthClient: { builtIn: true },
    });
  });

  it("hides GitHub sign-ins that are not available and keeps the token form", async () => {
    const { api } = await renderApp();
    api.signIn.github = { deviceFlow: false, cli: false };
    const save = vi.spyOn(api.integrations, "save");
    await openAdd();
    await userEvent.click(screen.getByRole("button", { name: /^GitHub/ }));
    expect(await screen.findByLabelText("GitHub token")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in with GitHub" })).toBeNull();
    await userEvent.type(screen.getByLabelText("GitHub token"), "github_pat_x");
    await userEvent.click(screen.getByRole("button", { name: "Save and connect" }));
    await vi.waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      transport: { secretHeaders: { Authorization: "Bearer github_pat_x" } },
    });
  });

  it("gives a name without Latin letters a readable id", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.integrations, "save");
    await openAdd();
    await userEvent.click(screen.getByRole("button", { name: /^Another app/ }));
    await userEvent.type(screen.getByLabelText("Name"), "!!!");
    await userEvent.type(screen.getByLabelText("Command"), "wiki-mcp");
    await userEvent.click(screen.getByRole("button", { name: "Save and connect" }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: "integration" }));
  });
});

describe("apps list and catalog", () => {
  it("checks unknown apps on open, tells twins apart, and opens an app already added", async () => {
    const { api } = await renderApp({ heavy: true });
    const refresh = vi.spyOn(api.integrations, "refresh");
    const save = vi.spyOn(api.integrations, "save");
    await openTab("Apps");
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledWith("github-2"));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("github-2")).toBeTruthy();
    expect(screen.queryByText(/Not checked/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Connect an app" }));
    const github = await screen.findByRole("button", { name: /^GitHub.*Added/ });
    expect(github.querySelector("svg.brand-mark")).toBeTruthy();
    await userEvent.click(github);
    expect(await screen.findByRole("heading", { name: "GitHub" })).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });
});

describe("sign in again", () => {
  it("offers Sign in again in the list and signs in from the detail", async () => {
    const { api } = await renderApp();
    const authorize = vi.spyOn(api.integrations, "authorize");
    await openTab("Apps");
    await userEvent.click(await screen.findByRole("button", { name: "Sign in again" }));
    await vi.waitFor(() => expect(authorize).toHaveBeenCalledWith("tracker"));
    expect(await screen.findByRole("heading", { name: "Issue tracker" })).toBeTruthy();
    await vi.waitFor(() => expect(screen.queryByText("Sign-in expired.")).toBeNull());
  });
});

describe("inbox sign-in", () => {
  it("names an integration in use whose sign-in expired", async () => {
    const { api } = await renderApp();
    const view = (await api.integrations.list()).find((v) => v.integration.id === "chat");
    if (!view) throw new Error("no chat");
    const expired: IntegrationView = {
      ...view,
      connection: { state: "needs-auth" },
      integration: { ...view.integration, transport: { type: "http", url: "https://x.example" } },
    };
    vi.spyOn(api.integrations, "list").mockResolvedValue([expired]);
    await openTab("Apps");
    await openTab("Inbox");
    expect(await screen.findByText("Sign-in expired.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeTruthy();
  });
});

describe("integration edit", () => {
  async function openEdit() {
    await openTab("Apps");
    await userEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByRole("heading", { name: "Edit GitHub" });
  }

  it("prefills the form and saves an update without isNew", async () => {
    const { api } = await renderApp();
    const save = vi.spyOn(api.integrations, "save");
    await openEdit();
    await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
    const id = screen.getByLabelText("Short id") as HTMLInputElement;
    expect(id.value).toBe("github");
    expect(id.readOnly).toBe(true);
    expect((screen.getByLabelText("Command") as HTMLInputElement).value).toBe("npx");
    expect((screen.getByLabelText("Name of variable 1") as HTMLInputElement).value).toBe(
      "GITHUB_TOKEN",
    );
    const name = screen.getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "GitHub work");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await vi.waitFor(() => expect(save).toHaveBeenCalled());
    const input = save.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      id: "github",
      name: "GitHub work",
      transport: { type: "stdio", command: "npx", secretEnv: { GITHUB_TOKEN: "" } },
    });
    expect(input).not.toHaveProperty("isNew");
    expect(await screen.findByRole("heading", { name: "GitHub work" })).toBeTruthy();
  });

  it("asks before Escape throws away typed changes", async () => {
    await renderApp();
    await openEdit();
    const name = screen.getByLabelText("Name") as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, "GitHub work");
    // Escape from a radio button goes Back, which must ask first.
    screen.getByRole("radio", { name: /^On this computer/ }).focus();
    await userEvent.keyboard("{Escape}");
    expect(await screen.findByText("You have unsaved changes.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("GitHub work");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await userEvent.click(await screen.findByRole("button", { name: "Leave without saving" }));
    expect(await screen.findByRole("heading", { name: "GitHub" })).toBeTruthy();
  });

  it("leaves without asking when nothing changed", async () => {
    await renderApp();
    await openEdit();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: "GitHub" })).toBeTruthy();
    expect(screen.queryByText("You have unsaved changes.")).toBeNull();
  });

  it("asks for secrets again when the server changes", async () => {
    await renderApp();
    await openEdit();
    const command = screen.getByLabelText("Command");
    await userEvent.clear(command);
    await userEvent.type(command, "github-mcp");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      await screen.findByText("The server changed, so enter the value of GITHUB_TOKEN again."),
    ).toBeTruthy();
  });
});

describe("editor guards", () => {
  it("focuses the first invalid field on Save", async () => {
    await renderApp();
    await openTab("Automations");
    await userEvent.click(await screen.findByRole("button", { name: "New automation" }));
    await userEvent.click(await screen.findByRole("button", { name: "Use the full form" }));
    await screen.findByRole("heading", { name: "New automation" });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Name")));
    // Fixing the field clears its error.
    await userEvent.type(screen.getByLabelText("Name"), "Mine");
    expect(screen.queryByText("Give the automation a name.")).toBeNull();
  });

  it("asks before leaving with unsaved changes", async () => {
    await renderApp();
    await openTab("Automations");
    await userEvent.click(await screen.findByRole("button", { name: "New automation" }));
    await userEvent.click(await screen.findByRole("button", { name: "Use the full form" }));
    await screen.findByRole("heading", { name: "New automation" });
    await userEvent.type(screen.getByLabelText("Name"), "Draft");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("You have unsaved changes.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Draft");
    await userEvent.click(screen.getByRole("tab", { name: /^Inbox/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Leave without saving" }));
    expect(await screen.findByRole("heading", { name: "Inbox" })).toBeTruthy();
  });

  it("goes back with Escape", async () => {
    await renderApp();
    await openTab("Apps");
    await userEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
    await screen.findByRole("heading", { name: "GitHub" });
    await userEvent.keyboard("{Escape}");
    const heading = await screen.findByRole("heading", { name: "Apps" });
    expect(document.activeElement).toBe(heading);
  });
});

describe("run screen", () => {
  it("names the automation and sums up repeated notes", async () => {
    await renderApp();
    await openTab("Runs");
    const row = (await screen.findAllByRole("button", { name: /My pull requests/ }))[0];
    if (!row) throw new Error("no run row");
    await userEvent.click(row);
    expect(await screen.findByRole("heading", { name: "Run of My pull requests" })).toBeTruthy();
    // It went fine: where it looked, but no reads one by one and no log.
    expect(screen.getByText("Looked at GitHub")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Technical details" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Notes from this run" }));
    const notes = (await screen.findAllByRole("note", { name: "Notes from this run" })).at(-1);
    if (!notes) throw new Error("no notes");
    expect(
      within(notes).getByText("6 links were dropped because their host is not allowed."),
    ).toBeTruthy();
    expect(within(notes).queryByText(/ci\.example\.org\/build\/1$/)).toBeNull();
    await userEvent.click(within(notes).getByRole("button", { name: "Show details" }));
    expect(within(notes).getByText(/ci\.example\.org\/build\/1$/)).toBeTruthy();
  });

  it("keeps the log of a failed run behind Technical details", async () => {
    await renderApp();
    await openTab("Runs");
    await userEvent.click(await screen.findByRole("button", { name: /Broken builds/ }));
    expect(await screen.findByText("The run could not finish")).toBeTruthy();
    expect(screen.queryByText(/at run \(cli\.js/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Technical details" }));
    expect(screen.getByText(/at run \(cli\.js/)).toBeTruthy();
  });

  it("never folds dropped suggested changes into a summary", async () => {
    await renderApp();
    await openTab("Runs");
    const row = (await screen.findAllByRole("button", { name: /My pull requests/ }))[0];
    if (!row) throw new Error("no run row");
    await userEvent.click(row);
    const notes = await screen.findByRole("note", { name: "Notes from this run" });
    expect(within(notes).getByText(/^2 drafts were dropped/)).toBeTruthy();
    // Visible without opening anything.
    expect(
      within(notes).getByText(/action tool github\/merge_pull_request is not allowed/),
    ).toBeTruthy();
    expect(
      within(notes).getByText(/precondition github\/get_pull_request was not read/),
    ).toBeTruthy();
    expect(within(notes).queryByText(/more note/)).toBeNull();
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
    // Another AI is ready, so the key field waits under "Add another AI".
    expect(screen.queryByLabelText("OpenAI API key")).toBeNull();
    await userEvent.click(await screen.findByText("Add another AI"));
    const input = await screen.findByLabelText("OpenAI API key");
    await userEvent.type(input, "sk-secret");
    await userEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(setKey).toHaveBeenCalledWith("sk-secret");
    expect(await screen.findByText("A key is stored in your keychain.")).toBeTruthy();
    expect(screen.queryByDisplayValue("sk-secret")).toBeNull();
  });
});

describe("onboarding", () => {
  const stepByStep = () =>
    userEvent.click(screen.getByRole("button", { name: "Set up step by step" }));

  it("can be completed against the mock", async () => {
    const { api } = await renderApp({ onboardingDone: false });
    await stepByStep();
    const update = vi.spyOn(api.settings, "update");
    const next = () =>
      userEvent.click(screen.getByRole("button", { name: /^(Next|Get started)$/ }));

    expect(screen.getByText("Nothing is sent without your approval.")).toBeTruthy();
    await next();
    expect(await screen.findByText("Claude")).toBeTruthy();
    await next();

    await userEvent.click(screen.getByRole("button", { name: /^Another app/ }));
    await userEvent.type(screen.getByLabelText("Name"), "Wiki");
    await userEvent.type(screen.getByLabelText("Command"), "wiki-mcp");
    await userEvent.click(screen.getByRole("button", { name: "Save and connect" }));

    await userEvent.click(await screen.findByRole("button", { name: /^Reads/ }));
    const tool = (await screen.findByTitle("list_items")).closest("li") as HTMLElement;
    expect(within(tool).getByRole("img", { name: "New" })).toBeTruthy();
    // A new tool stays Off until the user turns it on; read-only tools turn on as Read.
    const sw = within(tool).getByRole("switch", { name: "Allow List items" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(sw);
    expect(await within(tool).findByText("Read")).toBeTruthy();
    await vi.waitFor(() => expect(within(tool).queryByRole("img", { name: "New" })).toBeNull());
    await next();

    const template = (await screen.findByText("Morning summary")).closest("li") as HTMLElement;
    await userEvent.click(within(template).getByRole("button", { name: "Use" }));
    // Save sits in the onboarding footer, next to Back.
    await userEvent.click(await screen.findByRole("button", { name: "Save and continue" }));

    await userEvent.click(await screen.findByRole("button", { name: "Try it now" }));
    expect(
      await screen.findByText("Checked your open pull requests: one is waiting for your review."),
    ).toBeTruthy();
    expect(screen.getByText("#491 Speed up the export job")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(update).toHaveBeenCalledWith({ onboardingDone: true });
    expect(await screen.findByRole("tablist")).toBeTruthy();
  });

  it("edits the integration it just added when going back", async () => {
    const { api } = await renderApp({ onboardingDone: false });
    await stepByStep();
    const save = vi.spyOn(api.integrations, "save");
    const next = () =>
      userEvent.click(screen.getByRole("button", { name: /^(Next|Get started)$/ }));
    await next();
    await screen.findByText("Claude");
    await next();
    await userEvent.click(screen.getByRole("button", { name: /^Another app/ }));
    await userEvent.type(screen.getByLabelText("Name"), "Sohbet Çatı");
    await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect((screen.getByLabelText("Short id") as HTMLInputElement).value).toBe("sohbet-cati");
    await userEvent.type(screen.getByLabelText("Command"), "chat-mcp");
    await userEvent.click(screen.getByRole("button", { name: "Save and connect" }));
    await screen.findByRole("heading", { name: "What may the AI do?" });
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(((await screen.findByLabelText("Name")) as HTMLInputElement).value).toBe("Sohbet Çatı");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]?.[0]).not.toHaveProperty("isNew");
    expect(await screen.findByRole("heading", { name: "What may the AI do?" })).toBeTruthy();
  });

  it("can be skipped", async () => {
    const { api } = await renderApp({ onboardingDone: false });
    const update = vi.spyOn(api.settings, "update");
    await userEvent.click(screen.getByRole("button", { name: "Skip setup" }));
    expect(update).toHaveBeenCalledWith({ onboardingDone: true });
    expect(await screen.findByRole("tablist")).toBeTruthy();
  });
});

describe("next steps", () => {
  it("puts the fix for a failed run on a button", async () => {
    const { api } = await renderApp();
    const runNow = vi.spyOn(api.automations, "runNow");
    await openTab("Runs");
    await userEvent.click(await screen.findByRole("button", { name: /^Broken builds/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(runNow).toHaveBeenCalled();
  });

  it("words a failed run plainly, names tools, and keeps Try it now in view", async () => {
    const { api } = await renderApp();
    const dryRun = vi.spyOn(api.automations, "dryRun");
    await openTab("Automations");
    await userEvent.click(await screen.findByText("Broken builds"));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/usage limit or is busy/)).toBeTruthy();
    // The provider's own words wait under Details.
    expect(within(alert).queryByText(/exited with code 1/)).toBeNull();
    await userEvent.click(within(alert).getByRole("button", { name: "Details" }));
    expect(within(alert).getByText(/exited with code 1/)).toBeTruthy();
    expect(screen.getByText("Add labels")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try it now" }));
    expect(dryRun).toHaveBeenCalled();
  });

  it("shows the Assistant's examples in the app's language", async () => {
    await renderApp({}, (api) => {
      void api.settings.update({ language: "tr" });
    });
    await openTab("Asistan");
    expect(await screen.findByRole("button", { name: "Yanıtlanmamış bahsetmeler" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unanswered mentions" })).toBeNull();
  });

  it("offers Try it now right after a new automation is saved", async () => {
    const { api } = await renderApp();
    const dryRun = vi.spyOn(api.automations, "dryRun");
    await openTab("Automations");
    await userEvent.click(await screen.findByRole("button", { name: "New automation" }));
    await userEvent.click(await screen.findByRole("button", { name: "Use the full form" }));
    await userEvent.type(await screen.findByLabelText("Name"), "Mine");
    await userEvent.type(screen.getByLabelText("What to look for"), "Look.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "Mine" })).toBeTruthy();
    // One primary button on the page: the safe test run.
    const tryNow = await screen.findByRole("button", { name: "Try it now" });
    expect(document.querySelectorAll(".btn-primary")).toHaveLength(1);
    await userEvent.click(tryNow);
    expect(dryRun).toHaveBeenCalled();
  });

  it("only offers an AI that is set up as the default", async () => {
    await renderApp();
    await openTab("Settings");
    const select = (await screen.findByLabelText("Which AI")) as HTMLSelectElement;
    await vi.waitFor(() => {
      const openai = [...select.options].find((o) => o.value === "openai-api");
      expect(openai?.disabled).toBe(true);
      expect(openai?.textContent).toMatch(/needs setup/);
    });
  });
});
