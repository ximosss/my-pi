import { Agent } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import {
  createAgentSessionFromServices,
  createAgentSessionServices,
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLocalBashOperations,
  createLsToolDefinition,
  createPowerShellToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  DefaultPackageManager,
  DefaultResourceLoader,
  defineTool,
  initTheme,
  Theme,
} from "@earendil-works/pi-coding-agent";
import { KeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";

import type { PromptDisposition } from "./types";

/**
 * Pi SDK runtime assembly, built-in tool factories, extension/resource loaders,
 * and TUI bridge primitives.
 */

export type PromptPreflightResult = PromptDisposition | boolean;

/**
 * Normalize Pi SDK `PromptOptions.preflightResult` across both SDK 1.x
 * (`"started" | "queued" | "handled"`) and legacy boolean test doubles.
 */
export function isPromptPreflightAccepted(result: PromptPreflightResult): boolean {
  return result === true || result === "started" || result === "queued" || result === "handled";
}

export {
  Agent,
  createAgentSessionFromServices,
  createAgentSessionServices,
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLocalBashOperations,
  createLsToolDefinition,
  createPowerShellToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  DefaultPackageManager,
  DefaultResourceLoader,
  defineTool,
  initTheme,
  KeybindingsManager,
  Theme,
  TUI_KEYBINDINGS,
  Type,
};

export type {
  AgentLoopTurnUpdate,
  AgentMessage,
  AgentOptions,
  AgentSession,
  AgentSessionEvent,
  AgentTool,
  BashOperations,
  CreateAgentSessionFromServicesOptions,
  EditOperations,
  ExtensionAPI,
  ExtensionContext,
  InlineExtension,
  LoadExtensionsResult,
  PackageSource,
  PrepareNextTurnContext,
  ReadOperations,
  ResolvedPaths,
  ResolvedResource,
  ResourceDiagnostic,
  ResourceLoader,
  SlashCommandInfo,
  ThinkingLevel,
  WriteOperations,
} from "./types";
