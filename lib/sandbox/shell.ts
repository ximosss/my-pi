import { spawn } from "node:child_process";
import { getShellConfig } from "@earendil-works/pi-coding-agent";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { wrapSandboxedCommand } from "./command";
import type { SandboxPolicy, WrappedCommand } from "./types";

const MAX_TIMEOUT_MS = 2_147_483_647;

function timeoutMilliseconds(timeout: number | undefined): number | undefined {
  if (timeout === undefined) return undefined;
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout * 1000 > MAX_TIMEOUT_MS) {
    throw new Error(`Invalid timeout: must be between 0 and ${MAX_TIMEOUT_MS / 1000} seconds`);
  }
  return timeout * 1000;
}

function killProcessGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try { process.kill(pid, "SIGTERM"); } catch { /* Process already exited. */ }
  }
}

export async function executeWrappedCommand(
  wrapped: WrappedCommand,
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    stdin?: string;
    onData: (data: Buffer) => void;
    signal?: AbortSignal;
    timeout?: number;
  },
): Promise<{ exitCode: number | null }> {
  const timeoutMs = timeoutMilliseconds(options.timeout);
  if (options.signal?.aborted) throw new Error("aborted");

  const child = spawn(wrapped.command, wrapped.args, {
    cwd: options.cwd,
    detached: process.platform !== "win32",
    env: { ...options.env, ...wrapped.env },
    stdio: [options.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdout?.on("data", options.onData);
  child.stderr?.on("data", options.onData);
  if (options.stdin !== undefined) {
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.stdin);
  }

  let timedOut = false;
  let timer: NodeJS.Timeout | undefined;
  const abort = () => killProcessGroup(child.pid);
  if (timeoutMs !== undefined) {
    timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child.pid);
    }, timeoutMs);
  }
  options.signal?.addEventListener("abort", abort, { once: true });

  try {
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code));
    });
    if (options.signal?.aborted) throw new Error("aborted");
    if (timedOut) throw new Error(`timeout:${options.timeout}`);
    return { exitCode };
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
    await wrapped.cleanup?.();
  }
}

export function createSandboxedBashOperations(options: {
  policy: SandboxPolicy;
  shellPath?: string;
}): BashOperations {
  return {
    async exec(command, cwd, executionOptions) {
      const shell = getShellConfig(options.shellPath);
      const fromStdin = shell.commandTransport === "stdin";
      const wrapped = await wrapSandboxedCommand(
        shell.shell,
        fromStdin ? shell.args : [...shell.args, command],
        options.policy,
        cwd,
      );
      return executeWrappedCommand(wrapped, {
        cwd,
        env: executionOptions.env ?? process.env,
        ...(fromStdin ? { stdin: command } : {}),
        onData: executionOptions.onData,
        signal: executionOptions.signal,
        timeout: executionOptions.timeout,
      });
    },
  };
}
