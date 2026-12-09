import { defineProject } from "vitest/config";

export default defineProject({
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    name: "desktop",
    // Main-process tests run on node; renderer tests opt into happy-dom with a
    // `// @vitest-environment happy-dom` comment at the top of the file.
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // Whole-window flows (first run, onboarding) click through many screens.
    testTimeout: 15_000,
  },
});
