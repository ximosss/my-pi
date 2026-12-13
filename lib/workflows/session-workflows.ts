import type { Agent } from "@earendil-works/pi-agent-core";
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import { getKernel } from "../kernel";
import {
  appendInheritedSessionGoal,
  injectSessionGoalContext,
  readSessionGoal,
} from "../session-goal";
import { generateHandoffSummary } from "../session-handoff";
import { readSubagentRun } from "../subagents";
import type { SessionEntry } from "../types";

export const HANDOFF_SUMMARY_PROMPT = `Prepare a handoff summary for a new, independent session that will continue this work.

Preserve the facts, constraints, decisions, current state, changed files, verification results, unresolved issues, and next actions needed to continue safely. Omit conversation details that are not useful to the next session. Adapt the structure and level of detail to this task. Do not continue the task and do not call tools. Return only the handoff summary.`;

/**
 * Layer-3 session workflow hooks (goals, handoff, subagent runtime relation
 * projection) registered onto Layer-0 `MyPiKernel`.
 */
export function registerSessionWorkflowHooks(): void {
  getKernel().registerWorkflowHooks({
    installContextTransform(agent, getEntries) {
      const goalAgent = agent as Agent;
      const transformContext = goalAgent.transformContext;
      goalAgent.transformContext = async (messages, signal) => {
        const transformed = transformContext ? await transformContext(messages, signal) : messages;
        const goal = readSessionGoal(getEntries() as unknown as SessionEntry[]);
        return injectSessionGoalContext(transformed, goal);
      };
    },
    inheritChildMetadata(childSessionManager, sourceEntries, sourceSessionId) {
      appendInheritedSessionGoal(
        childSessionManager as SessionManager,
        sourceEntries as unknown as SessionEntry[],
        sourceSessionId,
      );
    },
    async prepareHandoff({ agent, extraInstructions, sourceMessages }) {
      const prompt = extraInstructions
        ? `${HANDOFF_SUMMARY_PROMPT}\n\nAdditional user focus for this handoff:\n${extraInstructions}`
        : HANDOFF_SUMMARY_PROMPT;
      const summary = await generateHandoffSummary(
        agent as Agent,
        prompt,
        sourceMessages as Parameters<typeof generateHandoffSummary>[2],
      );
      const visibleCommand = extraInstructions ? `/handoff ${extraInstructions}` : "/handoff";
      return { summary, visibleCommand };
    },
    enrichRuntimeSessionInfo({ entries, sessionId, sessionFile, isRunning }) {
      const subagent = readSubagentRun(
        entries as unknown as SessionEntry[],
        sessionId,
        sessionFile,
      );
      if (!subagent) return null;
      return {
        parentSessionId: subagent.parentSessionId,
        relation: {
          kind: "subagent" as const,
          parentSessionId: subagent.parentSessionId,
          profile: subagent.profile,
          description: subagent.description,
          status: isRunning ? ("running" as const) : subagent.status,
          hasResult: Boolean(subagent.result?.trim()),
        },
      };
    },
  });
}

registerSessionWorkflowHooks();
