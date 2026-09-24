import { execFile } from "node:child_process";
import { wrapSandboxedCommand } from "./command";
import type { SandboxPolicy } from "./types";

export interface SandboxedExecFileOptions {
  cwd: string;
  policy: SandboxPolicy;
  env?: NodeJS.ProcessEnv;
  timeout?: number;
  maxBuffer?: number;
}

/** Execute an argv-based command through the same fail-closed OS backend as shells. */
export async function execFileSandboxed(
  command: string,
  args: readonly string[],
  options: SandboxedExecFileOptions,
): Promise<{ stdout: string; stderr: string }> {
  const wrapped = await wrapSandboxedCommand(command, args, options.policy, options.cwd);
  try {
    return await new Promise((resolve, reject) => {
      execFile(wrapped.command, wrapped.args, {
        cwd: options.cwd,
        env: { ...(options.env ?? process.env), ...wrapped.env },
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        encoding: "utf8",
      }, (error, stdout, stderr) => {
        if (error) reject(error);
        else resolve({ stdout, stderr });
      });
    });
  } finally {
    await wrapped.cleanup?.();
  }
}
