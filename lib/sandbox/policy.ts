import { isAbsolute, resolve } from "node:path";
import { realpathSync } from "node:fs";
import { SANDBOX_MODES } from "./types";
import type { SandboxMode, SandboxPolicy, SandboxProjectSettings } from "./types";

const MODE_SET = new Set<string>(SANDBOX_MODES);

export const DEFAULT_SANDBOX_SETTINGS: SandboxProjectSettings = {
  mode: "off",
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

/** Produce the intentionally narrower policy used by an isolated-worktree subagent. */
export function narrowSandboxToWorktree(policy: SandboxPolicy, worktreeRoot: string): SandboxPolicy {
  return normalizeSandboxPolicy({
    ...policy,
    projectRoot: worktreeRoot,
    worktreeRoot: undefined,
  });
}
