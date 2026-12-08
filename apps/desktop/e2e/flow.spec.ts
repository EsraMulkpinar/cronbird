import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { chatServer, type Harness, launch } from "./harness.js";

let h: Harness;
test.beforeAll(async () => {
  h = await launch();
});
test.afterAll(async () => {
  await h?.app.close();
});

test("connect, classify, run, approve: the tool is called once with the edited text", async () => {
  const { page } = h;
  const nodePath = process.execPath;

  const setup = await page.evaluate(
    async ({ nodePath, chatServer, sentFile }) => {
      const api = window.cronbird;
      await api.settings.update({ onboardingDone: true });
      const saved = await api.integrations.save({
        id: "chat",
        name: "Chat",
        transport: {
          type: "stdio",
          command: nodePath,
          args: [chatServer, sentFile],
          secretEnv: {},
        },
        allowedLinkHosts: ["chat.example.com"],
      });
      const view = await api.integrations.refresh("chat");
      await api.integrations.classify("chat", "read_thread", "read");
      await api.integrations.classify("chat", "post_reply", "write");
      const result = await api.automations.save({
        name: "Chat mentions",
        description: "",
        enabled: true,
        provider: "claude-cli",
        model: "",
        schedule: { cron: "0 9 * * 1-5", timeZone: "UTC", catchUpMinutes: 0 },
        readTools: [{ integrationId: "chat", tool: "read_thread" }],
        actionTools: [{ integrationId: "chat", tool: "post_reply" }],
        limits: { timeoutSeconds: 60, maxBudgetUsd: 1, maxItems: 10, maxToolCalls: 10 },
        language: "en",
        prompt: "Find unanswered questions.",
      });
      return { saved, tools: view.integration.tools.map((t) => t.name), result };
    },
    { nodePath, chatServer, sentFile: h.sentFile },
  );
  expect(setup.saved).toEqual({ ok: true });
  expect(setup.tools.sort()).toEqual(["post_reply", "read_thread"]);
  expect(setup.result).toEqual({ ok: true, id: "chat-mentions" });

  const started = await page.evaluate(() => window.cronbird.automations.runNow("chat-mentions"));
  expect(started).toHaveProperty("runId");
  const runId = (started as { runId: string }).runId;

  await expect
    .poll(async () => (await page.evaluate((id) => window.cronbird.runs.get(id), runId))?.status, {
      timeout: 30_000,
    })
    .toBe("succeeded");

  const inbox = await page.evaluate(() => window.cronbird.inbox.get());
  expect(inbox.entries).toHaveLength(1);
  const [entry] = inbox.entries;
  expect(entry?.item.title).toBe("Ada asked about the release notes");
  const action = entry?.actions[0];
  expect(action?.state).toBe("proposed");

  const done = await page.evaluate(
    (id) => window.cronbird.actions.approve(id, { text: "On it, give me 10 minutes." }),
    action?.id ?? "",
  );
  expect(done.state).toBe("done");
  const sent = readFileSync(h.sentFile, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  expect(sent).toEqual([{ id: "T1", text: "On it, give me 10 minutes." }]);

  // Approving again must not send again.
  const again = await page.evaluate(
    (id) =>
      window.cronbird.actions.approve(id, {}).then(
        () => "sent",
        (e: Error) => e.message,
      ),
    action?.id ?? "",
  );
  expect(again).toMatch(/already done/);
  expect(readFileSync(h.sentFile, "utf8").trim().split("\n")).toHaveLength(1);
});
