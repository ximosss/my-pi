import type { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  CODEX_HOSTED_IMAGE_GENERATION_MARKER,
  CODEX_HOSTED_WEB_SEARCH_MARKER,
  HOSTED_TOOL_NAMES,
  PRESET_FULL,
} from "./tool-presets";
import type { SessionEntry } from "./types";

export const TOOL_SELECTION_TYPE = "pi-web:tool-selection";

export interface SessionToolSelectionData {
  version: 1;
  tools: string[];
}

const LEGACY_CODEX_HOSTED_WEB_SEARCH_NAME = "web_search";
const LEGACY_CODEX_HOSTED_IMAGE_GENERATION_NAME = "image_generation";
const BUILTIN_TOOL_NAMES = new Set([...PRESET_FULL, ...HOSTED_TOOL_NAMES]);

function normalizeFirstPartyToolName(tool: unknown): string | undefined {
  if (typeof tool !== "string") return undefined;
  if (tool === LEGACY_CODEX_HOSTED_WEB_SEARCH_NAME) return CODEX_HOSTED_WEB_SEARCH_MARKER;
  if (tool === LEGACY_CODEX_HOSTED_IMAGE_GENERATION_NAME) return CODEX_HOSTED_IMAGE_GENERATION_MARKER;
  return BUILTIN_TOOL_NAMES.has(tool) ? tool : undefined;
}

function parseToolSelectionData(data: unknown): string[] | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const candidate = data as { version?: unknown; tools?: unknown };
  if (candidate.version !== 1 || !Array.isArray(candidate.tools)) return undefined;

  const tools = candidate.tools.map(normalizeFirstPartyToolName);
  if (tools.some((tool) => tool === undefined)) return undefined;
  return [...new Set(tools as string[])];
}

/** Return the newest valid persisted selection. Undefined identifies legacy sessions. */
export function readSessionToolSelection(entries: readonly SessionEntry[]): string[] | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.type !== "custom" || entry.customType !== TOOL_SELECTION_TYPE) continue;
    const tools = parseToolSelectionData(entry.data);
    if (tools !== undefined) return tools;
  }
  return undefined;
}

export function validateSessionToolSelection(tools: unknown): string[] {
  const parsed = parseToolSelectionData({ version: 1, tools });
  if (parsed === undefined) {
    throw new Error("toolNames must contain only supported first-party tool names");
  }
  return parsed;
}

export function appendSessionToolSelection(
  sessionManager: SessionManager,
  tools: readonly string[],
): void {
  sessionManager.appendCustomEntry(TOOL_SELECTION_TYPE, {
    version: 1,
    tools: [...tools],
  } satisfies SessionToolSelectionData);
}
