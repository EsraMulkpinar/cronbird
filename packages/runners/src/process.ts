import { type ChildProcess, spawn } from "node:child_process";
import { LogTail, redact } from "./log.js";

export interface ProcessOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  /** Written to stdin, which is then closed. */
  readonly stdin?: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  /** Removed from the log tail and from every line passed to `onLine`. */
  readonly secrets: readonly string[];
  /** Each complete stdout line, unredacted, for the runner's own parsing. */
  readonly onStdoutLine?: (line: string) => void;
  /**
   * Turns a stdout line into what the run log shows (e.g. a one-line summary
   * of a JSON event); null hides it. Default: the line itself.
   */
  readonly formatStdoutLine?: (line: string) => string | null;
  /** Each output line as the run log shows it (stdout formatted, stderr raw), redacted. */
  readonly onLog?: (line: string) => void;
  /** How long to wait after SIGTERM before SIGKILL. */
  readonly killGraceMs?: number;
}

export interface ProcessResult {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly timedOut: boolean;
  readonly aborted: boolean;
  /** Set when the process could not be started at all. */
  readonly spawnError?: Error;
  readonly stderr: string;
  readonly logTail: string;
}

const MAX_STDERR = 64 * 1024;

/**
 * Runs a provider CLI to completion with a time limit and abort support.
 *
 * The child gets its own process group (POSIX) so that a timeout or abort
 * kills everything it started, not just the top process; on Windows the tree
 * is killed with `taskkill /T /F`.
 */
export function runProcess(opts: ProcessOptions): Promise<ProcessResult> {
  const tail = new LogTail(opts.secrets);
  const { command, args } = windowsShim(opts.command, opts.args);
  return new Promise((resolve) => {
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let stderr = "";
    let child: ChildProcess;

    const finish = (result: Omit<ProcessResult, "timedOut" | "aborted" | "stderr" | "logTail">) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(hardStop);
      opts.signal?.removeEventListener("abort", onAbort);
      resolve({
        ...result,
        timedOut,
        aborted,
        stderr: redact(stderr, opts.secrets),
        logTail: tail.toString(),
      });
    };

    if (opts.signal?.aborted) {
      aborted = true;
      tail.line("Run cancelled before it started.");
      resolve({
        exitCode: null,
        signal: null,
        timedOut,
        aborted,
        stderr: "",
        logTail: tail.toString(),
      });
      return;
    }

    try {
      child = spawn(command, args, {
        cwd: opts.cwd,
        env: opts.env,
        stdio: ["pipe", "pipe", "pipe"],
        detached: process.platform !== "win32",
        windowsHide: true,
        windowsVerbatimArguments: command !== opts.command,
      });
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      tail.line(`Could not start ${opts.command}: ${err.message}`);
      resolve({
        exitCode: null,
        signal: null,
        timedOut,
        aborted,
        spawnError: err,
        stderr: "",
        logTail: tail.toString(),
      });
      return;
    }

    let hardStop: NodeJS.Timeout | undefined;
    const kill = () => {
      killTree(child, opts.killGraceMs ?? 2000);
      // A grandchild that keeps our pipes open would delay 'close' forever.
      hardStop = setTimeout(
        () => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          finish({ exitCode: child.exitCode, signal: child.signalCode });
        },
        (opts.killGraceMs ?? 2000) + 3000,
      );
    };
    const timer = setTimeout(() => {
      timedOut = true;
      tail.line(`Run stopped: time limit of ${Math.round(opts.timeoutMs / 1000)} s reached.`);
      kill();
    }, opts.timeoutMs);
    const onAbort = () => {
      if (timedOut || aborted) return;
      aborted = true;
      tail.line("Run cancelled.");
      kill();
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    const lines = (stream: NodeJS.ReadableStream | null, isStdout: boolean) => {
      if (!stream) return;
      let partial = "";
      stream.setEncoding("utf8");
      const emit = (raw: string) => {
        let shown: string | null = raw;
        if (isStdout) {
          opts.onStdoutLine?.(raw);
          shown = opts.formatStdoutLine ? opts.formatStdoutLine(raw) : raw;
        }
        if (shown === null || shown.length === 0) return;
        tail.line(shown);
        opts.onLog?.(redact(shown, opts.secrets));
      };
      stream.on("data", (chunk: string) => {
        if (!isStdout && stderr.length < MAX_STDERR) stderr += chunk;
        partial += chunk;
        const parts = partial.split(/\r?\n/);
        partial = parts.pop() ?? "";
        for (const line of parts) emit(line);
      });
      stream.on("end", () => {
        if (partial.length > 0) emit(partial);
        partial = "";
      });
    };
    lines(child.stdout, true);
    lines(child.stderr, false);

    child.on("error", (err) => {
      tail.line(`Could not start ${opts.command}: ${err.message}`);
      finish({ exitCode: null, signal: null, spawnError: err });
    });
    child.on("close", (code, signal) => finish({ exitCode: code, signal }));

    // A CLI that exits before reading stdin makes the write fail with EPIPE.
    child.stdin?.on("error", () => {});
    child.stdin?.end(opts.stdin ?? "");
  });
}

/** Kills a process and everything it started. */
export function killTree(child: ChildProcess, graceMs: number): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === "win32") {
    // /T: the whole tree, /F: force. There is no graceful signal on Windows.
    const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    killer.on("error", () => child.kill());
    return;
  }
  const signalGroup = (sig: NodeJS.Signals) => {
    try {
      process.kill(-pid, sig);
    } catch {
      try {
        child.kill(sig);
      } catch {
        // Already gone.
      }
    }
  };
  signalGroup("SIGTERM");
  const timer = setTimeout(() => signalGroup("SIGKILL"), graceMs);
  timer.unref();
}

/**
 * On Windows, npm installs CLIs as `.cmd` shims, which Node cannot spawn
 * without a shell. Run them through `cmd.exe` with every argument quoted and
 * cmd's metacharacters escaped, so nothing in an argument is interpreted.
 */
export function windowsShim(
  command: string,
  args: readonly string[],
  platform = process.platform,
): { command: string; args: string[] } {
  if (platform !== "win32" || !/\.(cmd|bat)$/i.test(command)) {
    return { command, args: [...args] };
  }
  // The command itself is parsed by cmd.exe once: escape, do not quote.
  const exe = command.replace(CMD_META, "^$1");
  const line = [exe, ...args.map(quoteForCmd)].join(" ");
  return { command: "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`] };
}

const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/** Quotes one argument for a `.cmd` shim run by cmd.exe (same rules as cross-spawn). */
export function quoteForCmd(arg: string): string {
  // MSVCRT quoting: double the backslashes before a quote, escape the quote.
  let quoted = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  quoted = `"${quoted}"`;
  // cmd.exe metacharacters, escaped twice because the shim passes them on again.
  return quoted.replace(CMD_META, "^$1").replace(CMD_META, "^$1");
}
