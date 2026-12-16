import { existsSync, realpathSync } from "fs";
import { resolve } from "path";
import { attachmentMessagePreview } from "../chat-attachments";
import { createStateSlot, getKernel } from "../kernel";
import type { AgentSessionLike } from "../pi-types";
import type { SessionEntry, SessionInfo, SessionMessageEntry } from "../types";

/**
 * Layer-2 SessionHostPool extracted from `lib/rpc-manager.ts`.
 *
 * Owns all kernel-backed runtime session registries, start-lock maps,
 * starting-cwd counters, runtime session listing snapshots, and bulk teardown
 * routines.
 */

export const RPC_SESSIONS_STATE_KEY = "rpc-sessions";
const rpcSessionsSlot = createStateSlot<Map<string, PooledSessionWrapper>>(RPC_SESSIONS_STATE_KEY);
const rpcShutdownBoundSlot = createStateSlot<boolean>("rpc-sessions-shutdown-bound");
const rpcStartLocksSlot =
  createStateSlot<Map<string, Promise<{ session: PooledSessionWrapper; realSessionId: string }>>>(
    "rpc-start-locks",
  );
const rpcStartingCwdsSlot = createStateSlot<Map<string, number>>("rpc-starting-cwds");

export interface PooledSessionWrapper {
  readonly sessionId: string;
  readonly sessionFile: string;
  readonly cwd: string;
  readonly projectId?: string | null;
  readonly inner: AgentSessionLike;
  isAlive(): boolean;
  isRunning(): boolean;
  isChatOnly(): boolean;
  hasSuppressedCompletionNotifications(): boolean;
  onDestroy(cb: () => void): void;
  start(): void;
  beginExtensionBinding(): void;
  destroy(): void;
  shutdown(): Promise<void>;
}

export function getSessionPoolRegistry<T extends PooledSessionWrapper>(): Map<string, T> {
  return rpcSessionsSlot.get(
    () => {
      const map = new Map<string, PooledSessionWrapper>();
      if (!rpcShutdownBoundSlot.peek()) {
        rpcShutdownBoundSlot.set(true);
        const destroy = () => {
          const current = rpcSessionsSlot.peek();
          current?.forEach((session) => session.destroy?.());
        };
        const shutdown = () => {
          const current = rpcSessionsSlot.peek();
          const sessions = Array.from(current?.values() ?? []);
          void Promise.allSettled(sessions.map((session) => session.shutdown?.()));
        };
        // Node cannot await work from an exit handler; direct destruction starts
        // extension cleanup synchronously as a final best effort.
        process.once("exit", destroy);
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
      }
      return map;
    },
    (map) => {
      for (const session of [...map.values()]) session.destroy?.();
      map.clear();
    },
  ) as Map<string, T>;
}

export function getSessionStartLocks<T extends PooledSessionWrapper>(): Map<
  string,
  Promise<{ session: T; realSessionId: string }>
> {
  return rpcStartLocksSlot.get(() => new Map()) as Map<
    string,
    Promise<{ session: T; realSessionId: string }>
  >;
}

export function normalizePoolCwd(cwd: string): string {
  const resolvedCwd = resolve(cwd);
  try {
    return realpathSync(resolvedCwd);
  } catch {
    return resolvedCwd;
  }
}

export function getStartingSessionCwds(): Map<string, number> {
  return rpcStartingCwdsSlot.get(() => new Map());
}

export function trackStartingSession(cwd: string): () => void {
  const startingCwds = getStartingSessionCwds();
  const key = normalizePoolCwd(cwd);
  startingCwds.set(key, (startingCwds.get(key) ?? 0) + 1);
  return () => {
    const remaining = (startingCwds.get(key) ?? 1) - 1;
    if (remaining > 0) startingCwds.set(key, remaining);
    else startingCwds.delete(key);
  };
}

export function registerPooledSessionWrapper<T extends PooledSessionWrapper>(wrapper: T): void {
  const registry = getSessionPoolRegistry<T>();
  const sessionId = wrapper.sessionId;
  if (wrapper.sessionFile) {
    getKernel().sessionStore.cacheSessionPath(sessionId, wrapper.sessionFile);
  }
  wrapper.onDestroy(() => registry.delete(sessionId));
  registry.set(sessionId, wrapper);
  wrapper.start();
  if (!wrapper.isChatOnly()) wrapper.beginExtensionBinding();
}

export function getPooledSession<T extends PooledSessionWrapper>(sessionId: string): T | undefined {
  return getSessionPoolRegistry<T>().get(sessionId);
}

function runtimeMessageText(entry: SessionMessageEntry): string {
  if (entry.message.role === "bashExecution") return "";
  const content = entry.message.content;
  if (typeof content === "string") return content;
  return content
    .map((block) => (block.type === "text" ? block.text : ""))
    .filter(Boolean)
    .join(" ");
}

