import { join } from "path";
import { getAgentDir } from "./pi-sdk/env";
import { ModelRuntime } from "./pi-sdk/models";
import { getKernel } from "./kernel";
import { getModelsCacheGeneration } from "./models-cache";
import type { AgentMessage, AgentUsage, AssistantMessage, SessionEntry } from "./types";

export interface ContextUsageInfo {
  percent: number | null;
  contextWindow: number;
  tokens: number | null;
}

const ESTIMATED_IMAGE_CHARS = 4800;
const CONTEXT_WINDOW_CACHE_TTL_MS = 60_000;

interface ContextWindowRuntimeCache {
  entry: { generation: number; expiresAt: number; runtime: ModelRuntime } | null;
  inFlight: { generation: number; promise: Promise<ModelRuntime> } | null;
}

const CONTEXT_WINDOW_CACHE_KEY = "session-context-window-cache";

function getContextWindowCache(): ContextWindowRuntimeCache {
  return getKernel().getState<ContextWindowRuntimeCache>(CONTEXT_WINDOW_CACHE_KEY, () => ({
    entry: null,
    inFlight: null,
  }));
}

async function getOfflineModelRuntime(): Promise<ModelRuntime> {
  const cache = getContextWindowCache();
  const generation = getModelsCacheGeneration();
  const now = Date.now();
  if (cache.entry && cache.entry.generation === generation && cache.entry.expiresAt > now) {
    return cache.entry.runtime;
  }
  if (cache.inFlight && cache.inFlight.generation === generation) {
    return cache.inFlight.promise;
  }

  const agentDir = getAgentDir();
  const promise = ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: join(agentDir, "models.json"),
    allowModelNetwork: false,
  })
    .then((runtime) => {
      if (getModelsCacheGeneration() === generation) {
        cache.entry = {
          generation,
          expiresAt: Date.now() + CONTEXT_WINDOW_CACHE_TTL_MS,
          runtime,
        };
      }
      return runtime;
    })
    .finally(() => {
      if (cache.inFlight?.promise === promise) cache.inFlight = null;
    });

  cache.inFlight = { generation, promise };
  return promise;
}

export function calculateContextTokens(usage?: Partial<AgentUsage> | null): number {
  if (!usage) return 0;
  if (
    typeof usage.totalTokens === "number" &&
    Number.isFinite(usage.totalTokens) &&
    usage.totalTokens > 0
  ) {
    return usage.totalTokens;
  }
  return (
    (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0)
  );
}

function isValidAssistantUsage(
  message: AgentMessage,
): message is AssistantMessage & { usage: AgentUsage } {
  if (message.role !== "assistant") return false;
  if (message.stopReason === "aborted" || message.stopReason === "error") return false;
  return calculateContextTokens(message.usage) > 0;
}

function estimateContentChars(content: unknown): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  let chars = 0;
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const item = block as Record<string, unknown>;
    if (item.type === "text" && typeof item.text === "string") {
      chars += item.text.length;
    } else if (item.type === "thinking" && typeof item.thinking === "string") {
      chars += item.thinking.length;
    } else if (item.type === "image") {
      chars += ESTIMATED_IMAGE_CHARS;
    } else if (item.type === "toolCall") {
      if (typeof item.name === "string") chars += item.name.length;
      else if (typeof item.toolName === "string") chars += item.toolName.length;
      const args = item.arguments ?? item.input;
      if (args !== undefined) {
        try {
          chars += JSON.stringify(args).length;
        } catch {
          // Best-effort estimate for non-serializable inputs.
        }
      }
    }
  }
  return chars;
}

function estimateEntryTokens(entry: SessionEntry): number {
  if (entry.type === "compaction" || entry.type === "branch_summary") {
    return Math.ceil((entry.summary?.length ?? 0) / 4);
  }
  if (entry.type === "custom_message") {
    return Math.ceil(estimateContentChars(entry.content) / 4);
  }
  if (entry.type !== "message") return 0;
  const message = entry.message as AgentMessage & { role: string };
  if (message.role === "bashExecution") {
    if (message.excludeFromContext) return 0;
    return Math.ceil(((message.command?.length ?? 0) + (message.output?.length ?? 0)) / 4);
  }
  return Math.ceil(estimateContentChars((message as { content?: unknown }).content) / 4);
}

