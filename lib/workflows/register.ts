import { createStateSlot } from "../kernel";
import { registerSessionWorkflowHooks } from "./session-workflows";
import { registerSubagentWorkflowContribution } from "./subagent-service";

const workflowsRegisteredSlot = createStateSlot<boolean>("workflows-registered");

/**
 * Idempotently binds all Layer-3 workflow contributors (subagents, goals,
 * handoff) onto the Layer-0 `MyPiKernel`. Registration state is stored on
 * `MyPiKernel` itself so `resetKernelForTest()` automatically resets it.
 */
export function ensureWorkflowsRegistered(): void {
  if (workflowsRegisteredSlot.peek()) return;
  workflowsRegisteredSlot.set(true);
  registerSessionWorkflowHooks();
  registerSubagentWorkflowContribution();
}

export function resetWorkflowsRegistrationForTest(): void {
  workflowsRegisteredSlot.delete();
}
