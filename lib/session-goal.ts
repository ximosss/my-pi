import type { AgentMessage } from "./pi-sdk/types";
import type { SessionManager } from "./pi-sdk/types";
import { randomUUID } from "crypto";
import { TranscriptMetaCodec } from "./storage";
import type { SessionEntry } from "./types";

export const SESSION_GOAL_TYPE = "my-pi:goal";
export const GOAL_CONTEXT_TYPE = "my-pi:goal-context";

export type SessionGoalStatus = "active" | "paused" | "completed";
export type SessionGoalAction = "set" | "pause" | "resume" | "complete" | "clear";

export interface SessionGoal {
  version: 1;
  goalId: string;
  objective: string;
  status: SessionGoalStatus;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  inheritedFromSessionId?: string;
}

export interface SessionGoalEvent extends SessionGoal {
  action: Exclude<SessionGoalAction, "clear">;
}

export interface ClearedSessionGoalEvent {
  version: 1;
  action: "clear";
  goalId?: string;
  updatedAt: string;
}

export type SessionGoalEventData = SessionGoalEvent | ClearedSessionGoalEvent;

type GoalManager = Pick<SessionManager, "appendCustomEntry">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseGoalEvent(value: unknown): SessionGoalEventData | null {
  if (!isRecord(value) || value.version !== 1 || typeof value.updatedAt !== "string") return null;
  if (value.action === "clear") {
    return {
      version: 1,
      action: "clear",
      ...(typeof value.goalId === "string" ? { goalId: value.goalId } : {}),
      updatedAt: value.updatedAt,
    };
  }
  if (
    value.action !== "set" &&
    value.action !== "pause" &&
    value.action !== "resume" &&
    value.action !== "complete"
  )
    return null;
  if (value.status !== "active" && value.status !== "paused" && value.status !== "completed")
    return null;
  const status = value.status;
  const actionMatchesStatus =
    value.action === "set"
      ? status === "active" || status === "paused"
      : value.action === "pause"
        ? status === "paused"
        : value.action === "resume"
          ? status === "active"
          : status === "completed";
  const completionMatchesStatus =
    status === "completed"
      ? typeof value.completedAt === "string"
      : value.completedAt === undefined;
  if (
    typeof value.goalId !== "string" ||
    !value.goalId ||
    typeof value.objective !== "string" ||
    !value.objective.trim() ||
    !actionMatchesStatus ||
    !completionMatchesStatus ||
    typeof value.createdAt !== "string"
  )
    return null;
  return {
    version: 1,
    action: value.action,
    goalId: value.goalId,
    objective: value.objective.trim(),
    status,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(typeof value.completedAt === "string" ? { completedAt: value.completedAt } : {}),
    ...(typeof value.inheritedFromSessionId === "string"
      ? { inheritedFromSessionId: value.inheritedFromSessionId }
      : {}),
  };
}

const sessionGoalCodec = new TranscriptMetaCodec<SessionGoalEventData>({
  customType: SESSION_GOAL_TYPE,
  version: 1,
  parse: (data) => parseGoalEvent(data) ?? undefined,
  serialize: (event) => event as unknown as Record<string, unknown>,
});

export function readSessionGoal(entries: readonly SessionEntry[]): SessionGoal | null {
  const event = sessionGoalCodec.read(entries);
  if (!event || event.action === "clear") return null;
  return {
    version: 1,
    goalId: event.goalId,
    objective: event.objective,
    status: event.status,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
    ...(event.completedAt ? { completedAt: event.completedAt } : {}),
    ...(event.inheritedFromSessionId
      ? { inheritedFromSessionId: event.inheritedFromSessionId }
      : {}),
  };
}

export function appendSessionGoal(
  manager: GoalManager,
  action: Exclude<SessionGoalAction, "clear">,
  goal: SessionGoal,
): void {
  sessionGoalCodec.append(manager, { ...goal, action } satisfies SessionGoalEvent);
}

export function clearSessionGoal(
  manager: GoalManager,
  goalId?: string,
  updatedAt = new Date().toISOString(),
): void {
  manager.appendCustomEntry(SESSION_GOAL_TYPE, {
    version: 1,
    action: "clear",
    ...(goalId ? { goalId } : {}),
    updatedAt,
  } satisfies ClearedSessionGoalEvent);
}

export function createSessionGoal(objective: string, now = new Date().toISOString()): SessionGoal {
  return {
    version: 1,
    goalId: randomUUID(),
    objective: objective.trim(),
    status: "active",
    createdAt: now,
    updatedAt: now,
  };
}

export function inheritSessionGoal(
  goal: SessionGoal,
  sourceSessionId: string,
  now = new Date().toISOString(),
): SessionGoal {
  return {
    ...goal,
    goalId: randomUUID(),
    createdAt: now,
    updatedAt: now,
    inheritedFromSessionId: sourceSessionId,
  };
}

export function appendInheritedSessionGoal(
  manager: GoalManager,
  sourceEntries: readonly SessionEntry[],
  sourceSessionId: string,
  now = new Date().toISOString(),
): SessionGoal | null {
  const sourceGoal = readSessionGoal(sourceEntries);
  if (!sourceGoal || sourceGoal.status === "completed") return null;
  const inherited = inheritSessionGoal(sourceGoal, sourceSessionId, now);
  appendSessionGoal(manager, "set", inherited);
  return inherited;
}

/** Add the active objective to model context without creating a visible chat turn. */
export function injectSessionGoalContext(
  messages: AgentMessage[],
  goal: SessionGoal | null,
): AgentMessage[] {
  if (!goal || goal.status !== "active") return messages;
  const context: AgentMessage = {
    role: "custom",
    customType: GOAL_CONTEXT_TYPE,
    content: `Current session goal (user-controlled):\n<objective>\n${goal.objective}\n</objective>\nUse this as ongoing task context. Do not mark it complete or change it unless the user explicitly asks.`,
    display: false,
    details: { version: 1, goalId: goal.goalId },
    timestamp: Date.now(),
  };
  // Keep the latest direct user prompt last, but never insert between an
  // assistant tool call and its tool result. Custom messages become provider
  // user messages, so appending after a tool result preserves that required pair.
  const insertAt = messages.at(-1)?.role === "user" ? messages.length - 1 : messages.length;
  return [...messages.slice(0, insertAt), context, ...messages.slice(insertAt)];
}
