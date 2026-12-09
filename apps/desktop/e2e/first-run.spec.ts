import { expect, test } from "@playwright/test";
import { chatServer, type Harness, launch } from "./harness.js";

let h: Harness;

test.beforeAll(async () => {
  h = await launch();
});
test.afterAll(async () => {
  await h?.app.close();
});

test("first run: pick Claude, one sentence, turn on only read tools, create, then the inbox", async () => {
  const { page } = h;
  const nodePath = process.execPath;

  // A fresh profile whose default provider is not ready, and a connected
  // integration whose tools are all still off.
  await page.evaluate(
    async ({ nodePath, chatServer, sentFile }) => {
      const api = window.cronbird;
      await api.settings.update({ language: "en", defaultProvider: "openai-api" });
      await api.integrations.save({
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
      await api.integrations.refresh("chat");
    },
    { nodePath, chatServer, sentFile: h.sentFile },
  );

  await expect(page.getByRole("heading", { name: "Choose your AI" })).toBeVisible();
  await page.getByRole("button", { name: "Use Claude" }).click();
  await expect(page.getByRole("heading", { name: "What should I do?" })).toBeVisible();

  const box = page.getByRole("textbox", { name: "Ask the assistant" });
  await box.fill("every weekday at 9 find unanswered questions in Chat");
  await box.press("Enter");

  const card = page.locator(".chat-card").filter({ hasText: "Chat mentions" });
  await expect(card.getByText("Chat has no read tool turned on.")).toBeVisible();
  await card.getByRole("button", { name: "Turn on tools" }).click();

  // Only the read-only tool is offered; nothing is on until the click.
  await expect(card.getByText("It will use these read tools:")).toBeVisible();
  await expect(card.getByText("read_thread", { exact: true })).toBeVisible();
  await expect(card.getByText("post_reply", { exact: true })).toHaveCount(0);
  const before = await page.evaluate(() => window.cronbird.integrations.list());
  expect(before[0]?.integration.tools.every((t) => t.class === "blocked")).toBe(true);

  await card.getByRole("button", { name: "Turn on these read tools and create" }).click();
  await expect(page.getByRole("button", { name: "Try now" })).toBeVisible();

  const after = await page.evaluate(async () => ({
    tools: (await window.cronbird.integrations.list())[0]?.integration.tools.map((t) => [
      t.name,
      t.class,
    ]),
    automation: (await window.cronbird.automations.list())[0]?.automation,
  }));
  expect(Object.fromEntries(after.tools ?? [])).toEqual({
    read_thread: "read",
    post_reply: "blocked",
  });
  expect(after.automation?.readTools).toEqual([{ integrationId: "chat", tool: "read_thread" }]);
  expect(after.automation?.actionTools).toEqual([]);
  expect(after.automation?.enabled).toBe(true);

  await page.getByRole("button", { name: "Go to inbox" }).click();
  await expect(page.getByRole("tab", { name: /Inbox/ })).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => window.cronbird.settings.get())).toMatchObject({
    onboardingDone: true,
  });
});
