import { ciDemo } from "./ci.js";
import { gmailDemo } from "./gmail.js";
import { mentionsDemo } from "./mentions.js";
import { overviewDemo, reviewDemo } from "./review.js";
import { sentryDemo } from "./sentry.js";
import { todayDemo } from "./today.js";
import type { Demo, DemoName } from "./types.js";
import { weeklyDemo } from "./weekly.js";

export type { Demo, DemoAutomation, DemoName, DemoToolRef } from "./types.js";
export { DEMO_NAMES } from "./types.js";

const DEMOS: Readonly<Record<DemoName, (tr: boolean) => Demo>> = {
  sentry: sentryDemo,
  ci: ciDemo,
  mentions: mentionsDemo,
  weekly: weeklyDemo,
  today: todayDemo,
  gmail: gmailDemo,
  review: reviewDemo,
  overview: overviewDemo,
};

export function demoData(name: DemoName, tr: boolean): Demo {
  return DEMOS[name](tr);
}
