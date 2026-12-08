export interface CronbirdApi {
  readonly platform: string;
}

declare global {
  interface Window {
    readonly cronbird: CronbirdApi;
  }
}
