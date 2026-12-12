import { ciDemo } from "./ci.js";
import { sentryDemo } from "./sentry.js";
import type { Demo, DemoName } from "./types.js";

export type { Demo, DemoAutomation, DemoName } from "./types.js";
export { DEMO_NAMES } from "./types.js";

const DEMOS: Readonly<Record<DemoName, (tr: boolean) => Demo>> = {
  sentry: sentryDemo,
  ci: ciDemo,
};

export function demoData(name: DemoName, tr: boolean): Demo {
  return DEMOS[name](tr);
}
