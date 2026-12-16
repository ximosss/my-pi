import type { createAgentSessionServices, InlineExtension, SettingsManager } from "../pi-sdk/types";
import { createApprovalGuardExtension, type ApprovalExplanationProvider } from "../approval-guard";
import { codexDocumentSkillOptions } from "../codex-documents";
import {
  createCodexImageGenerationExtension,
  preferUserImageGenerationExtension,
} from "../codex-image-generation-extension";
import {
  createCodexWebSearchExtension,
  preferUserWebSearchExtension,
} from "../codex-web-search-extension";
import type { SessionExtensionContribution } from "../kernel";
import type { EffectiveSessionPolicy } from "../policy";
import { createProjectCommandBashExtension, preferUserBashExtension } from "../project-command-env";
import type { ApprovalModeController } from "../session-approval";
import {
  createToolControlExtension,
  ensureToolControlExtensionLast,
} from "../tool-control-extension";

export type ResourceLoaderOptions = NonNullable<
  Parameters<typeof createAgentSessionServices>[0]["resourceLoaderOptions"]
>;

export interface BuildSessionResourceLoaderInput {
  readonly policy: EffectiveSessionPolicy;
  readonly settingsManager: SettingsManager;
  readonly approvalController: ApprovalModeController;
  readonly explainApproval: ApprovalExplanationProvider;
  readonly getAllowedToolNames: () => ReadonlySet<string> | null;
  readonly contributors?: readonly SessionExtensionContribution[];
}

function isInlineExtension(value: unknown): value is InlineExtension {
  if (typeof value === "function") return true;
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { factory?: unknown }).factory === "function"
  );
}

/**
 * Layer-2 declarative extension & resource-loader pipeline.
 *
 * Composes built-in security/capability extensions with optional Layer-3
 * workflow contributors (e.g. built-in subagents) while guaranteeing that
 * `my-pi-tool-control` is always pinned last.
 */
export function buildSessionResourceLoaderOptions(
  input: BuildSessionResourceLoaderInput,
): ResourceLoaderOptions {
  const {
    policy,
    settingsManager,
    approvalController,
    explainApproval,
    getAllowedToolNames,
    contributors = [],
  } = input;

  if (policy.subagentResources) {
    return {
      noExtensions: !policy.loadExtensions,
      noSkills: !policy.loadSkills,
      ...(policy.loadSkills ? codexDocumentSkillOptions() : {}),
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      ...(policy.chatOnly
        ? {
            systemPrompt: " ",
            systemPromptOverride: () => undefined,
          }
        : {}),
      appendSystemPrompt: policy.subagentResources.appendSystemPrompt,
      extensionFactories: [
        createApprovalGuardExtension(policy.sandbox, approvalController, explainApproval),
        createProjectCommandBashExtension({
          cwd: policy.cwd,
          settings: settingsManager,
          sandboxPolicy: policy.sandbox,
        }),
      ],
    };
  }

  const contributedFactories: InlineExtension[] = [];
  for (const contributor of contributors) {
    const extension = contributor.createExtensionFactory?.({ cwd: policy.cwd });
    if (isInlineExtension(extension)) {
      contributedFactories.push(extension);
    }
  }

  return {
    ...codexDocumentSkillOptions(),
    extensionFactories: [
      createApprovalGuardExtension(policy.sandbox, approvalController, explainApproval),
      createCodexWebSearchExtension(),
      createCodexImageGenerationExtension({
        sandboxPolicy: policy.sandbox,
      }),
      createProjectCommandBashExtension({
        cwd: policy.cwd,
        settings: settingsManager,
        sandboxPolicy: policy.sandbox,
      }),
      ...contributedFactories,
      createToolControlExtension({
        getAllowedToolNames,
      }),
    ],
    extensionsOverride: (base) => {
      let result = base;
      for (const contributor of contributors) {
        if (contributor.overrideExtensions) {
          result = contributor.overrideExtensions(result) as typeof base;
        }
      }
      return ensureToolControlExtensionLast(
        preferUserImageGenerationExtension(
          preferUserWebSearchExtension(preferUserBashExtension(result)),
        ),
      );
    },
  };
}
