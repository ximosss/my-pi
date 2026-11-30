import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { writePrivateFileAtomicSync } from "./atomic-file";
import { toSlashPath } from "./paths";
import { resolveShellTools } from "./powershell-settings";
import { SUBAGENT_CONTROL_TOOL_NAMES } from "./subagents";
import {
  CORE_CODING_TOOL_NAMES,
  EXTRA_BUILTIN_TOOL_NAMES,
  type ToolPolicyState,
  type ToolProjectOverride,
} from "./tool-types";

export interface StoredToolPolicy {
  version: 1;
  /** Default enablement for plugin/extension tools that have no explicit policy entry. */
  defaultPluginEnabled: boolean;
  /** Explicit global on/off settings keyed by tool name. */
  global: Record<string, boolean>;
  /** Explicit project on/off overrides keyed by canonical project root -> tool name. */
  projects: Record<string, Record<string, boolean>>;
}

const CORE_CODING_TOOL_SET = new Set<string>(CORE_CODING_TOOL_NAMES);
const EXTRA_BUILTIN_TOOL_SET = new Set<string>([...EXTRA_BUILTIN_TOOL_NAMES, "powershell"]);
const SUBAGENT_CONTROL_TOOL_SET = new Set<string>(SUBAGENT_CONTROL_TOOL_NAMES);

export function toolPolicyPath(agentDir = getAgentDir()): string {
  return join(agentDir, "pi-web-tool-policy.json");
}

function canonicalProjectKey(projectRoot: string): string {
  let value = resolve(projectRoot);
  try {
    value = realpathSync(value);
  } catch {
    /* Keep canonical resolved path when directory does not exist yet. */
  }
  value = toSlashPath(value);
  return process.platform === "win32" ? value.toLowerCase() : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function emptyPolicy(): StoredToolPolicy {
  return {
    version: 1,
    defaultPluginEnabled: false,
    global: {},
    projects: {},
  };
}

export function readToolPolicy(filePath = toolPolicyPath()): StoredToolPolicy {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyPolicy();
    throw error;
  }

  if (
    !isRecord(parsed) ||
    parsed.version !== 1 ||
    (parsed.defaultPluginEnabled !== undefined &&
      typeof parsed.defaultPluginEnabled !== "boolean") ||
    !isRecord(parsed.global) ||
    !isRecord(parsed.projects) ||
    !Object.values(parsed.global).every((v) => typeof v === "boolean") ||
    !Object.values(parsed.projects).every(
      (projectEntry) =>
        isRecord(projectEntry) && Object.values(projectEntry).every((v) => typeof v === "boolean"),
    )
  ) {
    throw new Error("Invalid tool policy configuration");
  }

  return {
    version: 1,
    defaultPluginEnabled: parsed.defaultPluginEnabled === true,
    global: parsed.global as Record<string, boolean>,
    projects: parsed.projects as Record<string, Record<string, boolean>>,
  };
}

function saveToolPolicy(policy: StoredToolPolicy, filePath: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writePrivateFileAtomicSync(filePath, `${JSON.stringify(policy, null, 2)}\n`);
}

export function getDefaultToolEnabled(toolName: string, policy: StoredToolPolicy): boolean {
  if (CORE_CODING_TOOL_SET.has(toolName)) return true;
  if (EXTRA_BUILTIN_TOOL_SET.has(toolName)) return false;
  if (SUBAGENT_CONTROL_TOOL_SET.has(toolName)) return true;
  return policy.defaultPluginEnabled;
}

export function resolveToolPolicy(
  policy: StoredToolPolicy,
  toolName: string,
  projectRoot: string,
): ToolPolicyState {
  const globalEnabled = policy.global[toolName] ?? getDefaultToolEnabled(toolName, policy);
  const override = policy.projects[canonicalProjectKey(projectRoot)]?.[toolName];
  return {
    globalEnabled,
    projectOverride: override === undefined ? "inherit" : override ? "enabled" : "disabled",
    effectiveEnabled: override ?? globalEnabled,
  };
}

/** Synchronous read/modify/atomic-write avoids lost updates within the server process. */
export function writeToolPolicy(
  toolNames: readonly string[],
  projectRoot: string,
  scope: "global" | "project",
  value: boolean | "inherit",
  filePath = toolPolicyPath(),
): void {
  const names = [...new Set(toolNames.map((name) => name.trim()).filter(Boolean))];
  if (names.length === 0) throw new Error("At least one tool name is required");

  const policy = readToolPolicy(filePath);
  if (scope === "global") {
    if (typeof value !== "boolean") throw new Error("Global enabled must be boolean");
    for (const name of names) {
      policy.global[name] = value;
    }
  } else {
    const projectKey = canonicalProjectKey(projectRoot);
    const overrides = { ...(policy.projects[projectKey] ?? {}) };
    for (const name of names) {
      if (value === "inherit") delete overrides[name];
      else overrides[name] = value;
    }
    if (Object.keys(overrides).length > 0) policy.projects[projectKey] = overrides;
    else delete policy.projects[projectKey];
  }
  saveToolPolicy(policy, filePath);
}

export function writeDefaultPluginToolsEnabled(
  enabled: boolean,
  filePath = toolPolicyPath(),
): void {
  if (typeof enabled !== "boolean") throw new Error("defaultPluginEnabled must be boolean");
  const policy = readToolPolicy(filePath);
  policy.defaultPluginEnabled = enabled;
  saveToolPolicy(policy, filePath);
}

/**
 * Resolve the effective active tools for a session from the registered tools.
 *
 * When `sessionToolNames` is provided, it is authoritative for this session (intersected
 * with the registered tools). Otherwise the Global + Project policy determines defaults.
 */
export function resolveEffectiveSessionTools(options: {
  registeredToolNames: readonly string[];
  sessionToolNames?: readonly string[];
  policy: StoredToolPolicy;
  projectRoot: string;
  defaultShellTools?: readonly string[];
}): string[] {
  const registeredSet = new Set(options.registeredToolNames);
  if (options.sessionToolNames !== undefined) {
    const normalized = resolveShellTools(options.sessionToolNames, options.defaultShellTools);
    return [...new Set(normalized.filter((name) => registeredSet.has(name)))];
  }

  const enabled = options.registeredToolNames.filter(
    (name) => resolveToolPolicy(options.policy, name, options.projectRoot).effectiveEnabled,
  );
  const normalized = resolveShellTools(enabled, options.defaultShellTools);
  return [...new Set(normalized.filter((name) => registeredSet.has(name)))];
}

export type { ToolPolicyState, ToolProjectOverride };
