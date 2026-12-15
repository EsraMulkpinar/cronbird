import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { reposIn, toProject } from "./projects.js";

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "cronbird-projects-")));
  for (const repo of ["web", "api"]) mkdirSync(join(dir, repo, ".git"), { recursive: true });
  mkdirSync(join(dir, "notes"));
  mkdirSync(join(dir, "deep", "inner", ".git"), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("reposIn", () => {
  it("takes the folder itself when it is a repository", () => {
    expect(reposIn(join(dir, "web"))).toEqual([join(dir, "web")]);
  });

  it("takes the repositories directly inside, and looks no deeper", () => {
    expect(reposIn(dir)).toEqual([join(dir, "api"), join(dir, "web")]);
  });

  it("finds nothing in a plain or missing folder", () => {
    expect(reposIn(join(dir, "notes"))).toEqual([]);
    expect(reposIn(join(dir, "gone"))).toEqual([]);
  });
});

describe("toProject", () => {
  it("names a repository and drops one that is gone", () => {
    expect(toProject(join(dir, "web"))).toMatchObject({ name: "web", path: join(dir, "web") });
    expect(toProject(join(dir, "notes"))).toBeNull();
  });
});
