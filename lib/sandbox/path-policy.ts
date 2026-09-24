import { isResolvedPathWithinRoots } from "../path-security";
import { sandboxReadRoots, sandboxWriteRoots } from "./policy";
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
  return isResolvedPathWithinRoots(target, sandboxReadRoots(policy));
}

export function canWritePath(policy: SandboxPolicy, target: string): boolean {
  if (policy.mode === "off") return true;
  if (policy.mode === "read-only") return false;
  return isResolvedPathWithinRoots(target, sandboxWriteRoots(policy));
}

export function assertCanReadPath(policy: SandboxPolicy, target: string): void {
  if (!canReadPath(policy, target)) throw new SandboxPathError("read", target);
}

export function assertCanWritePath(policy: SandboxPolicy, target: string): void {
  if (!canWritePath(policy, target)) throw new SandboxPathError("write", target);
}
