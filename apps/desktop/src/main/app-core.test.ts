import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Action,
  type CompleteRequest,
  type CompleteResult,
  classifyTool,
  DEFAULT_LIMITS,
  type Integration,
  type Runner,
  reconcileTools,
} from "@cronbird/core";
import { Store } from "@cronbird/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomationInput } from "../shared/api.js";
import { AppCore, type AppCoreDeps } from "./app-core.js";
import { AutomationRepo } from "./automation-repo.js";
import { Handoff } from "./handoff.js";
import { RunService } from "./run-service.js";
import { Scheduler } from "./scheduler.js";
import { type Cipher, SecretStore } from "./secrets.js";

const cipher: Cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s).reverse(),
  decryptString: (b) => Buffer.from(b).reverse().toString(),
  backend: () => "keychain",
};

const [readTool, writeTool] = reconcileTools(
  [],
  [
    { name: "read_thread", description: "Read", inputSchema: {} },
    { name: "post", description: "Post", inputSchema: {} },
  ],
);
const chat: Integration = {
  id: "chat",
  name: "Chat",
  transport: { type: "http", url: "https://mcp.example.com/mcp" },
  tools: [classifyTool(readTool as never, "read"), classifyTool(writeTool as never, "write")],
  allowedLinkHosts: ["chat.example.com"],
  createdAt: "2026-01-01T00:00:00Z",
};

const input: AutomationInput = {
  name: "Mentions",
  description: "",
  enabled: true,
  provider: "claude-cli",
  model: "",
  schedule: { cron: "0 9 * * 1-5", timeZone: "UTC", catchUpMinutes: 60 },
  readTools: [{ integrationId: "chat", tool: "read_thread" }],
  actionTools: [{ integrationId: "chat", tool: "post" }],
  limits: DEFAULT_LIMITS,
  language: "en",
  prompt: "Find mentions.",
};

let dir: string;
let store: Store;
let core: AppCore;
let deps: AppCoreDeps;
let executed: Action[];
/** Answers the fake provider gives to text-only calls, in order. */
let answers: CompleteResult[];
let asked: CompleteRequest[];
let providerReady: boolean;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cronbird-core-"));
  store = new Store(":memory:");
  store.saveIntegration(chat);
  executed = [];
  answers = [];
  asked = [];
  providerReady = true;
  const repo = new AutomationRepo(join(dir, "automations"));
  const runner: Runner = {
    kind: "claude-cli",
    detect: async () =>
      providerReady
        ? { state: "ready", version: "2.1.0" }
        : { state: "needs-setup", hint: "Sign in." },
    run: async () => ({ ok: true, logTail: "" }),
    complete: async (request) => {
      asked.push(request);
      return answers.shift() ?? { ok: false, reason: "error", error: "no answer" };
    },
  };
  const scheduler = new Scheduler({
    automations: () => [],
    lastDueAt: (id) => store.lastDueAt(id),
    setLastDueAt: (id, at) => store.setLastDueAt(id, at),
    isRunning: () => false,
    paused: () => false,
    start: () => {},
    now: () => new Date(),
  });
  const runs = new RunService({
    store,
    gateway: { openSession: () => ({}) as never },
    runnerFor: () => runner,
    integrations: () => store.listIntegrations(),
    changed: () => {},
  });
  deps = {
    store,
    repo,
    runs,
    scheduler,
    secrets: new SecretStore(join(dir, "secrets.json"), cipher),
    upstream: {
      listTools: async () => [{ name: "read_thread", description: "Read", inputSchema: {} }],
      authorize: async () => {},
      status: () => ({ state: "unknown" }),
      disconnect: async () => {},
    },
    github: {
      clientId: () => "client-1",
      cli: { available: async () => false, token: async () => "unused" },
      fetch: async (url) => {
        const body = url.endsWith("/device/code")
          ? { device_code: "dev", user_code: "ABCD-1234", expires_in: 900, interval: 0.001 }
          : { access_token: "gho_token", token_type: "bearer", scope: "repo" };
        return new Response(JSON.stringify(body));
      },
    },
    execute: async (action) => {
      executed.push(action);
      return { ...action, state: "done" };
    },
    runnerFor: () => runner,
    templates: () => [],
    handoff: new Handoff({ env: {}, writeClipboard: () => {}, find: async () => null }),
    chooseFolder: async () => null,
    updater: {
      state: () => ({ state: "idle" }),
      check: async () => ({ state: "none" }),
      install: () => {},
      setEnabled: vi.fn(),
    },
    info: { version: "0.1.0", platform: "darwin", dataDir: dir },
    openPath: async () => {},
    openExternal: vi.fn(async () => {}),
    setLaunchAtLogin: vi.fn(),
    changed: () => {},
  };
  core = new AppCore(deps);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function proposeAction(
  automationId: string,
  extra: { trigger?: "schedule" | "dry-run"; precondition?: Action["precondition"] } = {},
): Action {
  const runId = "run-1";
  store.startRun({
    id: runId,
    automationId,
    trigger: extra.trigger ?? "schedule",
    provider: "claude-cli",
    startedAt: "2026-01-01T09:00:00Z",
  });
  const action: Action = {
    id: "act-1",
    itemId: "item-1",
    runId,
    label: "Reply",
    tool: { integrationId: "chat", tool: "post" },
    args: { thread: "T1", text: "draft" },
    editable: ["text"],
    state: "proposed",
    createdAt: "2026-01-01T09:00:00Z",
    ...(extra.precondition ? { precondition: extra.precondition } : {}),
  };
  store.saveRunItems(
    runId,
    automationId,
    [
      {
        item: {
          id: "item-1",
          automationId,
          runId,
          subject: "chat:T1",
          title: "t",
          reason: "r",
          body: "",
          tone: "wait",
          links: [],
          signature: "s",
          createdAt: "2026-01-01T09:00:00Z",
        },
        actions: [action],
      },
    ],
    false,
  );
  return action;
}

