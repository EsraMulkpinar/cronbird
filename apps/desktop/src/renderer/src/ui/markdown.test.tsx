// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown, plainMarkdown } from "./markdown.js";

describe("Markdown", () => {
  it("renders headings, lists, emphasis, code and links as elements", () => {
    const { container } = render(
      <Markdown
        text={
          "## Today\n\n**2 important**, _one_ *urgent*\n- first `x`\n- second\n\n1. one\n2. two\n\n> quoted\n\n[PR #42](https://github.com/acme/web/pull/42)"
        }
      />,
    );
    expect(container.querySelector(".md-h strong")?.textContent).toBe("Today");
    expect(container.querySelectorAll("strong")[1]?.textContent).toBe("2 important");
    expect([...container.querySelectorAll("em")].map((e) => e.textContent)).toEqual([
      "one",
      "urgent",
    ]);
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
    expect(container.querySelector("code")?.textContent).toBe("x");
    expect(container.querySelector("blockquote")?.textContent).toBe("quoted");
    const link = screen.getByText("PR #42");
    expect(link.getAttribute("title")).toBe("https://github.com/acme/web/pull/42");
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).not.toMatch(/\*\*|##|\]\(/);
  });

  it("never renders HTML from the text", () => {
    const { container } = render(<Markdown text={'<img src=x onerror="alert(1)"> **b**'} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img");
  });

  it("leaves snake_case and lone stars alone", () => {
    const { container } = render(<Markdown text="call search_pull_requests * 2" />);
    expect(container.textContent).toBe("call search_pull_requests * 2");
    expect(container.querySelector("em")).toBeNull();
  });

  it("keeps fenced code as it is", () => {
    const { container } = render(<Markdown text={"```\n**not bold**\n```"} />);
    expect(container.querySelector("pre")?.textContent).toBe("**not bold**");
  });
});

describe("plainMarkdown", () => {
  it("strips the marks from one line", () => {
    expect(plainMarkdown("## **Urgent:** see `x` and [PR](https://x.example)")).toBe(
      "Urgent: see x and PR",
    );
    expect(plainMarkdown("- item with snake_case_name")).toBe("item with snake_case_name");
  });
});