function runtimeMessageActivityMs(entry: SessionMessageEntry): number | undefined {
  if (entry.message.role !== "user" && entry.message.role !== "assistant") return undefined;
  if (typeof entry.message.timestamp === "number") return entry.message.timestamp;
  const timestamp = new Date(entry.timestamp).getTime();
  return Number.isNaN(timestamp) ? undefined : timestamp;
}

/**
 * Return live sessions that should be visible in the session list. Pi delays
 * the first JSONL flush until an assistant message exists, so an accepted new
 * prompt must temporarily be described from its in-memory SessionManager.
 */
export function getPooledSessionInfos(options: { includeTransient?: boolean } = {}): SessionInfo[] {
  const sessions: SessionInfo[] = [];
  for (const session of getSessionPoolRegistry().values()) {
    if (typeof session.isAlive !== "function" || !session.isAlive()) continue;

    const manager = session.inner?.sessionManager;
    if (!manager) continue;
    const header = manager.getHeader();
    const entries = manager.getEntries() as unknown as Array<
      { type: string; timestamp: string } | SessionMessageEntry
    >;
    const messages = entries.filter(
      (entry): entry is SessionMessageEntry => entry.type === "message",
    );
    const firstUserMessage = messages.find((entry) => entry.message.role === "user");
    const sessionFile = manager.getSessionFile() ?? session.sessionFile;
    const persisted = Boolean(sessionFile && existsSync(sessionFile));
    const workflowEnrichment = getKernel().workflowHooks.enrichRuntimeSessionInfo?.({
      entries: entries as unknown as SessionEntry[],
      sessionId: header?.id ?? session.sessionId,
      sessionFile: sessionFile ?? "",
      isRunning: session.isRunning(),
    });

    // An ensure_session call creates an idle, empty runtime while the composer
    // loads commands. Do not leak it into history before a prompt is accepted.
    if (!persisted && !options.includeTransient && (!session.isRunning() || !firstUserMessage))
      continue;

    const created = header?.timestamp ?? entries[0]?.timestamp ?? new Date().toISOString();
    const headerTimestamp = new Date(created).getTime();
    let lastActivityMs = Number.isNaN(headerTimestamp) ? Date.now() : headerTimestamp;
    for (const message of messages) {
      const activityMs = runtimeMessageActivityMs(message);
      if (activityMs !== undefined) lastActivityMs = Math.max(lastActivityMs, activityMs);
    }

    sessions.push({
      path: sessionFile ?? "",
      id: header?.id ?? session.sessionId,
      cwd: header?.cwd ?? session.cwd,
      name: manager.getSessionName(),
      created,
      modified: new Date(lastActivityMs).toISOString(),
      messageCount: messages.length,
      firstMessage: firstUserMessage
        ? attachmentMessagePreview(runtimeMessageText(firstUserMessage)) || "(no messages)"
        : "(no messages)",
      ...(session.projectId !== undefined ? { projectId: session.projectId } : {}),
      ...(workflowEnrichment
        ? {
            ...(workflowEnrichment.parentSessionId
              ? { parentSessionId: workflowEnrichment.parentSessionId }
              : {}),
            ...(workflowEnrichment.relation
              ? { relation: workflowEnrichment.relation as SessionInfo["relation"] }
              : {}),
          }
        : {}),
      transient: !persisted,
    });
  }
  return sessions;
}

export function hasBusyPooledSessionForCwd(cwd: string): boolean {
  const targetCwd = normalizePoolCwd(cwd);
  if (getStartingSessionCwds().has(targetCwd)) return true;
  return Array.from(getSessionPoolRegistry().values()).some(
    (session) => normalizePoolCwd(session.cwd) === targetCwd && session.isRunning(),
  );
}

export async function destroyPooledSessionsForCwd(cwd: string): Promise<number> {
  const targetCwd = normalizePoolCwd(cwd);
  const sessions = Array.from(getSessionPoolRegistry().values()).filter(
    (session) => normalizePoolCwd(session.cwd) === targetCwd,
  );
  await Promise.all(sessions.map((session) => session.shutdown()));
  return sessions.length;
}

export function hasBusyPooledSessionForProject(projectId: string): boolean {
  return Array.from(getSessionPoolRegistry().values()).some(
    (session) => session.projectId === projectId && session.isRunning(),
  );
}

export async function destroyPooledSessionsForProject(projectId: string): Promise<number> {
  const sessions = Array.from(getSessionPoolRegistry().values()).filter(
    (session) => session.projectId === projectId,
  );
  await Promise.all(sessions.map((session) => session.shutdown()));
  return sessions.length;
}

export function getRunningPooledSessionIds(): string[] {
  const ids = new Set<string>();
  for (const [sessionId, session] of getSessionPoolRegistry()) {
    if (session.isRunning()) ids.add(session.sessionId || sessionId);
  }
  return [...ids];
}

export function getCompletionNotificationSuppressedPooledSessionIds(): string[] {
  const ids = new Set<string>();
  for (const [sessionId, session] of getSessionPoolRegistry()) {
    if (session.isRunning() && session.hasSuppressedCompletionNotifications()) {
      ids.add(session.sessionId || sessionId);
    }
  }
  return [...ids];
}