describe("automations", () => {
  it("saves through the file format and lists with tool problems", async () => {
    const result = await core.automations.save(input);
    expect(result).toEqual({ ok: true, id: "mentions" });
    const [view] = await core.automations.list();
    expect(view?.toolProblems).toEqual([]);
    expect(view?.nextDueAt).not.toBeNull();
  });

  it("refuses an enabled automation without read tools", async () => {
    const result = await core.automations.save({ ...input, readTools: [] });
    expect(result).toMatchObject({ ok: false, errors: [expect.stringMatching(/^readTools:/)] });
    const off = await core.automations.save({ ...input, readTools: [], enabled: false });
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    // The list toggle cannot turn it on either.
    await expect(core.automations.setEnabled(off.id, true)).rejects.toThrow(/read tool/);
  });

  it("returns validation errors from the file schema", async () => {
    const result = await core.automations.save({
      ...input,
      limits: { ...input.limits, maxItems: 0 },
    });
    expect(result.ok).toBe(false);
  });

  it("previews schedules", async () => {
    expect((await core.automations.previewSchedule("0 9 * * *", "UTC")).next).toHaveLength(3);
    expect((await core.automations.previewSchedule("0 9 * * *", "Bad/Zone")).ok).toBe(false);
  });
});

describe("inbox marks", () => {
  it("takes deleted items out of the view and leaves their draft unsent", async () => {
    await core.automations.save(input);
    proposeAction("mentions");
    const [entry] = (await core.inbox.get()).entries;
    if (!entry) throw new Error("no entry");
    const { subject, signature } = entry.item;

    await core.inbox.mark(subject, signature, "tomorrow");
    const [later] = (await core.inbox.get()).entries;
    expect(later).toMatchObject({ seen: true, mark: "later" });
    expect(new Date(later?.until ?? "").getHours()).toBe(9);

    await core.inbox.mark(subject, signature, "deleted");
    expect((await core.inbox.get()).entries).toEqual([]);
    await core.inbox.unmark(subject);
    expect((await core.inbox.get()).entries).toHaveLength(1);
    expect(store.getAction("act-1")?.state).toBe("proposed");
    expect(executed).toHaveLength(0);

    await expect(core.inbox.mark(subject, signature, "x" as never)).rejects.toThrow(/Unknown/);
  });
});

describe("failed runs in the inbox", () => {
  const fail = (id: string, at: string) => {
    store.startRun({
      id,
      automationId: "mentions",
      trigger: "manual",
      provider: "claude-cli",
      startedAt: at,
    });
    store.finishRun(id, {
      status: "failed",
      finishedAt: at,
      error: "boom",
      warnings: [],
      logTail: "",
    });
  };

  it("hides one failure, not the next one", async () => {
    await core.automations.save(input);
    const failing = async () => (await core.inbox.get()).failing.length;
    fail("f1", "2026-01-01T09:00:00.000Z");
    expect(await failing()).toBe(1);
    await core.inbox.hideFailure("mentions", true);
    expect(await failing()).toBe(0);
    await core.inbox.hideFailure("mentions", false);
    expect(await failing()).toBe(1);
    await core.inbox.hideFailure("mentions", true);
    fail("f2", "2026-01-01T10:00:00.000Z");
    expect(await failing()).toBe(1);
  });
});

describe("projects", () => {
  it("uses the shared project until an automation has its own, and drops one that is gone", async () => {
    await core.automations.save(input);
    proposeAction("mentions");
    const root = realpathSync(dir);
    for (const name of ["api", "web"]) mkdirSync(join(root, name, ".git"), { recursive: true });
    deps.chooseFolder = async () => root;
    const [api, web] = [join(root, "api"), join(root, "web")];
    const repoPath = async () => (await core.handoff.draft("item-1")).repoPath;

    expect((await core.projects.add()).added).toEqual([api, web]);
    expect(await repoPath()).toBeNull();
    await core.projects.choose(api);
    expect(await repoPath()).toBe(api);
    await core.projects.choose(web, "mentions");
    expect(await repoPath()).toBe(web);
    await core.projects.choose(null, "mentions");
    expect(await repoPath()).toBeNull();
    await core.projects.followDefault("mentions");
    expect(await repoPath()).toBe(api);

    await expect(core.projects.choose(join(root, "other"))).rejects.toThrow(/not a git/);
    rmSync(api, { recursive: true });
    expect((await core.projects.get()).projects.map((p) => p.name)).toEqual(["web"]);
    expect(await repoPath()).toBeNull();
  });

  it("adds nothing when the folder has no repository or the user cancels", async () => {
    deps.chooseFolder = async () => dir;
    expect((await core.projects.add()).error).toMatch(/No git repository/);
    deps.chooseFolder = async () => null;
    expect(await core.projects.add()).toEqual({ added: [] });
    expect((await core.projects.get()).projects).toEqual([]);
  });
});

