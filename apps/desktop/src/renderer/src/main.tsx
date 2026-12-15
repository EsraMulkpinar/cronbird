import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { CronbirdApi } from "../../shared/api.js";
import { App } from "./app.js";
import "@fontsource-variable/instrument-sans";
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

if ((window as { cronbird?: CronbirdApi }).cronbird !== undefined) {
  // The window has macOS traffic lights over the sidebar (hiddenInset title bar).
  if (/Mac/.test(navigator.userAgent)) document.documentElement.dataset.platform = "mac";
  render();
} else if (import.meta.env.DEV) {
  // Opened in a plain browser (`pnpm dev:web`) there is no preload bridge, so an
  // in-memory mock stands in. `import.meta.env.DEV` is false in a production
  // build, so this branch and the mock are left out of the bundle.
  import("./dev/mock-api.js").then(({ createMockApi, isDemoName }) => {
    const params = new URLSearchParams(window.location.search);
    const theme = params.get("theme");
    const lang = params.get("lang");
    const demo = params.get("demo");
    Object.defineProperty(window, "cronbird", {
      value: createMockApi({
        onboardingDone: !params.has("onboarding"),
        heavy: params.has("heavy"),
        ...(demo === "jira" ? { demo: "jira" as const } : {}),
        ...(isDemoName(demo) ? { demo, demoFresh: params.has("fresh") } : {}),
        ...(lang === "en" || lang === "tr" ? { language: lang } : {}),
        ...(theme === "light" || theme === "dark" ? { theme } : {}),
      }),
      configurable: true,
    });
    render();
  }, console.error);
} else {
  throw new Error("The preload bridge is missing.");
}
