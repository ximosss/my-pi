import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createPowerShellToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  DefaultResourceLoader,
  getAgentDir,
  initTheme,
  SettingsManager,
  type ResourceDiagnostic,
} from "@earendil-works/pi-coding-agent";
import type { ToolCatalogEntry, ToolsResponse } from "./api-types";
import {
  createCodexImageGenerationExtension,
  preferUserImageGenerationExtension,
} from "./codex-image-generation-extension";
import {
  createCodexWebSearchExtension,
  preferUserWebSearchExtension,
} from "./codex-web-search-extension";
import { isPowerShellToolEnabled } from "./powershell-settings";
import { preferUserBashExtension } from "./project-command-env";
import { getProjectTrustStatus, projectTrustReloadOptions } from "./project-trust";
import { createSubagentExtension, preferPiWebSubagentExtension } from "./subagent-extension";
import { isBuiltInSubagentsEnabled } from "./subagent-settings";
import { listSubagentProfiles } from "./subagents";
import { readToolPolicy, resolveToolPolicy, toolPolicyPath } from "./tool-policy";
import { estimateToolSchemaChars, getToolSourceGroup, type ToolSourceInfo } from "./tool-types";
import { resolveProject } from "./worktree";

const NOOP_SUBAGENT_RUNTIME = {
  start: async () => {
    throw new Error("Subagent execution is unavailable during catalog discovery");
  },
  get: async () => null,
  steer: async () => {
    throw new Error("Subagent execution is unavailable during catalog discovery");
  },
  resume: async () => {
    throw new Error("Subagent execution is unavailable during catalog discovery");
  },
  notifyParent: async () => {},
};

function builtInDefinitions(cwd: string, includePowerShell: boolean) {
  const defs = [
    createReadToolDefinition(cwd),
    createBashToolDefinition(cwd),
    createEditToolDefinition(cwd),
    createWriteToolDefinition(cwd),
    createGrepToolDefinition(cwd),
    createFindToolDefinition(cwd),
    createLsToolDefinition(cwd),
  ];
  if (includePowerShell) {
    defs.splice(2, 0, createPowerShellToolDefinition(cwd));
  }
  return defs;
}

export async function loadToolsCatalog(
  cwd: string,
  agentDir = getAgentDir(),
): Promise<ToolsResponse> {
  // Some third-party extensions reference the global theme during factory evaluation.
  initTheme();
  const settingsManager = SettingsManager.create(cwd, agentDir);
  const includePowerShell =
    process.platform === "win32" || isPowerShellToolEnabled(settingsManager.getDefaultTools());
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    extensionFactories: [
      createCodexWebSearchExtension(),
      createCodexImageGenerationExtension(),
      createSubagentExtension(
        NOOP_SUBAGENT_RUNTIME,
        () => listSubagentProfiles(cwd),
        isBuiltInSubagentsEnabled,
      ),
    ],
    extensionsOverride: (base) =>
      preferUserImageGenerationExtension(
        preferUserWebSearchExtension(preferUserBashExtension(preferPiWebSubagentExtension(base))),
      ),
  });
  await loader.reload(projectTrustReloadOptions(cwd, agentDir));

  const { extensions, errors } = loader.getExtensions();
  const { projectRoot } = await resolveProject(cwd);
  const policy = readToolPolicy(toolPolicyPath(agentDir));

  const byName = new Map<string, Omit<ToolCatalogEntry, "policy">>();
  for (const def of builtInDefinitions(cwd, includePowerShell)) {
    const sourceInfo: ToolSourceInfo = {
      path: `<builtin:${def.name}>`,
      source: "builtin",
    };
    const group = getToolSourceGroup(def.name, sourceInfo);
    byName.set(def.name, {
      name: def.name,
      description: def.description,
      parameters: def.parameters as unknown as Record<string, unknown> | undefined,
      promptGuidelines: def.promptGuidelines,
      sourceInfo,
      sourceGroup: group.label,
      sourceGroupId: group.id,
      isBuiltIn: group.isBuiltIn,
      schemaChars: estimateToolSchemaChars(def),
    });
  }

  for (const extension of extensions) {
    for (const [name, registered] of extension.tools.entries()) {
      const def = registered.definition;
      const sourceInfo = (registered.sourceInfo ?? extension.sourceInfo) as
        ToolSourceInfo | undefined;
      const group = getToolSourceGroup(name, sourceInfo);
      byName.set(name, {
        name,
        description: def.description,
        parameters: def.parameters as unknown as Record<string, unknown> | undefined,
        promptGuidelines: def.promptGuidelines,
        sourceInfo,
        sourceGroup: group.label,
        sourceGroupId: group.id,
        isBuiltIn: group.isBuiltIn,
        schemaChars: estimateToolSchemaChars(def),
      });
    }
  }

  const tools: ToolCatalogEntry[] = [...byName.values()].map((tool) => ({
    ...tool,
    policy: resolveToolPolicy(policy, tool.name, projectRoot),
  }));

  const diagnostics: ResourceDiagnostic[] = errors.map((err) => ({
    type: "warning",
    message: err.error,
    path: err.path,
  }));

  return {
    projectRoot,
    defaultPluginEnabled: policy.defaultPluginEnabled,
    tools,
    diagnostics,
    projectResourcesLoaded: getProjectTrustStatus(cwd, agentDir).trusted,
  };
}
