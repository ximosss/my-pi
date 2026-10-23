import { getProject, isPathInProject, listProjects, type MyPiProject } from "../projects";
import { readSessionProjectMembership } from "../session-project";
import { readSessionSandbox, type SessionSandboxData } from "../session-sandbox";
import type { SessionEntry } from "../types";
import { resolveProject } from "../worktree";
import { isPathWithinRoots } from "../path-security";
import { relative, resolve, sep } from "node:path";
import type { SandboxOverride, SandboxPolicy } from "./types";
import { chatWorkspaceRootForPath, isChatWorkspace } from "../chat-workspace";

function unassignedSandboxPolicy(cwd: string): SandboxPolicy {
  return {
    mode: isChatWorkspace(cwd) ? "workspace-write" : "off",
    projectRoot: cwd,
    network: false,
  };
}

export interface ResolvedSessionSandbox {
  override: SandboxOverride;
  policy: SandboxPolicy;
  /** A new session should append this initial snapshot. */
  shouldPersist: boolean;
}

export function applySandboxOverride(
  project: MyPiProject,
  override: SandboxOverride,
  worktreeRoot?: string,
): SandboxPolicy {
  return {
    mode: override === "inherit" ? project.sandbox.mode : override,
    projectRoot: project.primaryRoot,
    ...(worktreeRoot ? { worktreeRoot } : {}),
    network: project.sandbox.network,
  };
}

/** Resolve current Project defaults, falling back to the persisted effective snapshot. */
export async function resolveProjectSandboxForCwd(cwd: string): Promise<SandboxPolicy> {
  // An unsent independent chat has no sessionId yet. Do not borrow settings
  // from a broadly registered ancestor Project (for example the home folder).
  const chatRoot = chatWorkspaceRootForPath(cwd);
  if (chatRoot) return unassignedSandboxPolicy(chatRoot);
  const projects = listProjects();
  for (const project of projects) {
    if (isPathWithinRoots(cwd, new Set([project.primaryRoot, ...project.additionalRoots]))) {
      return applySandboxOverride(project, "inherit");
    }
    const managedRoot = `${resolve(project.primaryRoot)}-worktrees`;
    if (isPathWithinRoots(cwd, new Set([managedRoot]))) {
      const relativePath = relative(managedRoot, resolve(cwd));
      const topLevel = relativePath.split(sep)[0];
      return applySandboxOverride(project, "inherit", resolve(managedRoot, topLevel));
    }
  }
  // Legacy/off projects may use arbitrary linked-worktree locations. Discovery
  // can retain the historical host Git behavior because no sandbox is enabled.
  for (const project of projects) {
    if (project.sandbox.mode !== "off" || !(await isPathInProject(cwd, project))) continue;
    const projectInfo = await resolveProject(cwd);
    return applySandboxOverride(project, "inherit", projectInfo.isWorktree ? cwd : undefined);
  }
  return unassignedSandboxPolicy(cwd);
}

async function resolveSessionSandboxWithOverride(
  cwd: string,
  entries: readonly SessionEntry[],
  requestedOverride?: SandboxOverride,
  isNewSession = false,
): Promise<ResolvedSessionSandbox> {
  const persisted: SessionSandboxData | undefined = readSessionSandbox(entries);
  const membership = readSessionProjectMembership(entries);
  const project = membership.projectId ? getProject(membership.projectId) : undefined;

  if (project) {
    const override = requestedOverride ?? persisted?.override ?? "inherit";
    const effectiveMode = override === "inherit" ? project.sandbox.mode : override;
    let worktreeRoot: string | undefined;
    const managedRoot = `${resolve(project.primaryRoot)}-worktrees`;
    if (isPathWithinRoots(cwd, new Set([managedRoot]))) {
      const relativePath = relative(managedRoot, resolve(cwd));
      worktreeRoot = resolve(managedRoot, relativePath.split(sep)[0]);
    } else if (effectiveMode === "off") {
      const projectInfo = await resolveProject(cwd);
      worktreeRoot = projectInfo.isWorktree ? cwd : undefined;
    } else if (persisted?.effective.worktreeRoot && isPathWithinRoots(cwd, new Set([persisted.effective.worktreeRoot]))) {
      worktreeRoot = persisted.effective.worktreeRoot;
    }
    return {
      override,
      policy: applySandboxOverride(project, override, worktreeRoot),
      shouldPersist: persisted === undefined,
    };
  }

  if (requestedOverride) {
    return {
      override: requestedOverride,
      policy: {
        mode: requestedOverride === "inherit" ? unassignedSandboxPolicy(cwd).mode : requestedOverride,
        projectRoot: cwd,
        network: false,
      },
      shouldPersist: false,
    };
  }

  if (persisted) {
    return { override: persisted.override, policy: persisted.effective, shouldPersist: false };
  }

  // Apply the safer default only during creation of an explicitly unassigned
  // managed chat. Reopening legacy chats must not silently change their policy.
  const useWorkspaceDefault = isNewSession && membership.explicit && membership.projectId === null;
  return {
    override: "inherit",
    policy: useWorkspaceDefault
      ? unassignedSandboxPolicy(cwd)
      : { mode: "off", projectRoot: cwd, network: false },
    shouldPersist: membership.explicit,
  };
}

export async function resolveSessionSandbox(
  cwd: string,
  entries: readonly SessionEntry[],
  options: { isNewSession?: boolean } = {},
): Promise<ResolvedSessionSandbox> {
  return resolveSessionSandboxWithOverride(cwd, entries, undefined, options.isNewSession);
}

export async function resolveSessionSandboxOverride(
  cwd: string,
  entries: readonly SessionEntry[],
  override: SandboxOverride,
): Promise<ResolvedSessionSandbox> {
  return resolveSessionSandboxWithOverride(cwd, entries, override);
}