function buildSessionBranchPath(
  entries: readonly SessionEntry[],
  leafId: string | null | undefined,
): SessionEntry[] {
  if (entries.length === 0) return [];
  const byId = new Map<string, SessionEntry>();
  for (const entry of entries) {
    if (entry.id) byId.set(entry.id, entry);
  }
  let current: SessionEntry | undefined = (leafId ? byId.get(leafId) : undefined) ?? entries.at(-1);
  const path: SessionEntry[] = [];
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    path.push(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  path.reverse();
  return path;
}

export function resolveSessionBranchModel(
  entries: readonly SessionEntry[],
  leafId: string | null | undefined,
): { provider: string; modelId: string } | null {
  const path = buildSessionBranchPath(entries, leafId);
  let model: { provider: string; modelId: string } | null = null;
  for (const entry of path) {
    if (entry.type === "model_change" && entry.provider && entry.modelId) {
      model = { provider: entry.provider, modelId: entry.modelId };
    } else if (
      entry.type === "message" &&
      entry.message.role === "assistant" &&
      entry.message.provider &&
      entry.message.model
    ) {
      model = { provider: entry.message.provider, modelId: entry.message.model };
    }
  }
  return model;
}

function isContextBearingEntry(entry: SessionEntry): boolean {
  if (entry.type === "compaction") return true;
  if (entry.type === "branch_summary") return Boolean(entry.summary);
  if (entry.type === "custom_message") return true;
  if (entry.type !== "message") return false;
  const role = (entry.message as { role?: string }).role;
  if (role === "system") return false;
  if (
    role === "bashExecution" &&
    entry.message.role === "bashExecution" &&
    entry.message.excludeFromContext
  ) {
    return false;
  }
  return true;
}

/**
 * Compute context usage for a session branch directly from persisted JSONL entries,
 * mirroring the SDK's `AgentSession.getContextUsage()` semantics so old, idle-evicted,
 * or non-running sessions display the exact same context usage as active sessions.
 */
export function computeSessionContextUsage(
  entries: readonly SessionEntry[],
  leafId: string | null | undefined,
  contextWindow: number | null | undefined,
): ContextUsageInfo | null {
  if (typeof contextWindow !== "number" || !Number.isFinite(contextWindow) || contextWindow <= 0) {
    return null;
  }

  const path = buildSessionBranchPath(entries, leafId);
  if (path.length === 0) return null;

  let compactionIdx = -1;
  for (let i = path.length - 1; i >= 0; i--) {
    if (path[i].type === "compaction") {
      compactionIdx = i;
      break;
    }
  }

  let activeEntries: SessionEntry[];
  if (compactionIdx >= 0) {
    const compaction = path[compactionIdx];
    let hasPostCompactionUsage = false;
    for (let i = path.length - 1; i > compactionIdx; i--) {
      const entry = path[i];
      if (entry.type === "message" && isValidAssistantUsage(entry.message)) {
        hasPostCompactionUsage = true;
        break;
      }
    }
    if (!hasPostCompactionUsage) {
      return { tokens: null, contextWindow, percent: null };
    }
    const kept: SessionEntry[] = [compaction];
    const firstKeptEntryId =
      compaction.type === "compaction" ? compaction.firstKeptEntryId : undefined;
    let foundFirstKept = false;
    for (let i = 0; i < compactionIdx; i++) {
      const entry = path[i];
      if (firstKeptEntryId && entry.id === firstKeptEntryId) foundFirstKept = true;
      if (foundFirstKept) kept.push(entry);
    }
    kept.push(...path.slice(compactionIdx + 1));
    activeEntries = kept;
  } else {
    activeEntries = path;
  }

  const contextItems = activeEntries.filter(isContextBearingEntry);
  if (contextItems.length === 0) return null;

  let lastUsageIdx = -1;
  let usageTokens = 0;
  for (let i = contextItems.length - 1; i >= 0; i--) {
    const item = contextItems[i];
    if (item.type === "message" && isValidAssistantUsage(item.message)) {
      lastUsageIdx = i;
      usageTokens = calculateContextTokens(item.message.usage);
      break;
    }
  }

  let tokens: number;
  if (lastUsageIdx >= 0) {
    let trailingTokens = 0;
    for (let i = lastUsageIdx + 1; i < contextItems.length; i++) {
      trailingTokens += estimateEntryTokens(contextItems[i]);
    }
    tokens = usageTokens + trailingTokens;
  } else {
    tokens = 0;
    for (const item of contextItems) {
      tokens += estimateEntryTokens(item);
    }
  }

  return {
    tokens,
    contextWindow,
    percent: (tokens / contextWindow) * 100,
  };
}

export async function resolveModelContextWindow(
  provider: string,
  modelId: string,
): Promise<number | null> {
  try {
    const runtime = await getOfflineModelRuntime();
    const direct = runtime.getModel(provider, modelId);
    if (direct?.contextWindow && direct.contextWindow > 0) return direct.contextWindow;
    const fallback = runtime.getModels().find((model) => model.id === modelId);
    if (fallback?.contextWindow && fallback.contextWindow > 0) return fallback.contextWindow;
  } catch {
    // Best-effort lookup; callers gracefully omit context usage when unavailable.
  }
  return null;
}

export async function resolveSessionContextUsage(
  entries: readonly SessionEntry[],
  leafId: string | null | undefined,
  liveUsage?: ContextUsageInfo | null,
): Promise<ContextUsageInfo | null> {
  if (liveUsage && liveUsage.contextWindow > 0) {
    if (liveUsage.tokens === null || liveUsage.tokens > 0) {
      return {
        tokens: liveUsage.tokens,
        contextWindow: liveUsage.contextWindow,
        percent: liveUsage.percent,
      };
    }
    // Live wrapper reported 0 tokens — check persisted entries in case the wrapper
    // hasn't populated usage yet, and avoid showing 0% on an empty session.
    const computed = computeSessionContextUsage(entries, leafId, liveUsage.contextWindow);
    if (computed && (computed.tokens === null || computed.tokens > 0)) {
      return computed;
    }
    return null;
  }

  const model = resolveSessionBranchModel(entries, leafId);
  if (!model) return null;
  const contextWindow = await resolveModelContextWindow(model.provider, model.modelId);
  return computeSessionContextUsage(entries, leafId, contextWindow);
}

export function registerSessionContextUsageKernelPort(): void {
  getKernel().registerSessionStore({
    computeSessionContextUsage: (entries, leafId, contextWindow) =>
      computeSessionContextUsage(entries as readonly SessionEntry[], leafId, contextWindow),
  });
}

registerSessionContextUsageKernelPort();
