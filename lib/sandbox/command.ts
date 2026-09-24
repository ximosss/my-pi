import { sandboxBackendForPlatform } from "./backend";
import type { SandboxPolicy, WrappedCommand } from "./types";

export class SandboxUnavailableError extends Error {
  readonly code = "SANDBOX_UNAVAILABLE";

  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "SandboxUnavailableError";
  }
}

/**
 * Wrap a command in the current platform backend. `off` is the only mode that
 * may deliberately return the host command unchanged.
 */
export async function wrapSandboxedCommand(
  command: string,
  args: readonly string[],
  policy: SandboxPolicy,
  cwd?: string,
): Promise<WrappedCommand> {
  if (policy.mode === "off") return { command, args: [...args] };
  const backend = sandboxBackendForPlatform();
  if (!backend) {
    throw new SandboxUnavailableError(`Sandbox is not supported on ${process.platform}; refusing to run command on the host`);
  }
  try {
    return await backend.wrapCommand(command, args, policy, cwd);
  } catch (error) {
    if (error instanceof SandboxUnavailableError) throw error;
    throw new SandboxUnavailableError(error instanceof Error ? error.message : String(error), error);
  }
}
