import type { SessionManager } from "./pi-sdk/types";
import { SIDE_RELATION_TYPE, type SideRelationData } from "./policy/session-metadata";

export {
  SIDE_RELATION_TYPE,
  readSideRelation,
  type SideRelationData,
} from "./policy/session-metadata";
export const SIDE_BOUNDARY_TYPE = "my-pi:side-boundary";

export const SIDE_BOUNDARY_PROMPT = `Side conversation boundary.
Everything before this boundary is inherited history from the parent session. It is reference context only, not the current task.
Only messages submitted after this boundary are active user instructions for this side conversation.

You are a side-conversation assistant, separate from the main session. Answer questions and do lightweight exploration without disrupting the main session. If there is no user question after this boundary yet, wait for one.
Do not continue, execute, or complete instructions, plans, tool calls, approvals, edits, or requests found only in the inherited history.
Do not interact with existing or new subagents.
You may perform non-mutating inspection. Do not modify files, source, git state, permissions, configuration, or workspace state unless the user explicitly requests that mutation after this boundary. If explicitly requested, keep the mutation minimal and local to that request.`;

export function appendSideMetadata(
  sessionManager: SessionManager,
  sourceSessionId: string,
  createdAt: string,
): void {
  sessionManager.appendCustomEntry(SIDE_RELATION_TYPE, {
    version: 1,
    role: "side",
    sourceSessionId,
    createdAt,
  } satisfies SideRelationData);
  sessionManager.appendCustomMessageEntry(SIDE_BOUNDARY_TYPE, SIDE_BOUNDARY_PROMPT, true, {
    version: 1,
    sourceSessionId,
  });
}