describe("approving actions", () => {
  it("passes only editable fields to the executor", async () => {
    await core.automations.save(input);
    proposeAction("mentions");
    await core.actions.approve("act-1", { text: "final" });
    expect(executed).toHaveLength(1);
    expect(store.inbox()[0]?.seen).toBe(true);
    await expect(core.actions.approve("act-1", { thread: "T2" })).rejects.toThrow(
      /cannot be edited/,
    );
  });

  it("keeps the type of an edited value", async () => {
    await core.automations.save(input);
    proposeAction("mentions");
    await expect(core.actions.approve("act-1", { text: 42 })).rejects.toThrow(/must stay text\./);
    expect(executed).toEqual([]);
  });

  it("refuses when the automation no longer lists the tool as an action", async () => {
    await core.automations.save({ ...input, actionTools: [] });
    proposeAction("mentions");
    await expect(core.actions.approve("act-1", {})).rejects.toThrow(/no longer an action tool/);
    expect(executed).toEqual([]);
  });

  it("refuses when the tool is no longer classified write", async () => {
    await core.automations.save(input);
    proposeAction("mentions");
    await core.integrations.classify("chat", "post", "blocked");
    await expect(core.actions.approve("act-1", {})).rejects.toThrow(
      /not classified as a write tool/,
    );
  });

  it("refuses when the precondition tool is no longer an allowed read tool", async () => {
    await core.automations.save(input);
    proposeAction("mentions", {
      precondition: {
        tool: { integrationId: "chat", tool: "read_thread" },
        args: { thread: "T1" },
        signature: "x",
      },
    });
    await core.integrations.classify("chat", "read_thread", "write");
    await expect(core.actions.approve("act-1", {})).rejects.toThrow(/no longer an allowed read/);
    expect(executed).toEqual([]);
  });

  it("never sends actions proposed by a dry run", async () => {
    await core.automations.save(input);
    proposeAction("mentions", { trigger: "dry-run" });
    await expect(core.actions.approve("act-1", {})).rejects.toThrow(/dry run/);
    expect(executed).toEqual([]);
  });

  it("dismisses and refuses to approve a dismissed action", async () => {
    await core.automations.save(input);
    proposeAction("mentions");
    expect((await core.actions.dismiss("act-1")).state).toBe("dismissed");
    await expect(core.actions.approve("act-1", {})).rejects.toThrow(/already dismissed/);
  });
});

