import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { writePrivateFileAtomicSync } from "../atomic-file";
import { getProject, isProjectId } from "../projects";
import { validateSessionToolSelection } from "../session-tool-selection";
import { nextScheduledAt, validateScheduleTiming } from "./recurrence";
import type { ScheduleRun, ScheduledTask, ScheduledTaskInput, SchedulerState } from "./types";

const THINKING_LEVELS = new Set<ThinkingLevel>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
const MAX_RUNS = 500;

export function schedulerStatePath(agentDir = getAgentDir()): string {
  return join(agentDir, "pi-web", "schedules.json");
}

function emptyState(): SchedulerState {
  return { version: 1, tasks: [], runs: [] };
}

function readState(path = schedulerStatePath()): SchedulerState {
  if (!existsSync(path)) return emptyState();
  const parsed = JSON.parse(readFileSync(path, "utf8")) as SchedulerState;
  if (parsed?.version !== 1 || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.runs)) {
    throw new Error("Invalid scheduler state");
  }
  return parsed;
}

function writeState(state: SchedulerState, path = schedulerStatePath()): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  state.runs = state.runs.slice(-MAX_RUNS);
  writePrivateFileAtomicSync(path, `${JSON.stringify(state, null, 2)}\n`);
}

function requiredText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string") throw new Error(`${label} is required`);
  const text = value.trim();
  if (!text) throw new Error(`${label} is required`);
  if (text.length > max) throw new Error(`${label} is too long`);
  return text;
}

function normalizeInput(
  input: ScheduledTaskInput,
  existing?: ScheduledTask,
): Omit<ScheduledTask, "id" | "createdAt" | "updatedAt" | "nextRunAt"> {
  const name = requiredText(input.name, "Name", 120);
  const prompt = requiredText(input.prompt, "Prompt", 100_000);
  if (!isProjectId(input.projectId)) throw new Error("Invalid project");
  const project = getProject(input.projectId);
  if (!project) throw new Error("Project not found");
  if (!Array.isArray(input.targets) || input.targets.length === 0 || input.targets.length > 12) {
    throw new Error("Choose between 1 and 12 models");
  }
  const targets = input.targets.map((target, index) => {
    const provider = requiredText(target?.provider, `Model ${index + 1} provider`, 120);
    const modelId = requiredText(target?.modelId, `Model ${index + 1}`, 240);
    if (!THINKING_LEVELS.has(target?.thinkingLevel))
      throw new Error(`Invalid reasoning level for model ${index + 1}`);
    return {
      id: typeof target.id === "string" && target.id ? target.id : randomUUID(),
      provider,
      modelId,
      thinkingLevel: target.thinkingLevel,
    };
  });
  const unique = new Set(
    targets.map((target) => `${target.provider}\0${target.modelId}\0${target.thinkingLevel}`),
  );
  if (unique.size !== targets.length) throw new Error("Duplicate model configuration");
  const timing = validateScheduleTiming(input.timing);
  let toolNames: string[] | undefined;
  if (input.toolNames === null) {
    toolNames = undefined;
  } else if (input.toolNames !== undefined) {
    toolNames = validateSessionToolSelection(input.toolNames);
  } else {
    toolNames = existing?.toolNames;
  }
  const status = input.status ?? existing?.status ?? "active";
  if (status !== "active" && status !== "paused") throw new Error("Invalid task status");
  return {
    name,
    prompt,
    projectId: project.id,
    cwd: project.primaryRoot,
    targets,
    timing,
    ...(toolNames !== undefined ? { toolNames } : {}),
    status,
  };
}

export function listScheduledTasks(path = schedulerStatePath()): ScheduledTask[] {
  return readState(path).tasks;
}

export function getScheduledTask(
  id: string,
  path = schedulerStatePath(),
): ScheduledTask | undefined {
  return readState(path).tasks.find((task) => task.id === id);
}

