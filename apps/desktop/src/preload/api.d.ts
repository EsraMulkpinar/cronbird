import type { CronbirdApi } from "../shared/api.js";

declare global {
  interface Window {
    readonly cronbird: CronbirdApi;
  }
}
