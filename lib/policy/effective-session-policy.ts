import { projectTrustReloadOptions } from "../project-trust";
import { resolveSessionSandbox, type ResolvedSessionSandbox } from "../sandbox/effective-policy";
import type { SandboxOverride, SandboxPolicy } from "../sandbox/types";
import { readSessionApprovalMode, type ApprovalMode } from "../session-approval";
import { readSessionProjectMembership, type SessionProjectMembership } from "../session-project";
import { readSideRelation, type SideRelationData } from "../session-side";
import { readSessionToolSelection } from "../session-tool-selection";
import {
  readSubagentSessionResources,
  SUBAGENT_CONTROL_TOOL_NAMES,
  type SubagentSessionResources,
} from "../subagents";
import type { SessionEntry } from "../types";
import { resolveProject } from "../worktree";

/**
 * Layer-1 pure session policy resolver.
 *
 * Computes the complete, immutable policy snapshot for a session from its
 * workspace, persisted transcript entries, and agent configuration without
 * instantiating any SDK AgentSession or touching runtime registries.
 */

export type SessionKind = "main" | "side" | "subagent";

export function classifySessionKind(entries: readonly SessionEntry[]): SessionKind {
  if (readSubagentSessionResources(entries)) return "subagent";
  if (readSideRelation(entries)) return "side";
  return "main";
}

export interface ResolveEffectiveSessionPolicyInput {
  readonly cwd: string;
  readonly agentDir: string;
  readonly entries: readonly SessionEntry[];
  readonly isNewSession: boolean;
  readonly hasSessionFile: boolean;
  readonly requestedToolNames?: readonly string[];
}

export interface EffectiveSessionPolicy {
  readonly kind: SessionKind;
  readonly cwd: string;
  readonly projectRoot: string;
  readonly projectMembership: SessionProjectMembership;
  readonly sandbox: SandboxPolicy;
  readonly sandboxOverride: SandboxOverride;
  readonly shouldPersistSandbox: boolean;
  readonly approvalMode: ApprovalMode;
  readonly subagentResources: SubagentSessionResources | null;
  readonly sideRelation: SideRelationData | null;
  readonly selectedToolNames: readonly string[] | undefined;
  readonly shouldPersistToolSelection: boolean;
  readonly subagentLoadsResources: boolean;
  readonly chatOnly: boolean;
  readonly loadExtensions: boolean;
  readonly loadSkills: boolean;
  readonly excludedTools: readonly string[];
  readonly trustReloadOptions: ReturnType<typeof projectTrustReloadOptions>;
  readonly suppressCompletionNotifications: boolean;
}

export async function resolveEffectiveSessionPolicy(
  input: ResolveEffectiveSessionPolicyInput,
): Promise<EffectiveSessionPolicy> {
  const { cwd, agentDir, entries, isNewSession, hasSessionFile, requestedToolNames } = input;

  const resolvedSandbox: ResolvedSessionSandbox = await resolveSessionSandbox(cwd, entries, {
    isNewSession,
  });
  const approvalMode = readSessionApprovalMode(entries);
  const subagentResources = hasSessionFile ? readSubagentSessionResources(entries) : null;
  const sideRelation = hasSessionFile ? readSideRelation(entries) : null;
  const kind: SessionKind = subagentResources ? "subagent" : sideRelation ? "side" : "main";

  const persistedToolNames = subagentResources ? undefined : readSessionToolSelection(entries);
  const selectedToolNames = subagentResources?.tools ?? persistedToolNames ?? requestedToolNames;
  const shouldPersistToolSelection = Boolean(
    !subagentResources && persistedToolNames === undefined && requestedToolNames !== undefined,
  );

  const subagentLoadsResources = Boolean(
    subagentResources?.loadExtensions || subagentResources?.loadSkills,
  );
  // Only subagent profiles with zero tools and no skills/extensions use chatOnly resource isolation.
  // Normal sessions always load resources normally; 0 tools simply sends no tool schemas to the model.
  const chatOnly = Boolean(
    subagentResources && selectedToolNames?.length === 0 && !subagentLoadsResources,
  );
  const loadExtensions = subagentResources ? Boolean(subagentResources.loadExtensions) : true;
  const loadSkills = subagentResources ? Boolean(subagentResources.loadSkills) : true;

  const trustReloadOptions = subagentResources
    ? subagentLoadsResources
      ? projectTrustReloadOptions(cwd, agentDir)
      : undefined
    : projectTrustReloadOptions(cwd, agentDir);

  const { projectRoot } = await resolveProject(cwd);
  const projectMembership = readSessionProjectMembership(entries);
  const excludedTools = subagentResources || sideRelation ? [...SUBAGENT_CONTROL_TOOL_NAMES] : [];

  return {
    kind,
    cwd,
    projectRoot,
    projectMembership,
    sandbox: resolvedSandbox.policy,
    sandboxOverride: resolvedSandbox.override,
    shouldPersistSandbox: resolvedSandbox.shouldPersist,
    approvalMode,
    subagentResources,
    sideRelation,
    selectedToolNames,
    shouldPersistToolSelection,
    subagentLoadsResources,
    chatOnly,
    loadExtensions,
    loadSkills,
    excludedTools,
    trustReloadOptions,
    suppressCompletionNotifications: Boolean(subagentResources || sideRelation),
  };
}
