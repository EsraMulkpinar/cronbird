import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { CronbirdApi } from "../../shared/api.js";
import { App } from "./app.js";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root is missing from index.html");
const container = root;

function render() {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

// In Electron the preload script provides the bridge. Opened in a plain
// browser (`pnpm dev:web`) there is none, so an in-memory mock stands in.
if ((window as { cronbird?: CronbirdApi }).cronbird === undefined) {
  import("./dev/mock-api.js").then(({ createMockApi }) => {
    const params = new URLSearchParams(window.location.search);
    Object.defineProperty(window, "cronbird", {
      value: createMockApi({ onboardingDone: !params.has("onboarding") }),
      configurable: true,
    });
    render();
  }, console.error);
} else {
  render();
}
