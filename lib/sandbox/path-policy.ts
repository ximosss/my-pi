import { isResolvedPathWithinRoots } from "../path-security";
import { sandboxAccessibleReadRoots, sandboxAccessibleWriteRoots } from "./policy";
import { isSandboxProtectedPath } from "./protected-paths";
import type { SandboxPolicy } from "./types";

export type SandboxPathOperation = "read" | "write";

export class SandboxPathError extends Error {
  readonly code = "SANDBOX_PATH_DENIED";

  constructor(operation: SandboxPathOperation, target: string) {
    super(`Sandbox denied ${operation} access to path: ${target}`);
    this.name = "SandboxPathError";
  }
}

export function canReadPath(policy: SandboxPolicy, target: string): boolean {
  if (policy.mode === "off") return true;
  return isResolvedPathWithinRoots(target, sandboxAccessibleReadRoots(policy));
}

export function canWritePath(policy: SandboxPolicy, target: string): boolean {
  if (policy.mode === "off") return true;
  if (isSandboxProtectedPath(policy, target)) return false;
  return isResolvedPathWithinRoots(target, sandboxAccessibleWriteRoots(policy));
}

export function assertCanReadPath(policy: SandboxPolicy, target: string): void {
  if (!canReadPath(policy, target)) throw new SandboxPathError("read", target);
}

export function assertCanWritePath(policy: SandboxPolicy, target: string): void {
  if (!canWritePath(policy, target)) throw new SandboxPathError("write", target);
}
