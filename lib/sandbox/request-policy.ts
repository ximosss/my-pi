import { getKernel } from "../kernel";
import { getSessionEntries, readSessionHeader, resolveSessionPath } from "../session-reader";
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

  const live = getKernel().sessionSnapshots.getLiveSessionPolicy(sessionId);
  let policy: SandboxPolicy;
  if (live) {
    policy = live.sandboxPolicy ?? (await resolveProjectSandboxForCwd(live.cwd));
  } else {
    const sessionFile = await resolveSessionPath(sessionId);
    if (!sessionFile) throw new SandboxPathError("read", scopePath);
    const header = readSessionHeader(sessionFile);
    if (!header?.cwd) throw new SandboxPathError("read", scopePath);
    policy = (await resolveSessionSandbox(header.cwd, getSessionEntries(sessionFile))).policy;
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
