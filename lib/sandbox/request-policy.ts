import { getKernel } from "../kernel";
import type { SessionEntry } from "../types";
import { isResolvedPathWithinRoots } from "../path-security";
import { resolveProjectSandboxForCwd, resolveSessionSandbox } from "./effective-policy";
import { sandboxReadRoots } from "./policy";
import { SandboxPathError, assertCanReadPath, assertCanWritePath } from "./path-policy";
import type { SandboxPathOperation } from "./path-policy";
import type { SandboxPolicy } from "./types";

export interface RequestSandboxPolicyOptions {
  sessionId?: string | null;
  /** Path whose Project default applies when no Chat is supplied. */
  scopePath: string;
  /** Prevent a Chat from lending its policy to another Project's Explorer. */
  requireWorkspaceMatch?: boolean;
}

/** Resolve the policy attached to an Explorer/file request without creating an AgentSession. */
export async function resolveRequestSandboxPolicy({
  sessionId,
  scopePath,
  requireWorkspaceMatch = true,
}: RequestSandboxPolicyOptions): Promise<SandboxPolicy> {
  if (!sessionId) return resolveProjectSandboxForCwd(scopePath);

  const kernel = getKernel();
  const live = kernel.sessionSnapshots.getLiveSessionPolicy(sessionId);
  let policy: SandboxPolicy;
  if (live) {
    policy = live.sandboxPolicy ?? (await resolveProjectSandboxForCwd(live.cwd));
  } else {
    const sessionFile = await kernel.sessionStore.resolveSessionPath(sessionId);
    if (!sessionFile) throw new SandboxPathError("read", scopePath);
    const header = kernel.sessionStore.readSessionHeader(sessionFile);
    if (!header?.cwd) throw new SandboxPathError("read", scopePath);
    const entries = kernel.sessionStore.getSessionEntries(sessionFile) as readonly SessionEntry[];
    policy = (await resolveSessionSandbox(header.cwd, entries)).policy;
  }

  if (requireWorkspaceMatch && !isResolvedPathWithinRoots(scopePath, sandboxReadRoots(policy))) {
    throw new SandboxPathError("read", scopePath);
  }
  return policy;
}

export async function assertRequestSandboxPath(
  options: RequestSandboxPolicyOptions,
  operation: SandboxPathOperation,
  target = options.scopePath,
): Promise<SandboxPolicy> {
  const policy = await resolveRequestSandboxPolicy(options);
  if (operation === "read") assertCanReadPath(policy, target);
  else assertCanWritePath(policy, target);
  return policy;
}