describe("integrations", () => {
  it("validates input", async () => {
    const bad = await core.integrations.save({
      id: "Bad Id",
      name: "x",
      transport: { type: "http", url: "https://x" },
      allowedLinkHosts: [],
    });
    expect(bad.ok).toBe(false);
    const insecure = await core.integrations.save({
      id: "x",
      name: "x",
      transport: { type: "http", url: "http://example.com/mcp" },
      allowedLinkHosts: [],
    });
    expect(insecure).toMatchObject({ ok: false, error: expect.stringMatching(/https/) });
  });

  it("keeps stdio secrets in the secret store, never in the integration", async () => {
    await core.integrations.save({
      id: "git",
      name: "Git",
      transport: {
        type: "stdio",
        command: "npx",
        args: ["server"],
        secretEnv: { TOKEN: "abc123" },
      },
      allowedLinkHosts: ["github.com"],
    });
    const stored = store.getIntegration("git");
    expect(JSON.stringify(stored)).not.toContain("abc123");
    expect(stored?.transport).toMatchObject({ secretEnv: ["TOKEN"] });
    expect(deps.secrets.get("integration:git:env:TOKEN")).toBe("abc123");
    await core.integrations.remove("git");
    expect(deps.secrets.get("integration:git:env:TOKEN")).toBeNull();
  });

  it("forgets the sign-in and tool reviews when the server address changes", async () => {
    store.saveIntegration(chat);
    deps.secrets.set("integration:chat:oauth", "{}");
    const base = { id: "chat", name: "Chat", allowedLinkHosts: ["chat.example.com"] };
    await core.integrations.save({
      ...base,
      transport: { type: "http", url: chat.transport.type === "http" ? chat.transport.url : "" },
    });
    expect(store.getIntegration("chat")?.tools).toHaveLength(2);
    expect(deps.secrets.get("integration:chat:oauth")).toBe("{}");
    await core.integrations.save({
      ...base,
      transport: { type: "http", url: "https://other.example.net/mcp" },
    });
    expect(store.getIntegration("chat")?.tools).toEqual([]);
    expect(deps.secrets.get("integration:chat:oauth")).toBeNull();
  });

  it("refuses to add an integration over an existing id", async () => {
    store.saveIntegration(chat);
    const result = await core.integrations.save({
      id: "chat",
      name: "Other",
      transport: { type: "stdio", command: "other", args: [], secretEnv: {} },
      allowedLinkHosts: [],
      isNew: true,
    });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/already exists/) });
    expect(store.getIntegration("chat")?.name).toBe("Chat");
  });

  it("keeps secret header values in the keychain, only their names with the integration", async () => {
    await core.integrations.save({
      id: "remote",
      name: "Remote",
      transport: {
        type: "http",
        url: "https://mcp.example.com/mcp",
        secretHeaders: { Authorization: "Bearer xyz" },
      },
      allowedLinkHosts: [],
    });
    const stored = store.getIntegration("remote");
    expect(JSON.stringify(stored)).not.toContain("xyz");
    expect(stored?.transport).toMatchObject({ secretHeaders: ["Authorization"] });
    expect(deps.secrets.get("integration:remote:env:Authorization")).toBe("Bearer xyz");
  });

  it("does not reuse stored secret values for a different server", async () => {
    const save = (url: string, value: string) =>
      core.integrations.save({
        id: "remote",
        name: "Remote",
        transport: { type: "http", url, secretHeaders: { Authorization: value } },
        allowedLinkHosts: [],
      });
    await save("https://a.example.com/mcp", "Bearer old");
    expect(await save("https://b.example.net/mcp", "")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/enter the value of Authorization again/),
    });
    expect(await save("https://a.example.com/mcp", "")).toEqual({ ok: true });
    expect(deps.secrets.get("integration:remote:env:Authorization")).toBe("Bearer old");
  });

  describe("a pre-registered OAuth client", () => {
    const GMAIL = "https://gmailmcp.googleapis.com/mcp/v1";
    const save = (clientId: string, clientSecret: string, url = GMAIL) =>
      core.integrations.save({
        id: "gmail",
        name: "Gmail",
        transport: { type: "http", url, oauthClient: { clientId, clientSecret } },
        allowedLinkHosts: ["mail.google.com"],
      });

    it("keeps the id with the integration and the secret only in the keychain", async () => {
      expect(await save(" 123-abc.apps.googleusercontent.com ", "GOCSPX-s3cret")).toEqual({
        ok: true,
      });
      const stored = store.getIntegration("gmail");
      expect(JSON.stringify(stored)).not.toContain("GOCSPX-s3cret");
      expect(stored?.transport).toEqual({
        type: "http",
        url: GMAIL,
        oauthClient: {
          clientId: "123-abc.apps.googleusercontent.com",
          scope:
            "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose",
        },
      });
      expect(deps.secrets.get("integration:gmail:oauth-client-secret")).toBe("GOCSPX-s3cret");
      await core.integrations.remove("gmail");
      expect(deps.secrets.get("integration:gmail:oauth-client-secret")).toBeNull();
    });

    it("keeps the secret and sign-in on an edit with an empty secret", async () => {
      await save("id-1", "secret-1");
      deps.secrets.set("integration:gmail:oauth", '{"tokens":{}}');
      expect(await save("id-1", "")).toEqual({ ok: true });
      expect(deps.secrets.get("integration:gmail:oauth-client-secret")).toBe("secret-1");
      expect(deps.secrets.get("integration:gmail:oauth")).toBe('{"tokens":{}}');
    });

    it("forgets the old secret and sign-in when the client changes", async () => {
      await save("id-1", "secret-1");
      deps.secrets.set("integration:gmail:oauth", '{"tokens":{}}');
      expect(await save("id-2", "")).toEqual({ ok: true });
      expect(deps.secrets.get("integration:gmail:oauth-client-secret")).toBeNull();
      expect(deps.secrets.get("integration:gmail:oauth")).toBeNull();
    });

    it("stores the catalog's fixed redirect port for Slack, and none for Gmail", async () => {
      await save("1234.5678", "slack-secret", "https://mcp.slack.com/mcp");
      const t = store.getIntegration("gmail")?.transport;
      expect(t?.type === "http" ? t.oauthClient?.redirectPort : undefined).toBe(47321);
      expect(t?.type === "http" ? t.oauthClient?.scope : undefined).toContain("chat:write");
      await save("id-1", "secret-1");
      const g = store.getIntegration("gmail")?.transport;
      expect(g?.type === "http" ? g.oauthClient?.redirectPort : "x").toBeUndefined();
    });

    it("allows no secret, and asks for no scope on a server the catalog does not name", async () => {
      expect(await save("public-client", "", "https://mcp.example.com/mcp")).toEqual({ ok: true });
      expect(store.getIntegration("gmail")?.transport).toEqual({
        type: "http",
        url: "https://mcp.example.com/mcp",
        oauthClient: { clientId: "public-client" },
      });
      expect(deps.secrets.get("integration:gmail:oauth-client-secret")).toBeNull();
    });

    describe("built into the build", () => {
      const GOOGLE =
        "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose";
      const saveBuiltIn = (url = GMAIL) =>
        core.integrations.save({
          id: "gmail",
          name: "Gmail",
          transport: { type: "http", url, oauthClient: { builtIn: true } },
          allowedLinkHosts: ["mail.google.com"],
        });
      const withClient = (clientId: string | null) => {
        deps.builtInClient = (provider) =>
          provider === "Google" && clientId ? { clientId } : null;
        core = new AppCore(deps);
      };

      it("is offered only when the build has one", async () => {
        withClient(null);
        expect(await core.integrations.builtInClients()).toEqual([]);
        expect(await saveBuiltIn()).toMatchObject({ ok: false, error: /no sign-in/ });
        withClient("cronbird.apps.googleusercontent.com");
        expect(await core.integrations.builtInClients()).toEqual(["Google"]);
      });

      it("stores the build's client id and the scopes, and no secret anywhere", async () => {
        withClient("cronbird.apps.googleusercontent.com");
        expect(await saveBuiltIn()).toEqual({ ok: true });
        expect(store.getIntegration("gmail")?.transport).toEqual({
          type: "http",
          url: GMAIL,
          oauthClient: {
            clientId: "cronbird.apps.googleusercontent.com",
            scope: GOOGLE,
            builtIn: true,
          },
        });
        expect(deps.secrets.get("integration:gmail:oauth-client-secret")).toBeNull();
      });

      it("is refused for a server the catalog gives no provider", async () => {
        withClient("cronbird.apps.googleusercontent.com");
        expect(await saveBuiltIn("https://mcp.example.com/mcp")).toMatchObject({ ok: false });
      });

      it("drops the user's own client and its sign-in when switching to it", async () => {
        withClient("cronbird.apps.googleusercontent.com");
        await save("id-1", "secret-1");
        deps.secrets.set("integration:gmail:oauth", '{"tokens":{}}');
        expect(await saveBuiltIn()).toEqual({ ok: true });
        expect(deps.secrets.get("integration:gmail:oauth-client-secret")).toBeNull();
        expect(deps.secrets.get("integration:gmail:oauth")).toBeNull();
      });

      it("signs in again with a newer build's client", async () => {
        withClient("old.apps.googleusercontent.com");
        await saveBuiltIn();
        deps.secrets.set("integration:gmail:oauth", '{"tokens":{}}');
        withClient("new.apps.googleusercontent.com");
        await core.integrations.authorize("gmail");
        const t = store.getIntegration("gmail")?.transport;
        expect(t?.type === "http" && t.oauthClient?.clientId).toBe(
          "new.apps.googleusercontent.com",
        );
        expect(deps.secrets.get("integration:gmail:oauth")).toBeNull();
      });
    });

    it("refuses an empty or malformed client id and a mix with the GitHub sign-in", async () => {
      expect(await save("", "s")).toMatchObject({ ok: false, error: /client ID/ });
      expect(await save("has space", "s")).toMatchObject({ ok: false, error: /client ID/ });
      expect(await save("id", "line\nbreak")).toMatchObject({ ok: false, error: /client secret/ });
      const mixed = await core.integrations.save({
        id: "gh",
        name: "GitHub",
        transport: {
          type: "http",
          url: "https://api.githubcopilot.com/mcp/",
          auth: "github-device",
          oauthClient: { clientId: "id", clientSecret: "" },
        },
        allowedLinkHosts: [],
      });
      expect(mixed).toMatchObject({ ok: false, error: /one sign-in/ });
    });
  });

  it("refreshes tools: new ones start blocked", async () => {
    store.saveIntegration({ ...chat, id: "new", tools: [] });
    const view = await core.integrations.refresh("new");
    expect(view.integration.tools.map((t) => t.class)).toEqual(["blocked"]);
  });

  it("rejects invalid link hosts", async () => {
    await expect(
      core.integrations.setAllowedHosts("chat", ["https://x.com/path"]),
    ).rejects.toThrow();
  });
});