export function listScheduleRuns(taskId?: string, path = schedulerStatePath()): ScheduleRun[] {
  return readState(path)
    .runs.filter((run) => !taskId || run.taskId === taskId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function createScheduledTask(
  input: ScheduledTaskInput,
  path = schedulerStatePath(),
): ScheduledTask {
  const state = readState(path);
  const now = new Date();
  const normalized = normalizeInput(input);
  const task: ScheduledTask = {
    ...normalized,
    id: randomUUID(),
    nextRunAt:
      normalized.status === "active" ? nextScheduledAt(normalized.timing, now).toISOString() : null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  state.tasks.push(task);
  writeState(state, path);
  return task;
}

export function updateScheduledTask(
  id: string,
  input: ScheduledTaskInput,
  path = schedulerStatePath(),
): ScheduledTask | null {
  const state = readState(path);
  const index = state.tasks.findIndex((task) => task.id === id);
  if (index < 0) return null;
  const current = state.tasks[index];
  const normalized = normalizeInput(input, current);
  const now = new Date();
  const task: ScheduledTask = {
    ...current,
    ...normalized,
    ...(normalized.toolNames === undefined ? { toolNames: undefined } : {}),
    nextRunAt:
      normalized.status === "active" ? nextScheduledAt(normalized.timing, now).toISOString() : null,
    updatedAt: now.toISOString(),
  };
  if (task.toolNames === undefined) delete task.toolNames;
  state.tasks[index] = task;
  writeState(state, path);
  return task;
}

export function setScheduledTaskStatus(
  id: string,
  status: "active" | "paused",
  path = schedulerStatePath(),
): ScheduledTask | null {
  const state = readState(path);
  const task = state.tasks.find((entry) => entry.id === id);
  if (!task) return null;
  task.status = status;
  task.nextRunAt =
    status === "active" ? nextScheduledAt(task.timing, new Date()).toISOString() : null;
  task.updatedAt = new Date().toISOString();
  writeState(state, path);
  return task;
}

export function deleteScheduledTask(id: string, path = schedulerStatePath()): boolean {
  const state = readState(path);
  const before = state.tasks.length;
  state.tasks = state.tasks.filter((task) => task.id !== id);
  if (state.tasks.length === before) return false;
  writeState(state, path);
  return true;
}

/** Claim an occurrence and advance nextRunAt before any model is started. */
export function claimScheduleOccurrence(
  taskId: string,
  scheduledFor: string,
  path = schedulerStatePath(),
): { task: ScheduledTask; runs: ScheduleRun[] } | null {
  const state = readState(path);
  const task = state.tasks.find((entry) => entry.id === taskId);
  if (!task) return null;
  const occurrenceId = `${task.id}:${scheduledFor}`;
  if (state.runs.some((run) => run.occurrenceId === occurrenceId)) return null;
  const startedAt = new Date().toISOString();
  const runs = task.targets.map<ScheduleRun>((target) => ({
    id: randomUUID(),
    taskId: task.id,
    occurrenceId,
    targetId: target.id,
    provider: target.provider,
    modelId: target.modelId,
    thinkingLevel: target.thinkingLevel,
    scheduledFor,
    startedAt,
    status: "running",
  }));
  state.runs.push(...runs);
  if (task.status === "active") {
    const base = new Date(Math.max(Date.now(), Date.parse(scheduledFor)));
    task.nextRunAt = nextScheduledAt(task.timing, base).toISOString();
  }
  task.updatedAt = startedAt;
  writeState(state, path);
  return { task: structuredClone(task), runs };
}

export function updateScheduleRun(
  id: string,
  patch: Partial<Pick<ScheduleRun, "status" | "sessionId" | "output" | "error" | "finishedAt">>,
  path = schedulerStatePath(),
): void {
  const state = readState(path);
  const run = state.runs.find((entry) => entry.id === id);
  if (!run) return;
  Object.assign(run, patch);
  writeState(state, path);
}

export function markInterruptedRuns(path = schedulerStatePath()): void {
  const state = readState(path);
  let changed = false;
  for (const run of state.runs) {
    if (run.status !== "running") continue;
    run.status = "interrupted";
    run.finishedAt = new Date().toISOString();
    run.error = "Pi Web stopped before this run completed";
    changed = true;
  }
  if (changed) writeState(state, path);
}
