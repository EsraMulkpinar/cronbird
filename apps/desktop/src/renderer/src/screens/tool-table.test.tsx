// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { IntegrationView } from "../../../shared/api.js";
import "../test/render.js";
import { ToolTable } from "./integrations.js";

const view = (count: number): IntegrationView => ({
  integration: {
    id: "chat",
    name: "Chat",
    transport: { type: "stdio", command: "chat-mcp", args: [], secretEnv: [] },
    allowedLinkHosts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    tools: Array.from({ length: count }, (_, i) => ({
      name: i === 0 ? "post_reply" : `read_thing_${i}`,
      description: i === 0 ? "Reply in a thread." : `Read thing ${i}.`,
      inputSchema: { type: "object" },
      class: "blocked" as const,
      hash: `h${i}`,
      reviewedHash: null,
    })),
  },
  connection: { state: "connected", toolCount: count },
  usedBy: [],
});

describe("ToolTable", () => {
  it("shows a filter only for long lists", () => {
    render(<ToolTable view={view(8)} />);
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("filters by name or description", async () => {
    render(<ToolTable view={view(9)} />);
    expect(screen.getAllByRole("switch")).toHaveLength(9);
    await userEvent.type(screen.getByRole("searchbox", { name: "Filter tools" }), "reply");
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    expect(screen.getByText("Post reply")).toBeTruthy();
    await userEvent.type(screen.getByRole("searchbox"), "zzz");
    expect(screen.getByText("No matching tools.")).toBeTruthy();
  });

  it("shows a plain Off switch per tool and the server's title when it has one", () => {
    const v = view(2);
    const titled = {
      ...v,
      integration: {
        ...v.integration,
        tools: v.integration.tools.map((t, i) =>
          i === 1 ? { ...t, annotations: { title: "Find things", readOnlyHint: true } } : t,
        ),
      },
    };
    render(<ToolTable view={titled} />);
    const switches = screen.getAllByRole("switch");
    expect(switches.map((s) => s.getAttribute("aria-checked"))).toEqual(["false", "false"]);
    expect(screen.getByRole("switch", { name: "Allow Find things" })).toBeTruthy();
    // The 3-way choice waits in the details.
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("keeps raw name and schema behind the details button", async () => {
    render(<ToolTable view={view(1)} />);
    expect(screen.queryByText("post_reply")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Details for Post reply" }));
    expect(screen.getByText("post_reply")).toBeTruthy();
  });
});
