import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { normalizeSandboxPolicy, sandboxAccessibleReadRoots, sandboxAccessibleWriteRoots, sandboxTemporaryRoots } from "./policy";
import { assertCanReadPath } from "./path-policy";
import { sandboxProtectedPaths } from "./protected-paths";
import type { SandboxBackend, SandboxCapability, SandboxPolicy, WrappedCommand } from "./types";

const execFileAsync = promisify(execFile);
const SYSTEM_READ_ROOTS = [
  "/System",
  "/usr",
  "/bin",
  "/sbin",
  "/Library",
  "/etc",
  "/private/etc",
  "/dev",
  // Apple's Git shim consults this directory before locating the active
  // Command Line Tools installation.
  "/var/select",
  "/private/var/select",
  // Keep package-manager runtimes available without exposing the rest of the
  // user's home directory. This matches the system roots exposed by bwrap.
  "/opt",
  "/nix",
];
const WRITABLE_DEVICES = ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", "/dev/tty"];
const PTY_IOCTL_RULE = [
  "(allow file-ioctl",
  '  (literal "/dev/tty")',
  '  (literal "/dev/ptmx")',
  '  (regex #"^/dev/ttys[0-9]+$")',
  ")",
].join("\n");

function seatbeltString(value: string): string {
  return JSON.stringify(value);
}

function subpathRule(operation: string, root: string): string {
  return `(${operation} (subpath ${seatbeltString(root)}))`;
}

function ancestorMetadataRules(roots: Iterable<string>): string[] {
  const ancestors = new Set<string>();
  for (const root of roots) {
    let current = dirname(root);
    while (current !== "/" && !ancestors.has(current)) {
      ancestors.add(current);
      current = dirname(current);
    }
  }
  return [...ancestors].map((path) => `(allow file-read-metadata (literal ${seatbeltString(path)}))`);
}

export function buildSeatbeltProfile(policy: SandboxPolicy, temporaryRoot: string): string {
  const accessibleRoots = sandboxAccessibleReadRoots(policy);
  const readRoots = new Set([...SYSTEM_READ_ROOTS, ...accessibleRoots, temporaryRoot]);
  const writeRoots = new Set([...sandboxAccessibleWriteRoots(policy), temporaryRoot]);
  const protectedPaths = sandboxProtectedPaths(policy);
  return [
    "(version 1)",
    "(deny default)",
    "(allow process*)",
    "(allow sysctl-read)",
    // macOS tools commonly inspect the filesystem root while resolving cwd.
    // A literal rule exposes only the root directory itself, not its trees.
    '(allow file-read* (literal "/"))',
    ...ancestorMetadataRules(readRoots),
    ...[...readRoots].map((root) => subpathRule("allow file-read*", root)),
    ...[...writeRoots].map((root) => subpathRule("allow file-write*", root)),
    ...protectedPaths.map(({ path, directory }) => (
      directory
        ? subpathRule("deny file-write*", path)
        : `(deny file-write* (literal ${seatbeltString(path)}))`
    )),
    ...WRITABLE_DEVICES.map((device) => `(allow file-write* (literal ${seatbeltString(device)}))`),
    // zsh and other interactive shells use tcsetpgrp/ioctl on the inherited
    // slave PTY for job control. Keep this device-scoped instead of allowing
    // arbitrary file ioctls or granting permission to allocate nested PTYs.
    PTY_IOCTL_RULE,
    ...(policy.network ? ["(allow network*)"] : []),
  ].join("\n");
}

async function createTemporaryRoot(): Promise<string> {
  // /var is a symlink to /private/var on macOS. Seatbelt compares canonical
  // kernel paths, so use the resolved spelling in both the profile and env.
  return realpath(await mkdtemp(join(tmpdir(), "pi-web-sandbox-")));
}

let capabilityPromise: Promise<SandboxCapability> | undefined;

export class SeatbeltBackend implements SandboxBackend {
  available(): Promise<SandboxCapability> {
    capabilityPromise ??= (async () => {
      if (process.platform !== "darwin") {
        return { available: false, backend: null, reason: "Seatbelt is only supported on macOS" };
      }
      let probeRoot: string | undefined;
      try {
        probeRoot = await createTemporaryRoot();
        const profile = buildSeatbeltProfile({
          mode: "workspace-write",
          projectRoot: probeRoot,
          network: false,
        }, probeRoot);
        await execFileAsync("/usr/bin/sandbox-exec", [
          "-p", profile,
          "/bin/zsh", "-fc", 'pwd > /dev/null; : > "$HOME/probe"',
        ], {
          cwd: probeRoot,
          env: { ...process.env, HOME: probeRoot, TMPDIR: probeRoot },
          timeout: 5_000,
        });
        return { available: true, backend: "seatbelt" };
      } catch (error) {
        return {
          available: false,
          backend: "seatbelt",
          reason: `sandbox-exec could not start: ${error instanceof Error ? error.message : String(error)}`,
          installHint: "This macOS version does not provide a usable /usr/bin/sandbox-exec. Sandbox cannot be enabled.",
        };
      } finally {
        if (probeRoot) await rm(probeRoot, { recursive: true, force: true });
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
    const temporaryRoot = await createTemporaryRoot();
    const persistentTmp = [...sandboxTemporaryRoots(normalized)][0] ?? temporaryRoot;
    return {
      command: "/usr/bin/sandbox-exec",
      args: ["-p", buildSeatbeltProfile(normalized, temporaryRoot), command, ...args],
      // HOME remains private to this command, while TMPDIR points at the host's
      // persistent per-user temporary directory so successive calls can share
      // scratch files.
      env: { HOME: temporaryRoot, TMPDIR: persistentTmp },
      cleanup: () => rm(temporaryRoot, { recursive: true, force: true }),
    };
  }
}
