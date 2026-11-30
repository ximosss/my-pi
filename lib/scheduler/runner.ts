import { invalidateSessionListCache } from "../session-reader";
import { startRpcSession } from "../rpc-manager";
import { buildScheduleHistoryContext, MAX_STORED_OUTPUT_CHARS } from "./history";
import { listScheduleRuns, updateScheduleRun } from "./store";
import type { ScheduleRun, ScheduledTask } from "./types";

export const SCHEDULE_RUN_ENTRY_TYPE = "pi-web:schedule-run";

export async function launchScheduledTarget(task: ScheduledTask, run: ScheduleRun): Promise<void> {
  const target = task.targets.find((entry) => entry.id === run.targetId);
  if (!target) {
    updateScheduleRun(run.id, {
      status: "failed",
      finishedAt: new Date().toISOString(),
      error: "Scheduled model no longer exists",
    });
    return;
  }

  try {
    const started = await startRpcSession(`__schedule__${run.id}`, "", task.cwd, {
      projectId: task.projectId,
      initialModel: { provider: target.provider, modelId: target.modelId },
      thinkingLevel: target.thinkingLevel,
      ...(task.toolNames !== undefined ? { toolNames: task.toolNames } : {}),
    });
    const session = started.session;
    session.inner.sessionManager.appendCustomEntry(SCHEDULE_RUN_ENTRY_TYPE, {
      version: 1,
      taskId: task.id,
      occurrenceId: run.occurrenceId,
      runId: run.id,
      targetId: target.id,
      scheduledFor: run.scheduledFor,
    });
    const date = new Intl.DateTimeFormat(undefined, {
      timeZone: task.timing.timezone,
      month: "short",
      day: "numeric",
    }).format(new Date(run.scheduledFor));
    session.inner.setSessionName(`${task.name} · ${target.modelId} · ${date}`);
    updateScheduleRun(run.id, { sessionId: started.realSessionId });
    invalidateSessionListCache();

    const history = buildScheduleHistoryContext(listScheduleRuns(task.id));
    if (history) {
      await session.inner.sendCustomMessage(
        {
          customType: "pi-web:schedule-history",
          content: history,
          display: false,
        },
        { triggerTurn: false },
      );
    }

    let settled = false;
    const finish = (status: "completed" | "failed", error?: string) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      const output = session.inner.getLastAssistantText()?.trim();
      updateScheduleRun(run.id, {
        status,
        finishedAt: new Date().toISOString(),
        ...(status === "completed" && output
          ? { output: output.slice(0, MAX_STORED_OUTPUT_CHARS) }
          : {}),
        ...(error ? { error } : {}),
      });
      invalidateSessionListCache();
    };
    const unsubscribe = session.onEvent((event) => {
      if (event.type === "prompt_error")
        finish(
          "failed",
          typeof event.errorMessage === "string" ? event.errorMessage : "Scheduled run failed",
        );
      else if (event.type === "agent_settled" || event.type === "prompt_done") finish("completed");
    });

    try {
      await session.send({ type: "prompt", message: task.prompt });
    } catch (error) {
      finish("failed", error instanceof Error ? error.message : String(error));
    }
  } catch (error) {
    updateScheduleRun(run.id, {
      status: "failed",
      finishedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
