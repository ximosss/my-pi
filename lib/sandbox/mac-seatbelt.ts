import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { normalizeSandboxPolicy, sandboxReadRoots, sandboxWriteRoots } from "./policy";
import { assertCanReadPath } from "./path-policy";
import type { SandboxBackend, SandboxCapability, SandboxPolicy, WrappedCommand } from "./types";

const execFileAsync = promisify(execFile);
const SYSTEM_READ_ROOTS = ["/System", "/usr", "/bin", "/sbin", "/Library", "/private/etc", "/dev"];

function seatbeltString(value: string): string {
  return JSON.stringify(value);
}

function subpathRule(operation: string, root: string): string {
  return `(${operation} (subpath ${seatbeltString(root)}))`;
}

export function buildSeatbeltProfile(policy: SandboxPolicy, temporaryRoot: string): string {
  const readRoots = new Set([...SYSTEM_READ_ROOTS, ...sandboxReadRoots(policy), temporaryRoot]);
  const writeRoots = new Set([...sandboxWriteRoots(policy), temporaryRoot]);
  return [
    "(version 1)",
    "(deny default)",
    "(allow process*)",
    "(allow sysctl-read)",
    ...[...readRoots].map((root) => subpathRule("allow file-read*", root)),
    ...[...writeRoots].map((root) => subpathRule("allow file-write*", root)),
    ...(policy.network ? ["(allow network*)"] : []),
  ].join("\n");
}

let capabilityPromise: Promise<SandboxCapability> | undefined;

export class SeatbeltBackend implements SandboxBackend {
  available(): Promise<SandboxCapability> {
    capabilityPromise ??= (async () => {
      if (process.platform !== "darwin") {
        return { available: false, backend: null, reason: "Seatbelt is only supported on macOS" };
      }
      try {
        await execFileAsync("/usr/bin/sandbox-exec", [
          "-p", "(version 1) (allow default) (deny network*)",
          "/usr/bin/true",
        ], { timeout: 5_000 });
        return { available: true, backend: "seatbelt" };
      } catch (error) {
        return {
          available: false,
          backend: "seatbelt",
          reason: `sandbox-exec could not start: ${error instanceof Error ? error.message : String(error)}`,
          installHint: "This macOS version does not provide a usable /usr/bin/sandbox-exec. Sandbox cannot be enabled.",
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
    assertCanReadPath(normalized, cwd ?? normalized.worktreeRoot ?? normalized.projectRoot);
    const temporaryRoot = await mkdtemp(join(tmpdir(), "pi-web-sandbox-"));
    return {
      command: "/usr/bin/sandbox-exec",
      args: ["-p", buildSeatbeltProfile(normalized, temporaryRoot), command, ...args],
      env: { HOME: temporaryRoot, TMPDIR: temporaryRoot },
      cleanup: () => rm(temporaryRoot, { recursive: true, force: true }),
    };
  }
}