describe("openExternal", () => {
  it("opens only web links to allowed hosts", async () => {
    await core.app.openExternal("https://chat.example.com/T1");
    await expect(core.app.openExternal("https://evil.example.net/")).rejects.toThrow(/not allowed/);
    await expect(core.app.openExternal("file:///etc/passwd")).rejects.toThrow(/web links/);
    expect(deps.openExternal).toHaveBeenCalledTimes(1);
  });

  it("opens a catalog app's setup guide before the app is added", async () => {
    await core.app.openExternal(
      "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server",
    );
    expect(deps.openExternal).toHaveBeenCalledTimes(1);
  });
});

describe("settings", () => {
  it("validates and applies side effects", async () => {
    const next = await core.settings.update({
      language: "tr",
      launchAtLogin: true,
      updateChecks: false,
    });
    expect(next).toMatchObject({ language: "tr", launchAtLogin: true, updateChecks: false });
    expect(deps.setLaunchAtLogin).toHaveBeenCalledWith(true);
    expect(deps.updater.setEnabled).toHaveBeenCalledWith(false);
    await expect(core.settings.update({ language: "de" } as never)).rejects.toThrow();
    await expect(core.settings.update({ defaultTimeZone: "Nowhere" })).rejects.toThrow();
  });

  it("defaults the theme to the system and accepts only known themes", async () => {
    expect((await core.settings.get()).theme).toBe("system");
    expect((await core.settings.update({ theme: "dark" })).theme).toBe("dark");
    await expect(core.settings.update({ theme: "sepia" } as never)).rejects.toThrow(
      "Invalid theme.",
    );
    expect((await core.settings.get()).theme).toBe("dark");
  });
});

