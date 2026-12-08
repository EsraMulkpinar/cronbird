import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "runners",
    environment: "node",
  },
});
