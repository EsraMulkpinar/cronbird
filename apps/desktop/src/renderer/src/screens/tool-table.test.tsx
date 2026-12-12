// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CronbirdApi, IntegrationView } from "../../../shared/api.js";
import { installApi } from "../test/render.js";
import { ToolTable } from "./integrations.js";

type Tool = IntegrationView["integration"]["tools"][number];

/** Tool 0 posts (no annotations, so it asks first); the rest only read. */
const view = (
  count: number,
  patch: (tool: Tool, i: number) => Tool = (t) => t,
): IntegrationView => ({
  integration: {
    id: "chat",
    name: "Chat",
    transport: { type: "stdio", command: "chat-mcp", args: [], secretEnv: [] },
    allowedLinkHosts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    tools: Array.from({ length: count }, (_, i) =>
      patch(
        {
          name: i === 0 ? "post_reply" : `read_thing_${i}`,
          description: i === 0 ? "Reply in a thread." : `Read thing ${i}.`,
          inputSchema: { type: "object" },
          ...(i === 0 ? {} : { annotations: { readOnlyHint: true } }),
          class: "blocked" as const,
          hash: `h${i}`,
          reviewedHash: null,
        },
        i,
      ),
    ),
  },
  connection: { state: "connected", toolCount: count },
  usedBy: [],
});

const openGroup = (name: RegExp) => userEvent.click(screen.getByRole("button", { name }));

describe("ToolTable", () => {
  it("groups tools into Reads and Makes changes, collapsed, with on/total counts", async () => {
    const v = view(3, (t, i) => (i === 1 ? { ...t, class: "read", reviewedHash: t.hash } : t));
    render(<ToolTable view={v} />);
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(screen.getByText("1/2 on")).toBeTruthy();
    expect(screen.getByText("0/1 on")).toBeTruthy();
    await openGroup(/^Reads/);
    expect(screen.getAllByRole("switch")).toHaveLength(2);
    await openGroup(/^Makes changes/);
    expect(screen.getByRole("switch", { name: "Allow Post reply" })).toBeTruthy();
  });

  it("turns on only the read tools that are off with the recommended button", async () => {
    const enableReadTools = vi.fn(async (_id: string, names: readonly string[]) => names);
    installApi({ integrations: { enableReadTools } } as unknown as CronbirdApi);
    const v = view(4, (t, i) => {
      if (i === 2) return { ...t, class: "read", reviewedHash: t.hash };
      // A read-only tool the user set to "asks first" stays as it is.
      if (i === 3) return { ...t, class: "write", reviewedHash: t.hash };
      return t;
    });
    render(<ToolTable view={v} />);
    await userEvent.click(screen.getByRole("button", { name: "Turn on read tools (1)" }));
    expect(enableReadTools).toHaveBeenCalledWith("chat", ["read_thing_1"]);
  });

  it("hides the recommended button when no read tool is off", () => {
    render(<ToolTable view={view(1)} />);
    expect(screen.queryByRole("button", { name: /Turn on read tools/ })).toBeNull();
  });

  it("shows changed tools in a banner that opens their group", async () => {
    const v = view(3, (t, i) => (i === 0 ? { ...t, class: "write", reviewedHash: "old" } : t));
    render(<ToolTable view={v} />);
    expect(screen.getByText("1 tool changed, so it was turned off.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("button", { name: "Turn back on (Asks first)" })).toBeTruthy();
    // Only the group with the changed tool opens.
    expect(screen.getAllByRole("switch")).toHaveLength(1);
  });

  it("shows a filter only for long lists, and opens groups with matches", async () => {
    const { unmount } = render(<ToolTable view={view(10)} />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    unmount();
    render(<ToolTable view={view(11)} />);
    await userEvent.type(screen.getByRole("searchbox", { name: "Filter tools" }), "reply");
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Reads/ })).toBeNull();
    await userEvent.type(screen.getByRole("searchbox"), "zzz");
    expect(screen.getByText("No matching tools.")).toBeTruthy();
  });

  it("shows one line per tool: the title and a switch, no description or label text", async () => {
    const v = view(2, (t, i) =>
      i === 1 ? { ...t, annotations: { title: "Find things", readOnlyHint: true } } : t,
    );
    render(<ToolTable view={v} />);
    await openGroup(/^Reads/);
    expect(screen.getByRole("switch", { name: "Allow Find things" })).toBeTruthy();
    expect(screen.queryByText("Allow Find things")).toBeNull();
    expect(screen.queryByText("Read thing 1.")).toBeNull();
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("keeps description, raw name and the 3-way choice behind a click on the title", async () => {
    render(<ToolTable view={view(1)} />);
    await openGroup(/^Makes changes/);
    expect(screen.queryByText("post_reply")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Post reply$/ }));
    expect(screen.getByText("post_reply")).toBeTruthy();
    expect(screen.getByText("Reply in a thread.")).toBeTruthy();
    expect(screen.getByRole("radiogroup")).toBeTruthy();
  });
});
