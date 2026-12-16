export interface ToolSourceInfo {
  path?: string;
  source?: string;
  scope?: string;
  origin?: string;
  baseDir?: string;
}

export type ToolProjectOverride = "inherit" | "enabled" | "disabled";

export interface ToolPolicyState {
  globalEnabled: boolean;
  projectOverride: ToolProjectOverride;
  effectiveEnabled: boolean;
}

export interface ToolSourceGroup {
  id: string;
  label: string;
  isBuiltIn: boolean;
}

export interface ToolEntry {
  name: string;
  description: string;
  active: boolean;
  parameters?: Record<string, unknown>;
  promptGuidelines?: string[];
  sourceInfo?: ToolSourceInfo;
  sourceGroup?: string;
  sourceGroupId?: string;
  isBuiltIn?: boolean;
  schemaChars?: number;
  policy?: ToolPolicyState;
}

export const CORE_CODING_TOOL_NAMES = ["read", "bash", "edit", "write"] as const;
export const EXTRA_BUILTIN_TOOL_NAMES = ["grep", "find", "ls"] as const;
export const BUILTIN_CODING_TOOL_NAMES = [
  "read",
  "bash",
  "powershell",
  "edit",
  "write",
  "grep",
  "find",
  "ls",
] as const;

export const SUBAGENT_CONTROL_TOOL_NAMES = [
  "Agent",
  "get_subagent_result",
  "steer_subagent",
] as const;

const BUILTIN_CODING_TOOL_SET = new Set<string>(BUILTIN_CODING_TOOL_NAMES);

const INLINE_SOURCE_LABELS: Record<string, string> = {
  "pi-web-codex-web-search": "Codex Web Search",
  "pi-web-codex-image-generation": "Codex Image Generation",
  "pi-web-subagent": "Subagents",
  "my-pi-subagent": "Subagents",
};

function cleanPackageLabel(source: string): string {
  return source
    .replace(/^npm:/, "")
    .replace(/^git:/, "")
    .replace(/^https?:\/\//, "")
    .trim();
}

function fileExtensionLabel(filePath: string): string {
  const normalized = filePath.replaceAll("\\", "/");
  const segments = normalized.split("/").filter(Boolean);
  const file = segments.at(-1) ?? normalized;
  if (/^index\.(?:ts|tsx|js|mjs|cjs)$/i.test(file) && segments.length >= 2) {
    return segments.at(-2) ?? file;
  }
  return file.replace(/\.(?:ts|tsx|js|mjs|cjs)$/i, "") || file;
}

export function getToolSourceGroup(toolName: string, sourceInfo?: ToolSourceInfo): ToolSourceGroup {
  const source = sourceInfo?.source;
  const path = sourceInfo?.path ?? "";
  const isInlineBuiltInWrapper =
    path === "<inline:my-pi-project-command-bash>" ||
    path === "<inline:pi-web-project-command-bash>";

  if (
    BUILTIN_CODING_TOOL_SET.has(toolName) &&
    (!sourceInfo ||
      source === "builtin" ||
      source === "sdk" ||
      isInlineBuiltInWrapper ||
      path.startsWith("<builtin:") ||
      path.startsWith("<sdk:"))
  ) {
    return { id: "builtin", label: "Built-in", isBuiltIn: true };
  }

  if (sourceInfo?.origin === "package" && source) {
    return {
      id: `package:${source}`,
      label: cleanPackageLabel(source),
      isBuiltIn: false,
    };
  }

  if (path.startsWith("<inline:") && path.endsWith(">")) {
    const inlineName = path.slice("<inline:".length, -1);
    return {
      id: `inline:${inlineName}`,
      label: INLINE_SOURCE_LABELS[inlineName] ?? inlineName,
      isBuiltIn: false,
    };
  }

  if (source === "builtin" || path.startsWith("<builtin:")) {
    return { id: "builtin", label: "Built-in", isBuiltIn: true };
  }

  if (path) {
    const label = fileExtensionLabel(path);
    return { id: `extension:${label.toLowerCase()}`, label, isBuiltIn: false };
  }

  if (source) {
    return {
      id: `source:${source}`,
      label: cleanPackageLabel(source),
      isBuiltIn: false,
    };
  }

  return { id: "extension:other", label: "Plugin", isBuiltIn: false };
}

export function estimateToolSchemaChars(tool: {
  name: string;
  description?: string;
  parameters?: unknown;
  promptGuidelines?: string[];
}): number {
  let total = tool.name.length + (tool.description?.length ?? 0);
  if (tool.parameters !== undefined) {
    try {
      total += JSON.stringify(tool.parameters).length;
    } catch {
      // Best-effort estimate only.
    }
  }
  if (tool.promptGuidelines) {
    for (const guideline of tool.promptGuidelines) {
      total += guideline.length;
    }
  }
  return total;
}

export function hasFileAccessTool(
  tools: readonly Pick<ToolEntry, "name" | "active">[] | readonly string[] | null | undefined,
): boolean {
  if (!tools) return true;
  if (tools.length === 0) return false;
  const first = tools[0];
  if (typeof first === "string") {
    return (tools as readonly string[]).some(
      (name) => name === "read" || name === "bash" || name === "powershell",
    );
  }
  return (tools as readonly Pick<ToolEntry, "name" | "active">[]).some(
    (tool) =>
      tool.active && (tool.name === "read" || tool.name === "bash" || tool.name === "powershell"),
  );
}
