import type { SessionManager } from "@earendil-works/pi-coding-agent";
import type { SessionEntry } from "./types";

export const TOOL_SELECTION_TYPE = "my-pi:tool-selection";

export interface SessionToolSelectionData {
  version: 1;
  /** Explicit active tool list for this session, or null to inherit global/project policy. */
  tools: string[] | null;
}

const MAX_TOOL_NAME_LENGTH = 200;

function normalizeToolName(tool: unknown): string | undefined {
  if (typeof tool !== "string") return undefined;
  const trimmed = tool.trim();
  if (!trimmed || trimmed.length > MAX_TOOL_NAME_LENGTH) return undefined;
  return trimmed;
}

function parseToolSelectionData(
  data: unknown,
): { valid: true; tools: string[] | null } | { valid: false } {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { valid: false };
  const candidate = data as { version?: unknown; tools?: unknown };
  if (candidate.version !== 1) return { valid: false };
  if (candidate.tools === null) return { valid: true, tools: null };
  if (!Array.isArray(candidate.tools)) return { valid: false };

  const tools = candidate.tools.map(normalizeToolName);
  if (tools.some((tool) => tool === undefined)) return { valid: false };
  return { valid: true, tools: [...new Set(tools as string[])] };
}

/**
 * Return the newest valid persisted tool list.
 * Returns undefined when no explicit selection exists or the session was reset to policy defaults.
 */
export function readSessionToolSelection(entries: readonly SessionEntry[]): string[] | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.type !== "custom" || entry.customType !== TOOL_SELECTION_TYPE) continue;
    const parsed = parseToolSelectionData(entry.data);
    if (parsed.valid) return parsed.tools ?? undefined;
  }
  return undefined;
}

export function validateSessionToolSelection(tools: unknown): string[] {
  const parsed = parseToolSelectionData({ version: 1, tools });
  if (!parsed.valid || parsed.tools === null) {
    throw new Error("toolNames must be an array of valid tool names");
  }
  return parsed.tools;
}

export function appendSessionToolSelection(
  sessionManager: SessionManager,
  tools: readonly string[] | null,
): void {
  const normalized = tools === null ? null : validateSessionToolSelection(tools);
  sessionManager.appendCustomEntry(TOOL_SELECTION_TYPE, {
    version: 1,
    tools: normalized,
  } satisfies SessionToolSelectionData);
}