describe("providers", () => {
  it("reports whether an OpenAI key is stored, never the key", async () => {
    await expect(core.providers.setOpenAiKey("x")).rejects.toThrow(/start with sk-/);
    await core.providers.setOpenAiKey("sk-test-0123456789abcdefghij"); // gitleaks:allow (fake)
    const info = await core.providers.status();
    const openai = info.find((p) => p.kind === "openai-api");
    expect(openai?.hasKey).toBe(true);
    expect(JSON.stringify(info)).not.toContain("sk-test-0123");
  });
});

describe("undo list", () => {
  it("shows due entries in the inbox header", async () => {
    await core.undo.add({ title: "Turn the flag off", note: "", due: "2020-01-01T00:00:00Z" });
    expect((await core.inbox.get()).undoDue).toHaveLength(1);
    await expect(core.undo.add({ title: "x", note: "", due: "not a date" })).rejects.toThrow();
  });
});

describe("integration sign-in and tool switches", () => {
  const github = {
    id: "github",
    name: "GitHub",
    transport: {
      type: "http" as const,
      url: "https://api.githubcopilot.com/mcp/",
      auth: "github-device" as const,
    },
    allowedLinkHosts: ["github.com"],
    isNew: true,
  };

  it("keeps a GitHub sign-in for GitHub's server only", async () => {
    expect(
      await core.integrations.save({
        ...github,
        transport: { ...github.transport, url: "https://evil.example/mcp" },
      }),
    ).toEqual({ ok: false, error: "This sign-in is only for GitHub." });
    expect(await core.integrations.save(github)).toEqual({ ok: true });
    expect(store.getIntegration("github")?.transport).toMatchObject({ auth: "github-device" });
  });

  it("stores the device-flow token in the keychain in the OAuth shape", async () => {
    await core.integrations.save(github);
    const code = await core.integrations.githubDeviceStart("github");
    expect(code.userCode).toBe("ABCD-1234");
    expect(code.verificationUri).toBe("https://github.com/login/device");
    const view = await core.integrations.githubDeviceFinish("github");
    expect(view.integration.tools.map((t) => t.name)).toEqual(["read_thread"]);
    const stored = JSON.parse(deps.secrets.get("integration:github:oauth") ?? "null");
    expect(stored).toEqual({
      clientInformation: { client_id: "client-1", token_endpoint_auth_method: "none" },
      tokens: { access_token: "gho_token", token_type: "bearer", scope: "repo" },
    });
  });

  it("stores no token when the integration is removed while GitHub waits", async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const fetch = deps.github.fetch;
    deps.github = {
      ...deps.github,
      fetch: async (url, init) => {
        if (!url.endsWith("/device/code")) await gate;
        return fetch(url, init);
      },
    };
    core = new AppCore(deps);
    await core.integrations.save(github);
    await core.integrations.githubDeviceStart("github");
    await new Promise((r) => setTimeout(r, 20));
    await core.integrations.remove("github");
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(deps.secrets.get("integration:github:oauth")).toBeNull();
  });

  it("hides the device flow without a client id", async () => {
    deps.github = { ...deps.github, clientId: () => "" };
    core = new AppCore(deps);
    expect(await core.integrations.githubOptions()).toEqual({ deviceFlow: false, cli: false });
    await core.integrations.save(github);
    await expect(core.integrations.githubDeviceStart("github")).rejects.toThrow("not set up");
  });

  it("cancels a browser sign-in", async () => {
    deps.upstream = {
      ...deps.upstream,
      authorize: (_i, signal) =>
        new Promise((_, reject) =>
          signal?.addEventListener("abort", () => reject(new Error("authorization cancelled"))),
        ),
    };
    core = new AppCore(deps);
    await core.integrations.save({
      id: "linear",
      name: "Linear",
      transport: { type: "http", url: "https://mcp.linear.app/mcp" },
      allowedLinkHosts: ["linear.app"],
    });
    const signIn = core.integrations.authorize("linear");
    await new Promise((r) => setTimeout(r, 0));
    await core.integrations.cancelSignIn("linear");
    await expect(signIn).rejects.toThrow("authorization cancelled");
  });

  it("turns tools on with the class their annotations allow, and all off", async () => {
    deps.upstream = {
      ...deps.upstream,
      listTools: async () => [
        { name: "read", description: "", inputSchema: {}, annotations: { readOnlyHint: true } },
        { name: "post", description: "", inputSchema: {} },
      ],
    };
    core = new AppCore(deps);
    await core.integrations.save({
      id: "chat",
      name: "Chat",
      transport: { type: "stdio", command: "x", args: [], secretEnv: {} },
      allowedLinkHosts: [],
    });
    const view = await core.integrations.refresh("chat");
    expect(view.integration.tools.map((t) => t.class)).toEqual(["blocked", "blocked"]);
    await core.integrations.setToolOn("chat", "read", true);
    expect(store.getIntegration("chat")?.tools.map((t) => t.class)).toEqual(["read", "blocked"]);
    await core.integrations.setAllToolsOn("chat", true);
    expect(store.getIntegration("chat")?.tools.map((t) => t.class)).toEqual(["read", "write"]);
    await core.integrations.setAllToolsOn("chat", false);
    expect(store.getIntegration("chat")?.tools.map((t) => t.class)).toEqual(["blocked", "blocked"]);
  });
});

