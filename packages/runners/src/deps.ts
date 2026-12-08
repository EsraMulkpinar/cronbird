export interface RunnerDeps {
  /**
   * Override executable lookup (tests). Default: PATH plus common install
   * directories, because GUI apps on macOS do not inherit the shell PATH.
   */
  findExecutable?(name: string): Promise<string | null>;
  /** The OpenAI API key from the OS keychain, or null if none is stored. */
  getOpenAiKey(): Promise<string | null>;
  /** Base environment for child processes; runners pass on only what they need. */
  env: NodeJS.ProcessEnv;
  /** Override the OpenAI API base URL (tests, compatible proxies). */
  openAiBaseUrl?: string;
}
