import { createStateSlot } from "../kernel";
import { claimScheduleOccurrence, listScheduledTasks, markInterruptedRuns } from "./store";
import { launchScheduledTarget } from "./runner";

const MAX_TIMER_MS = 2_147_000_000;

class SchedulerService {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private started = false;

  start(): void {
    if (this.started) return;
    this.started = true;
    try {
      markInterruptedRuns();
      this.reschedule();
    } catch (error) {
      console.error(
        "[pi-web] scheduler failed to start:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  reschedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      const next = listScheduledTasks()
        .filter((task) => task.status === "active" && task.nextRunAt)
        .sort((a, b) => a.nextRunAt!.localeCompare(b.nextRunAt!))[0];
      if (!next?.nextRunAt) return;
      const delay = Math.max(0, Math.min(MAX_TIMER_MS, Date.parse(next.nextRunAt) - Date.now()));
      this.timer = setTimeout(() => void this.tick(), delay);
      this.timer.unref?.();
    } catch (error) {
      console.error(
        "[pi-web] scheduler failed to plan the next run:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  async runNow(taskId: string): Promise<boolean> {
    const claimed = claimScheduleOccurrence(taskId, new Date().toISOString());
    if (!claimed) return false;
    for (const run of claimed.runs) void launchScheduledTarget(claimed.task, run);
    this.reschedule();
    return true;
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.started = false;
  }

  private async tick(): Promise<void> {
    this.timer = null;
    try {
      const now = Date.now();
      const due = listScheduledTasks().filter(
        (task) => task.status === "active" && task.nextRunAt && Date.parse(task.nextRunAt) <= now,
      );
      for (const task of due) {
        const claimed = claimScheduleOccurrence(task.id, task.nextRunAt!);
        if (!claimed) continue;
        for (const run of claimed.runs) void launchScheduledTarget(claimed.task, run);
      }
    } catch (error) {
      console.error(
        "[pi-web] scheduler tick failed:",
        error instanceof Error ? error.message : error,
      );
    } finally {
      this.reschedule();
    }
  }
}

const schedulerServiceSlot = createStateSlot<SchedulerService>("scheduler-service");

export function getSchedulerService(): SchedulerService {
  const service = schedulerServiceSlot.get(
    () => new SchedulerService(),
    (svc) => svc.stop(),
  );
  service.start();
  return service;
}

export function rescheduleTasks(): void {
  getSchedulerService().reschedule();
}
