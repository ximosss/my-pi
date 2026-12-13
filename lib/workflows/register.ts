import { registerSessionWorkflowHooks } from "./session-workflows";
import { registerSubagentWorkflowContribution } from "./subagent-service";

let registered = false;

/**
 * Idempotently binds all Layer-3 workflow contributors (subagents, goals,
 * handoff) onto the Layer-0 `MyPiKernel`.
 */
export function ensureWorkflowsRegistered(): void {
  if (registered) return;
  registered = true;
  registerSessionWorkflowHooks();
  registerSubagentWorkflowContribution();
}

export function resetWorkflowsRegistrationForTest(): void {
  registered = false;
}