describe("assistant.ask", () => {
  const ask = (text: string) => core.assistant.ask([{ role: "user", text }]);
  const reply = (value: unknown): CompleteResult => ({ ok: true, text: JSON.stringify(value) });
  const draft = (extra: Record<string, unknown> = {}) =>
    reply({
      kind: "create",
      name: "Mentions",
      summary: "Checks unanswered mentions",
      cron: "0 17 * * 5",
      timeZone: "UTC",
      instructions: "Find mentions I have not answered.",
      readTools: ["chat/read_thread"],
      ...extra,
    });

  it("asks the default provider with no tools and returns a draft it does not save", async () => {
    answers.push(draft());
    const result = await ask("every Friday 5pm summarize my unanswered mentions");
    expect(result).toMatchObject({
      kind: "create",
      summary: "Checks unanswered mentions",
      draft: {
        enabled: true,
        provider: "claude-cli",
        readTools: [{ integrationId: "chat", tool: "read_thread" }],
        actionTools: [],
      },
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.prompt).toContain("chat/read_thread");
    // A change tool is offered only under the changes it can prepare.
    expect(asked[0]?.prompt).toMatch(
      /Changes it can prepare for approval[^\n]*\n {2}- chat\/post:/,
    );
    expect(await core.automations.list()).toEqual([]);
  });

  it("sends a bounded view of the user's data, without secrets", async () => {
    await core.providers.setOpenAiKey("sk-abcdefghijklmnopqrstuvwxyz123456");
    const saved = await core.automations.save(input);
    proposeAction(saved.ok ? saved.id : "");
    answers.push(reply({ kind: "question", text: "?" }));
    await ask("what is waiting?");
    const prompt = asked[0]?.prompt ?? "";
    expect(prompt).toContain('id "mentions"');
    expect(prompt).toContain('id "item-1"');
    expect(prompt).toContain("approval waiting");
    expect(prompt).toContain('id "run-1"');
    expect(prompt).toMatch(/Available to connect \(not connected\): GitHub, Gmail, Linear/);
    expect(prompt).not.toContain("sk-abc");
    expect(prompt).not.toContain("mcp.example.com");
  });

  it("never selects a write tool as a read tool or an action, only as a change to allow", async () => {
    answers.push(
      draft({ readTools: ["chat/read_thread", "chat/post"], actionTools: ["chat/post"] }),
    );
    const result = await ask("reply to my mentions every morning at 9");
    if (result.kind !== "create") throw new Error("expected a draft");
    expect(result.draft.readTools).toEqual([{ integrationId: "chat", tool: "read_thread" }]);
    expect(result.draft.actionTools).toEqual([]);
    expect(result.writeTools).toEqual([]);
    expect(result.dropped).toEqual(["chat/post"]);
    expect(await core.automations.save(result.draft)).toMatchObject({ ok: true });
  });

  it("offers the change tools a write request names, and turns nothing on", async () => {
    answers.push(draft({ writeTools: ["chat/post", "chat/read_thread"] }));
    const result = await ask("reply to my mentions every morning at 9");
    if (result.kind !== "create") throw new Error("expected a draft");
    expect(result.writeTools).toEqual([{ integrationId: "chat", tool: "post" }]);
    expect(result.draft.actionTools).toEqual([]);
    expect(result.dropped).toEqual(["chat/read_thread"]);
  });

  it("proposes an update that saves through automations.save, keeping actions", async () => {
    const saved = await core.automations.save(input);
    if (!saved.ok) throw new Error("not saved");
    answers.push(
      reply({
        kind: "update",
        automationId: saved.id,
        summary: "Mondays at 10",
        cron: "0 10 * * 1",
        actionTools: [],
      }),
    );
    const result = await ask("only Mondays at 10");
    if (result.kind !== "update") throw new Error("expected an update");
    expect(result.after.actionTools).toEqual(input.actionTools);
    // Nothing changed until the user applies it.
    expect((await core.automations.get(saved.id))?.automation?.schedule.cron).toBe("0 9 * * 1-5");
    expect(await core.automations.save(result.after, result.automationId, result.version)).toEqual({
      ok: true,
      id: saved.id,
    });
    expect((await core.automations.get(saved.id))?.automation?.schedule.cron).toBe("0 10 * * 1");
  });

  it("refuses to apply an update after the automation changed since the card", async () => {
    const saved = await core.automations.save(input);
    if (!saved.ok) throw new Error("not saved");
    answers.push(
      reply({
        kind: "update",
        automationId: saved.id,
        summary: "Mondays at 10",
        cron: "0 10 * * 1",
      }),
    );
    const result = await ask("only Mondays at 10");
    if (result.kind !== "update") throw new Error("expected an update");
    // A manual edit after the card appeared.
    await core.automations.save({ ...input, prompt: "Edited by hand." }, saved.id);
    expect(await core.automations.save(result.after, result.automationId, result.version)).toEqual({
      ok: false,
      conflict: true,
      errors: ["This automation changed after you saw this card. Ask again."],
    });
    const now = (await core.automations.get(saved.id))?.automation;
    expect(now?.prompt).toBe("Edited by hand.");
    expect(now?.schedule.cron).toBe("0 9 * * 1-5");
    // A deleted automation is refused the same way.
    await core.automations.remove(saved.id);
    expect(
      await core.automations.save(result.after, result.automationId, result.version),
    ).toMatchObject({ ok: false, conflict: true });
    expect(await core.automations.get(saved.id)).toBeNull();
  });

  it("drops commands and links to unknown ids", async () => {
    answers.push(
      reply({ kind: "delete", automationId: "nope" }),
      reply({ kind: "answer", text: "Nothing.", links: [{ type: "automation", id: "nope" }] }),
    );
    expect(await ask("delete it")).toEqual({ kind: "answer", text: "Nothing.", links: [] });
    expect(asked[1]?.prompt).toContain("unknown automationId");
  });

  it("retries once with the error, then falls back to a question", async () => {
    answers.push({ ok: true, text: "Sure, here you go!" }, draft({ cron: "sometimes" }));
    const result = await ask("check mentions");
    expect(result.kind).toBe("question");
    expect(asked).toHaveLength(2);
    expect(asked[1]?.prompt).toContain("could not be used");
  });

  it("says when no provider is set up, without calling one", async () => {
    providerReady = false;
    expect(await ask("check mentions")).toEqual({ kind: "no-provider" });
    expect(asked).toHaveLength(0);
  });

  it("passes provider errors and cancellation through", async () => {
    answers.push({ ok: false, reason: "auth", error: "Not signed in." });
    expect(await ask("x")).toEqual({ kind: "error", error: "Not signed in." });
    answers.push({ ok: false, reason: "cancelled", error: "Cancelled." });
    expect(await ask("x")).toEqual({ kind: "cancelled" });
  });

  it("refuses a malformed conversation", async () => {
    await expect(core.assistant.ask([])).rejects.toThrow("Invalid conversation.");
    await expect(core.assistant.ask([{ role: "assistant", text: "hi" }])).rejects.toThrow(
      "Invalid conversation.",
    );
    await expect(core.assistant.ask([{ role: "user", text: "x".repeat(4001) }])).rejects.toThrow(
      "too long",
    );
  });
});

describe("turning on read tools from the assistant", () => {
  const annotated = reconcileTools(
    [],
    [
      { name: "list_a", description: "A", inputSchema: {}, annotations: { readOnlyHint: true } },
      { name: "list_b", description: "B", inputSchema: {}, annotations: { readOnlyHint: true } },
      { name: "list_c", description: "C", inputSchema: {}, annotations: { readOnlyHint: true } },
      { name: "list_d", description: "D", inputSchema: {}, annotations: { readOnlyHint: true } },
      {
        name: "wipe",
        description: "W",
        inputSchema: {},
        annotations: { readOnlyHint: true, destructiveHint: true },
      },
      { name: "create", description: "C", inputSchema: {}, annotations: {} },
    ],
  );
  const fresh: Integration = { ...chat, id: "fresh", name: "Fresh", tools: annotated };

  it("suggests read and change tools with the AI and turns nothing on", async () => {
    store.saveIntegration(fresh);
    answers.push({
      ok: true,
      text: '{"tools":["list_b","create","wipe"],"writeTools":["wipe","create","list_a"]}',
    });
    const result = await core.assistant.pickReadTools("fresh", { name: "N", prompt: "P" });
    expect(result).toEqual({
      kind: "tools",
      tools: [{ name: "list_b", description: "B" }],
      writeTools: [{ name: "create", description: "C" }],
    });
    expect(asked[0]?.prompt).not.toContain("wipe");
    expect(asked[0]?.prompt).toContain("make changes. The user approves every change");
    expect(store.getIntegration("fresh")?.tools.every((t) => t.class === "blocked")).toBe(true);
  });

  it("turns on change tools only as asks first, never destructive ones", async () => {
    store.saveIntegration(fresh);
    const enabled = await core.integrations.enableWriteTools("fresh", ["create", "wipe", "list_a"]);
    expect(enabled).toEqual(["create"]);
    const tools = store.getIntegration("fresh")?.tools ?? [];
    expect(tools.map((t) => [t.name, t.class])).toEqual([
      ["list_a", "blocked"],
      ["list_b", "blocked"],
      ["list_c", "blocked"],
      ["list_d", "blocked"],
      ["wipe", "blocked"],
      ["create", "write"],
    ]);
    expect(tools[5]?.reviewedHash).toBe(tools[5]?.hash);
    await expect(core.integrations.enableWriteTools("fresh", "create" as never)).rejects.toThrow(
      "Invalid tools.",
    );
  });

  it("turns on only read-only, non-destructive tools on the user's click", async () => {
    store.saveIntegration(fresh);
    const enabled = await core.integrations.enableReadTools("fresh", ["list_a", "wipe", "create"]);
    expect(enabled).toEqual(["list_a"]);
    expect(store.getIntegration("fresh")?.tools.map((t) => [t.name, t.class])).toEqual([
      ["list_a", "read"],
      ["list_b", "blocked"],
      ["list_c", "blocked"],
      ["list_d", "blocked"],
      ["wipe", "blocked"],
      ["create", "blocked"],
    ]);
    // A tool the user set to "asks first" stays that way.
    expect(await core.integrations.enableReadTools("chat", ["post"])).toEqual([]);
    expect(store.getIntegration("chat")?.tools[1]?.class).toBe("write");
  });
});
