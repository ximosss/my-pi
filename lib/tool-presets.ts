export interface ToolEntry {
  name: string;
  description: string;
  active: boolean;
  parameters?: Record<string, unknown>;
  promptGuidelines?: string[];
}

export const TOOL_PRESET_VALUES = ["none", "read-only", "default", "full"] as const;
export type ToolPreset = (typeof TOOL_PRESET_VALUES)[number];

export const PRESET_NONE: string[] = [];
export const PRESET_READ_ONLY: string[] = ["read", "grep", "find", "ls"];
export const PRESET_DEFAULT: string[] = ["read", "bash", "edit", "write"];
export const PRESET_FULL: string[] = ["bash", "read", "edit", "write", "grep", "find", "ls"];

export const CODEX_WEB_SEARCH_TOOL_NAME = "web_search";
export const CODEX_IMAGE_GENERATION_TOOL_NAME = "image_generation";
export const LEGACY_CODEX_HOSTED_WEB_SEARCH_MARKER = "__pi_web_codex_hosted_search";
export const LEGACY_CODEX_HOSTED_IMAGE_GENERATION_MARKER = "__pi_web_codex_hosted_image_generation";

export const CODEX_TOOL_NAMES: string[] = [
  CODEX_WEB_SEARCH_TOOL_NAME,
  CODEX_IMAGE_GENERATION_TOOL_NAME,
];

const BUILTIN_TOOL_NAMES = new Set([...PRESET_FULL, "powershell", ...CODEX_TOOL_NAMES]);

export function isToolPreset(value: unknown): value is ToolPreset {
  return typeof value === "string" && (TOOL_PRESET_VALUES as readonly string[]).includes(value);
}

export function getPresetFromTools(tools: ToolEntry[]): ToolPreset {
  const activeTools = tools.filter((t) => t.active);
  return getPresetFromToolNames(activeTools.map((tool) => tool.name));
}

export function getPresetFromToolNames(toolNames: readonly string[]): ToolPreset {
  if (toolNames.length === 0) return "none";

  const active = toolNames
    .map((name) => (name === "powershell" ? "bash" : name))
    .filter((name) => BUILTIN_TOOL_NAMES.has(name) && !CODEX_TOOL_NAMES.includes(name))
    .sort()
    .join(",");

  if (active === [...PRESET_READ_ONLY].sort().join(",")) return "read-only";
  if (active === [...PRESET_DEFAULT].sort().join(",")) return "default";
  if (active === [...PRESET_FULL].sort().join(",")) return "full";
  return "default";
}

export function getToolNamesForPreset(preset: ToolPreset): string[] {
  if (preset === "none") return [...PRESET_NONE];
  if (preset === "read-only") return [...PRESET_READ_ONLY, ...CODEX_TOOL_NAMES];
  if (preset === "full") return [...PRESET_FULL, ...CODEX_TOOL_NAMES];
  return [...PRESET_DEFAULT, ...CODEX_TOOL_NAMES];
}
