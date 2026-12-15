import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ProviderKind, Runner } from "@cronbird/core";
import { signatureOfHookResponse } from "@cronbird/core";
import { approveAndExecute, Gateway, signatureOfResult, UpstreamPool } from "@cronbird/gateway";
import { ClaudeCodeApps, createRunner } from "@cronbird/runners";
import { Store } from "@cronbird/store";
import { listTemplates } from "@cronbird/templates";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  Notification,
  nativeImage,
  nativeTheme,
  powerMonitor,
  safeStorage,
  session,
  shell,
  Tray,
} from "electron";
import type { Topic } from "../shared/api.js";
import { resolveLocale, type Translator, translator } from "../shared/i18n.js";
import { waitingCount } from "../shared/inbox.js";
import { CHANGE_CHANNEL, INVOKE_CHANNEL } from "../shared/ipc.js";
import { AppCore } from "./app-core.js";
import { AutomationRepo } from "./automation-repo.js";
import { serverSpecOf, withClaudeCode } from "./claude-code.js";
import { isSafeExternalUrl } from "./external-url.js";
import { ghCli } from "./gh-cli.js";
import { GITHUB_MCP_URL, githubClientId } from "./github-oauth.js";
import { googleClient } from "./google-oauth.js";
import { Handoff } from "./handoff.js";
import { dispatch } from "./ipc.js";
import { Logger } from "./logger.js";
import { setLaunchAtLogin } from "./login-item.js";
import { RunService } from "./run-service.js";
import { Scheduler } from "./scheduler.js";
import { SecretStore, secretKeys } from "./secrets.js";
import { fullPath } from "./shell-path.js";
import { createUpdater } from "./updater.js";

/** An approved call through Claude Code starts the CLI and makes one model turn. */
const CLAUDE_CODE_CALL_TIMEOUT_MS = 180_000;

const devUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined;
const rendererFile = join(import.meta.dirname, "../renderer/index.html");
// Started at login: stay in the tray. macOS login items pass no arguments.
const startHidden =
  process.argv.includes("--hidden") ||
  (process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin === true);

// Tests and side-by-side development can point the app at another data folder.
// Development runs keep their own folder, so they never share data (or the
// single-instance lock) with an installed Cronbird, whose folder is "Cronbird".
if (process.env.CRONBIRD_USER_DATA) app.setPath("userData", process.env.CRONBIRD_USER_DATA);
else if (!app.isPackaged) {
  app.setPath("userData", join(app.getPath("appData"), "@cronbird", "desktop"));
  // Keep the name development has always had: on macOS it also names the
  // keychain key that encrypts saved sign-ins, and a new name could not read them.
  app.setName("@cronbird/desktop");
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void main();
}

