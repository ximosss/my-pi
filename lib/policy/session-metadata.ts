import { TranscriptMetaCodec } from "../storage";
import { SUBAGENT_CONTROL_TOOL_NAMES } from "../tool-types";
import type { SessionEntry } from "../types";

/**
 * Layer-1 pure transcript metadata parsers used by EffectiveSessionPolicy
 * without importing Layer-3 workflow/subagent modules.
 */

export const SIDE_RELATION_TYPE = "my-pi:side-relation";
export const SUBAGENT_META_TYPE = "pi-web:subagent";

export interface SideRelationData {
  version: 1;
  role: "side";
  sourceSessionId: string;
  createdAt: string;
}

export interface SubagentSessionResources {
  appendSystemPrompt: string[];
  tools: string[];
  loadSkills: boolean;
  loadExtensions: boolean;
  exactSystemPrompt?: string;
}

const DEFAULT_SUBAGENT_BUILTIN_TOOLS = new Set([
  "read",
  "bash",
  "edit",
  "write",
  "grep",
  "find",
  "ls",
]);
const SUBAGENT_CONTROL_TOOL_SET = new Set<string>(SUBAGENT_CONTROL_TOOL_NAMES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const sideRelationCodec = new TranscriptMetaCodec<SideRelationData>({
  customType: SIDE_RELATION_TYPE,
  version: 1,
  parse: (data) => {
    const candidate = data as Partial<SideRelationData>;
    if (
      candidate.role !== "side" ||
      typeof candidate.sourceSessionId !== "string" ||
      !candidate.sourceSessionId ||
      typeof candidate.createdAt !== "string"
    ) {
      return undefined;
    }
    return candidate as SideRelationData;
  },
});

const subagentResourcesCodec = new TranscriptMetaCodec<SubagentSessionResources>({
  customType: SUBAGENT_META_TYPE,
  version: 1,
  strategy: "first",
  parse: (data) => {
    if (typeof data.parentSessionId !== "string" || typeof data.parentSessionPath !== "string") {
      return undefined;
    }
    const snapshot = data.resourceSnapshot;
    const loadSkills = isRecord(snapshot) && snapshot.loadSkills === true;
    const loadExtensions = isRecord(snapshot) && snapshot.loadExtensions === true;
    if (
      isRecord(snapshot) &&
      snapshot.version === 1 &&
      Array.isArray(snapshot.appendSystemPrompt) &&
      snapshot.appendSystemPrompt.every((item) => typeof item === "string") &&
      Array.isArray(snapshot.tools) &&
      snapshot.tools.every(
        (item) =>
          typeof item === "string" &&
          item.length > 0 &&
          !SUBAGENT_CONTROL_TOOL_SET.has(item) &&
          (DEFAULT_SUBAGENT_BUILTIN_TOOLS.has(item) || loadExtensions),
      )
    ) {
      return {
        appendSystemPrompt: [...snapshot.appendSystemPrompt],
        tools: [...new Set(snapshot.tools)],
        loadSkills,
        loadExtensions,
        ...(typeof snapshot.exactSystemPrompt === "string"
          ? { exactSystemPrompt: snapshot.exactSystemPrompt }
          : {}),
      };
    }
    return undefined;
  },
});

export function readSideRelation(entries: readonly SessionEntry[]): SideRelationData | null {
  return sideRelationCodec.read(entries) ?? null;
}

/** Restore the isolated prompt and tool scope used by a persisted subagent session. */
export function readSubagentSessionResources(
  entries: readonly SessionEntry[],
): SubagentSessionResources | null {
  return subagentResourcesCodec.read(entries) ?? null;
}
