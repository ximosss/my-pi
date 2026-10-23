import { isAbsolute, relative, resolve, sep } from "node:path";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { codexDocumentReadRoots } from "../codex-documents";
import { SANDBOX_MODES } from "./types";
import type { SandboxMode, SandboxPolicy, SandboxProjectSettings } from "./types";

const MODE_SET = new Set<string>(SANDBOX_MODES);

// Missing settings belong to legacy Projects and must preserve their historical
// host-execution behavior. Newly registered Projects use the safer default
// below when a sandbox backend is available.
export const DEFAULT_SANDBOX_SETTINGS: SandboxProjectSettings = {
  mode: "off",
  network: false,
};

export const NEW_PROJECT_SANDBOX_SETTINGS: SandboxProjectSettings = {
  mode: "workspace-write",
  network: false,
};

export function isSandboxMode(value: unknown): value is SandboxMode {
  return typeof value === "string" && MODE_SET.has(value);
}

export function parseSandboxProjectSettings(value: unknown): SandboxProjectSettings {
  if (value === undefined) return { ...DEFAULT_SANDBOX_SETTINGS };
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid Sandbox settings");
  }
  const candidate = value as { mode?: unknown; network?: unknown };
  if (!isSandboxMode(candidate.mode) || typeof candidate.network !== "boolean") {
    throw new Error("Invalid Sandbox settings");
  }
  return { mode: candidate.mode, network: candidate.network };
}

function canonicalRoot(value: unknown, label: string): string {
  if (typeof value !== "string" || !value || !isAbsolute(value)) {
    throw new Error(`${label} must be an absolute path`);
  }
  try {
    return realpathSync(resolve(value));
  } catch {
    throw new Error(`${label} does not exist or cannot be resolved`);
  }
}

/** Validate and canonicalize a policy at the boundary where it becomes active. */
export function normalizeSandboxPolicy(value: SandboxPolicy): SandboxPolicy {
  if (!isSandboxMode(value.mode)) throw new Error("Invalid Sandbox mode");
  if (typeof value.network !== "boolean") throw new Error("Sandbox network must be a boolean");
  const projectRoot = canonicalRoot(value.projectRoot, "Sandbox project root");
  const worktreeRoot = value.worktreeRoot === undefined
    ? undefined
    : canonicalRoot(value.worktreeRoot, "Sandbox worktree root");
  return {
    mode: value.mode,
    projectRoot,
    ...(worktreeRoot === undefined ? {} : { worktreeRoot }),
    network: value.network,
  };
}

export function sandboxReadRoots(policy: SandboxPolicy): Set<string> {
  return new Set([policy.projectRoot, ...(policy.worktreeRoot ? [policy.worktreeRoot] : [])]);
}

export function sandboxWriteRoots(policy: SandboxPolicy): Set<string> {
  return policy.mode === "workspace-write" ? sandboxReadRoots(policy) : new Set();
}

/**
 * Persistent host temporary directories exposed to sandboxed commands. This
 * follows Codex's workspace-write convention: /tmp and $TMPDIR remain usable
 * across separate tool calls instead of being recreated for every command.
 */
export function sandboxTemporaryRoots(policy: SandboxPolicy): Set<string> {
  if (process.platform === "win32") return new Set();
  const workspaceRoots = new Set([...sandboxReadRoots(policy)].map((workspaceRoot) => {
    try {
      return realpathSync(resolve(workspaceRoot));
    } catch {
      return resolve(workspaceRoot);
    }
  }));
  const roots = new Set<string>();
  for (const candidate of [tmpdir(), "/tmp"]) {
    try {
      const root = realpathSync(resolve(candidate));
      // Do not let a broad temporary root silently widen a Project that itself
      // lives below that root (common in tests and disposable checkouts).
      const containsWorkspace = [...workspaceRoots].some((workspaceRoot) => {
        const rel = relative(root, workspaceRoot);
        return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`));
      });
      if (!containsWorkspace) roots.add(root);
    } catch {
      // A missing or inaccessible environment-provided TMPDIR is not exposed.
    }
  }
  return roots;
}

export function sandboxAccessibleReadRoots(policy: SandboxPolicy): Set<string> {
  return new Set([...sandboxReadRoots(policy), ...sandboxTemporaryRoots(policy), ...codexDocumentReadRoots()]);
}

export function sandboxAccessibleWriteRoots(policy: SandboxPolicy): Set<string> {
  return new Set([...sandboxWriteRoots(policy), ...sandboxTemporaryRoots(policy)]);
}

/** Produce the intentionally narrower policy used by an isolated-worktree subagent. */
export function narrowSandboxToWorktree(policy: SandboxPolicy, worktreeRoot: string): SandboxPolicy {
  return normalizeSandboxPolicy({
    ...policy,
    projectRoot: worktreeRoot,
    worktreeRoot: undefined,
  });
}
