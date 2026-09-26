import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { normalizeSandboxPolicy, sandboxReadRoots, sandboxTemporaryRoots, sandboxWriteRoots } from "./policy";
import { assertCanReadPath } from "./path-policy";
import { existingSandboxProtectedPaths } from "./protected-paths";
import type { SandboxBackend, SandboxCapability, SandboxPolicy, WrappedCommand } from "./types";

const execFileAsync = promisify(execFile);
const SYSTEM_READ_ROOTS = ["/usr", "/bin", "/sbin", "/lib", "/lib64", "/etc", "/opt", "/nix"];

function bindArgs(flag: "--ro-bind" | "--bind", roots: Iterable<string>): string[] {
  return [...roots].flatMap((root) => [flag, root, root]);
}

export function buildBubblewrapArgs(
  command: string,
  args: readonly string[],
  policy: SandboxPolicy,
  pathExists: (path: string) => boolean = existsSync,
  cwd: string = policy.worktreeRoot ?? policy.projectRoot,
): string[] {
  const readRoots = sandboxReadRoots(policy);
  const writeRoots = sandboxWriteRoots(policy);
  const readOnlyWorkspaceRoots = new Set([...readRoots].filter((root) => !writeRoots.has(root)));
  const systemRoots = SYSTEM_READ_ROOTS.filter(pathExists);
  const temporaryRoots = [...sandboxTemporaryRoots(policy)].filter(pathExists);
  const hasPersistentSlashTmp = temporaryRoots.includes("/tmp");
  const sandboxTmp = hasPersistentSlashTmp ? "/tmp" : temporaryRoots[0] ?? "/tmp";
  const protectedPaths = existingSandboxProtectedPaths(policy, pathExists).map(({ path }) => path);

  return [
    "--die-with-parent",
    "--new-session",
    "--unshare-user",
    "--unshare-ipc",
    "--unshare-pid",
    "--unshare-uts",
    ...(policy.network ? [] : ["--unshare-net"]),
    "--tmpfs", "/",
    ...bindArgs("--ro-bind", systemRoots),
    "--dev", "/dev",
    "--proc", "/proc",
    // Keep host temporary files across separate tool calls, matching Codex's
    // default writable-root behavior. Mount workspace roots afterwards so a
    // read-only Project nested under /tmp cannot be modified through the
    // broader temporary-directory bind.
    ...(!hasPersistentSlashTmp ? ["--tmpfs", "/tmp"] : []),
    ...bindArgs("--bind", temporaryRoots),
    "--tmpfs", "/pi-home",
    "--setenv", "HOME", "/pi-home",
    "--setenv", "TMPDIR", sandboxTmp,
    ...bindArgs("--ro-bind", readOnlyWorkspaceRoots),
    ...bindArgs("--bind", writeRoots),
    // Re-mount existing authority-bearing files after writable workspace
    // binds. Prospective paths are still denied by built-in file tools and the
    // approval guard; macOS can additionally deny them before they exist.
    ...bindArgs("--ro-bind", protectedPaths),
    "--chdir", cwd,
    "--",
    command,
    ...args,
  ];
}

let capabilityPromise: Promise<SandboxCapability> | undefined;

export class BubblewrapBackend implements SandboxBackend {
  available(): Promise<SandboxCapability> {
    capabilityPromise ??= (async () => {
      if (process.platform !== "linux") {
        return { available: false, backend: null, reason: "Bubblewrap is only supported on Linux" };
      }
      try {
        await execFileAsync("bwrap", [
          "--die-with-parent",
          "--unshare-user",
          "--unshare-net",
          "--ro-bind", "/", "/",
          "--", "/bin/true",
        ], { timeout: 5_000 });
        return { available: true, backend: "bubblewrap" };
      } catch (error) {
        return {
          available: false,
          backend: "bubblewrap",
          reason: `Bubblewrap could not start: ${error instanceof Error ? error.message : String(error)}`,
          installHint: "Install bubblewrap (for example: sudo apt install bubblewrap) and ensure unprivileged user namespaces are enabled.",
        };
      }
    })();
    return capabilityPromise;
  }

  async wrapCommand(command: string, args: readonly string[], policy: SandboxPolicy, cwd?: string): Promise<WrappedCommand> {
    if (policy.mode === "off") return { command, args: [...args] };
    const capability = await this.available();
    if (!capability.available) throw new Error([capability.reason, capability.installHint].filter(Boolean).join(" "));
    const normalized = normalizeSandboxPolicy(policy);
    const commandCwd = cwd ?? normalized.worktreeRoot ?? normalized.projectRoot;
    assertCanReadPath(normalized, commandCwd);
    return { command: "bwrap", args: buildBubblewrapArgs(command, args, normalized, existsSync, commandCwd) };
  }
}
