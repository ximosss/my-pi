import type { ThinkingLevel } from "@earendil-works/pi-agent-core";

export type ScheduleStatus = "active" | "paused";
export type ScheduleKind = "daily" | "weekly";
export type ScheduleRunStatus = "running" | "completed" | "failed" | "interrupted";

export interface ScheduleTarget {
  id: string;
  provider: string;
  modelId: string;
  thinkingLevel: ThinkingLevel;
}

export interface ScheduleTiming {
  kind: ScheduleKind;
  time: string;
  /** Sunday = 0. Required for weekly schedules. */
  dayOfWeek?: number;
  timezone: string;
}

export interface ScheduledTask {
  id: string;
  name: string;
  prompt: string;
  projectId: string;
  cwd: string;
  targets: ScheduleTarget[];
  timing: ScheduleTiming;
  /** Optional explicit tool names; when omitted, uses the project's effective tool policy. */
  toolNames?: string[];
  status: ScheduleStatus;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleRun {
  id: string;
  taskId: string;
  occurrenceId: string;
  targetId: string;
  provider: string;
  modelId: string;
  thinkingLevel: ThinkingLevel;
  scheduledFor: string;
  startedAt: string;
  finishedAt?: string;
  status: ScheduleRunStatus;
  sessionId?: string;
  /** Bounded final assistant text, reused only to deduplicate later runs. */
  output?: string;
  error?: string;
}

export interface SchedulerState {
  version: 1;
  tasks: ScheduledTask[];
  runs: ScheduleRun[];
}

export interface ScheduledTaskInput {
  name: string;
  prompt: string;
  projectId: string;
  targets: Array<Omit<ScheduleTarget, "id"> & { id?: string }>;
  timing: ScheduleTiming;
  toolNames?: string[] | null;
  status?: ScheduleStatus;
}