async function main(): Promise<void> {
  await app.whenReady();
  const dataDir = app.getPath("userData");
  const log = new Logger(join(dataDir, "logs"), !app.isPackaged);
  log.info(`Cronbird ${app.getVersion()} starting on ${process.platform}`);

  lockDownSessions();
  process.env.PATH = await fullPath(process.env);

  const store = new Store(join(dataDir, "cronbird.db"));
  const failed = store.failInterruptedRuns(new Date().toISOString());
  const unknown = store.recoverInterruptedActions(new Date().toISOString());
  if (failed || unknown.length) log.info(`recovered: ${failed} runs, ${unknown.length} actions`);

  const secrets = new SecretStore(join(dataDir, "secrets.json"), {
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    encryptString: (s) => safeStorage.encryptString(s),
    decryptString: (b) => safeStorage.decryptString(b),
    backend: () =>
      process.platform === "linux" ? safeStorage.getSelectedStorageBackend() : "os-keychain",
  });

  const repo = new AutomationRepo(
    process.env.CRONBIRD_AUTOMATIONS_DIR ?? join(dataDir, "automations"),
  );

  let window: BrowserWindow | null = null;
  // Changes can arrive while the app is still being wired up (the updater
  // reports its state from AppCore's constructor); the tray exists only later.
  let trayReady = false;
  const changed = (topic: Topic) => {
    window?.webContents.send(CHANGE_CHANNEL, topic);
    if (!trayReady) return;
    if (topic === "inbox") updateBadge();
    if (topic === "settings") {
      applyTheme();
      updateTrayMenu();
      updateBadge();
    }
  };
  // Tray and notification strings follow the language setting.
  const tr = (): Translator =>
    translator(
      resolveLocale(core?.settingsValue().language ?? "system", app.getPreferredSystemLanguages()),
    );

  const gh = ghCli(process.env);
  const pool = new UpstreamPool({
    clientInfo: { name: "Cronbird", version: app.getVersion() },
    resolveSecretEnv: async (integrationId, names) =>
      Object.fromEntries(
        names.map((name) => [
          name,
          secrets.get(secretKeys.integrationEnv(integrationId, name)) ?? "",
        ]),
      ),
    oauthStorage: {
      load: async (id) => {
        const raw = secrets.get(secretKeys.integrationOAuth(id));
        return raw ? JSON.parse(raw) : null;
      },
      save: async (id, value) =>
        secrets.set(secretKeys.integrationOAuth(id), JSON.stringify(value)),
      clear: async (id) => secrets.delete(secretKeys.integrationOAuth(id)),
    },
    // Cronbird's own Google client: its secret comes from the build, never the disk.
    oauthClientSecret: async (integration) => {
      const t = integration.transport;
      if (t.type === "http" && t.oauthClient?.builtIn) {
        const google = googleClient();
        return google && google.clientId === t.oauthClient.clientId
          ? google.clientSecret || null
          : null;
      }
      return secrets.get(secretKeys.integrationOAuthClientSecret(integration.id));
    },
    openBrowser: async (url) => {
      if (isSafeExternalUrl(url)) await shell.openExternal(url);
    },
    // "Use my GitHub CLI sign-in": read when connecting, only for GitHub's server.
    dynamicHeaders: async (integration) => {
      const t = integration.transport;
      if (t.type !== "http" || t.auth !== "gh-cli" || t.url !== GITHUB_MCP_URL) return {};
      return { Authorization: `Bearer ${await gh.token()}` };
    },
    log: (line) => log.info(`mcp: ${line}`),
  });

  const claudeApps = new ClaudeCodeApps({ env: process.env, getOpenAiKey: async () => null });

  const gateway = new Gateway(pool, { log: (line) => log.info(`gateway: ${line}`) });
  await gateway.start();

  const runners = new Map<ProviderKind, Runner>();
  const runnerFor = (kind: ProviderKind): Runner => {
    let runner = runners.get(kind);
    if (!runner) {
      runner = createRunner(kind, {
        env: process.env,
        getOpenAiKey: async () => secrets.get(secretKeys.openAiKey),
      });
      runners.set(kind, runner);
    }
    return runner;
  };

  let core: AppCore | null = null;
  const runs = new RunService({
    store,
    gateway,
    runnerFor,
    integrations: () => store.listIntegrations(),
    changed,
    notify: (automation, count) => {
      if (!core?.settingsValue().notifications || !Notification.isSupported()) return;
      const notification = new Notification({
        title: automation.name,
        body: tr().plural("notify.newItems", count),
        silent: false,
      });
      notification.on("click", () => showWindow());
      notification.show();
    },
    log: (line) => log.info(line),
  });

  const scheduler = new Scheduler({
    automations: () => repo.list().flatMap((f) => (f.automation ? [f.automation] : [])),
    lastDueAt: (id) => store.lastDueAt(id),
    setLastDueAt: (id, at) => store.setLastDueAt(id, at),
    isRunning: (id) => runs.isRunning(id),
    paused: () => core?.settingsValue().paused ?? false,
    start: (automation, trigger) => {
      void runs
        .start(automation, trigger)
        .catch((error) => log.error("run failed to start", error));
    },
    // The run already has its automation; turning the file off only stops next year's.
    finishOnce: (automation) => {
      const file = repo.get(automation.id);
      if (!file?.automation?.enabled) return;
      const { id, ...rest } = file.automation;
      const result = repo.save({ ...rest, enabled: false }, id);
      if (result.ok) {
        log.info(`${id}: one-off schedule done, turned off`);
        changed("automations");
      } else log.error(`${id}: could not turn off after its one-off run`, result.errors);
    },
    now: () => new Date(),
    log: (line) => log.info(line),
  });

  const integrationOf = (id: string) => {
    const integration = store.getIntegration(id);
    if (!integration) throw new Error(`integration ${id} is gone`);
    return integration;
  };

  core = new AppCore({
    store,
    repo,
    runs,
    scheduler,
    secrets,
    upstream: withClaudeCode(
      {
        listTools: (integration) => pool.listTools(integration),
        authorize: (integration, signal) => pool.authorize(integration, signal),
        disconnect: (id) => pool.disconnect(id),
        status: (id) => {
          const status = pool.status(id);
          if (status.state === "connected") {
            return { state: "connected", toolCount: store.getIntegration(id)?.tools.length ?? 0 };
          }
          return status.state === "connecting" ? { state: "unknown" } : status;
        },
      },
      claudeApps,
    ),
    claudeCode: claudeApps,
    builtInClient: (provider) => (provider === "Google" ? googleClient() : null),
    github: { clientId: githubClientId, cli: gh, fetch: (url, init) => fetch(url, init) },
    execute: (action, edits) =>
      approveAndExecute(action, edits, {
        readPrecondition: async (ref, args) => {
          const integration = integrationOf(ref.integrationId);
          const server = serverSpecOf(integration);
          if (server) {
            // Read again through Claude Code, the way the run read it (ADR 18).
            const read = await claudeApps.callTool({
              server,
              tool: ref.tool,
              args,
              timeoutMs: CLAUDE_CODE_CALL_TIMEOUT_MS,
            });
            return read.ok
              ? { ok: true, signature: signatureOfHookResponse(read.response) }
              : { ok: false, error: read.error };
          }
          const outcome = await pool.callTool(integration, ref.tool, args, {
            timeoutMs: 60_000,
          });
          return outcome.ok
            ? { ok: true, signature: signatureOfResult(outcome.result) }
            : { ok: false, error: outcome.error };
        },
        callWrite: async (ref, args) => {
          const integration = integrationOf(ref.integrationId);
          const server = serverSpecOf(integration);
          if (!server) return pool.callTool(integration, ref.tool, args, { timeoutMs: 60_000 });
          // One Claude Code start that may make only this call, with exactly
          // these arguments; checked again in its output (ADR 18).
          const sent = await claudeApps.callTool({
            server,
            tool: ref.tool,
            args,
            timeoutMs: CLAUDE_CODE_CALL_TIMEOUT_MS,
          });
          return sent.ok
            ? {
                ok: true as const,
                result: { content: [{ type: "text" as const, text: sent.text }] },
                text: sent.text,
              }
            : sent;
        },
        save: (next, expected, event, detail) => store.updateAction(next, expected, event, detail),
        now: () => new Date().toISOString(),
      }),
    runnerFor,
    templates: (language) =>
      listTemplates(resolveLocale(language, app.getPreferredSystemLanguages())),
    locale: (language) => resolveLocale(language, app.getPreferredSystemLanguages()),
    handoff: new Handoff({ env: process.env, writeClipboard: (text) => clipboard.writeText(text) }),
    chooseFolder: async () => {
      const options = { properties: ["openDirectory" as const] };
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    updater: createUpdater({
      enabled: store.getSetting<{ updateChecks?: boolean }>("settings", {}).updateChecks ?? true,
      log,
      changed: () => changed("settings"),
    }),
    info: { version: app.getVersion(), platform: process.platform, dataDir },
    openPath: async (path) => {
      await shell.openPath(path);
    },
    openExternal: (url) => shell.openExternal(url),
    setLaunchAtLogin: (enabled) =>
      setLaunchAtLogin(enabled, {
        platform: process.platform,
        env: process.env,
        execPath: process.execPath,
        setLoginItemSettings: (settings) => app.setLoginItemSettings(settings),
      }),
    changed,
  });
  const appCore = core;

  const trustedUrl = (url: string) =>
    devUrl ? url.startsWith(devUrl) : url === pathToFileURL(rendererFile).href;
  ipcMain.handle(INVOKE_CHANNEL, (event, method: unknown, args: unknown) =>
    dispatch(appCore, trustedUrl, event, method, args),
  );

  repo.watch();
  repo.onChange(() => {
    changed("automations");
    scheduler.tick();
  });
  scheduler.start();
  powerMonitor.on("resume", () => scheduler.tick());
  powerMonitor.on("unlock-screen", () => scheduler.tick());

  // Tray / menu bar ----------------------------------------------------------
  const tray = createTray();
  function createTray(): Tray {
    const dir = app.isPackaged
      ? join(process.resourcesPath, "tray")
      : join(app.getAppPath(), "resources", "tray");
    const icon = nativeImage.createFromPath(
      join(dir, process.platform === "darwin" ? "trayTemplate.png" : "tray.png"),
    );
    if (process.platform === "darwin") icon.setTemplateImage(true);
    const t = new Tray(icon);
    t.setToolTip("Cronbird");
    t.on("click", () => toggleWindow());
    return t;
  }
  function updateTrayMenu(): void {
    const paused = appCore.settingsValue().paused;
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: tr()("tray.open"), click: () => showWindow() },
        { type: "separator" },
        {
          label: tr()("tray.pause"),
          type: "checkbox",
          checked: paused,
          click: () => {
            void appCore.settings.update({ paused: !paused }).then(() => changed("settings"));
          },
        },
        { type: "separator" },
        { label: tr()("tray.quit"), role: "quit" },
      ]),
    );
  }
  /** Window chrome (title bar, scroll bars, dialogs) follows the theme setting. */
  function applyTheme(): void {
    nativeTheme.themeSource = appCore.settingsValue().theme;
  }
  let shownCount = 0;
  const countWaiting = () => waitingCount(store.inbox(), store.actionsNeedingAttention());
  function updateBadge(): void {
    const unseen = countWaiting();
    shownCount = unseen;
    if (process.platform === "darwin") tray.setTitle(unseen > 0 ? String(unseen) : "");
    tray.setToolTip(unseen > 0 ? `Cronbird: ${tr().plural("inbox.count", unseen)}` : "Cronbird");
    app.setBadgeCount(unseen);
  }
  // A tray right-click shows the menu on every platform; a left click toggles the window.
  if (process.platform !== "darwin") tray.on("right-click", () => tray.popUpContextMenu());
  trayReady = true;
  applyTheme();
  updateTrayMenu();
  updateBadge();
  // An item put off until later comes back on its own when its time comes.
  setInterval(() => {
    if (countWaiting() !== shownCount) changed("inbox");
  }, 30_000);

  // Window --------------------------------------------------------------------
  function createWindow(): BrowserWindow {
    const w = new BrowserWindow({
      width: 1040,
      height: 700,
      minWidth: 720,
      minHeight: 480,
      show: false,
      title: "Cronbird",
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#1b1a17" : "#fffdf8",
      // The sidebar draws under the traffic lights and is the drag area.
      ...(process.platform === "darwin"
        ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 18 } }
        : {}),
      webPreferences: {
        preload: join(import.meta.dirname, "../preload/index.cjs"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: true,
      },
    });
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (event) => event.preventDefault());
    w.on("close", (event) => {
      // Closing the window keeps Cronbird running in the tray, so schedules keep working.
      if (!quitting) {
        event.preventDefault();
        w.hide();
      }
    });
    if (devUrl) void w.loadURL(devUrl);
    else void w.loadFile(rendererFile);
    w.once("ready-to-show", () => {
      if (!startHidden || process.env.CRONBIRD_SHOW === "1") w.show();
    });
    return w;
  }
  function showWindow(): void {
    if (!window || window.isDestroyed()) window = createWindow();
    window.show();
    window.focus();
  }
  function toggleWindow(): void {
    if (window?.isVisible() && window.isFocused()) window.hide();
    else showWindow();
  }

  window = createWindow();
  app.on("second-instance", () => showWindow());
  app.on("activate", () => showWindow());

  let quitting = false;
  app.on("before-quit", (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    void (async () => {
      scheduler.stop();
      repo.close();
      await runs.shutdown();
      await pool.closeAll().catch(() => {});
      await gateway.stop().catch(() => {});
      store.close();
      log.info("stopped");
      app.exit(0);
    })();
  });
  app.on("window-all-closed", () => {
    // Stay in the tray.
  });
}

/**
 * The window is untrusted: no permissions (camera, notifications from the page,
 * etc.) except writing to the clipboard, no webviews, no new windows, and nothing loads from the network.
 */
function lockDownSessions(): void {
  // Only writing to the clipboard (the Copy buttons) is allowed; never reading it.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
    callback(permission === "clipboard-sanitized-write"),
  );
  session.defaultSession.setPermissionCheckHandler(
    (_wc, permission) => permission === "clipboard-sanitized-write",
  );
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
  });
  if (!devUrl) {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const allowed = details.url.startsWith("file:") || details.url.startsWith("devtools:");
      callback({ cancel: !allowed });
    });
  }
}
