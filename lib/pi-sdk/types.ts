/**
 * Pure type facade for the Pi SDK (`@earendil-works/pi-*`).
 *
 * Client-safe: contains ONLY TypeScript type re-exports (zero runtime imports)
 * so shared models and React components can reference Pi SDK types without
 * pulling Node-only SDK packages into browser bundles.
 */

import type { PromptOptions as PiPromptOptions } from "@earendil-works/pi-coding-agent";

export type PromptDisposition = Parameters<NonNullable<PiPromptOptions["preflightResult"]>>[0];

export type {
  Agent,
  AgentLoopTurnUpdate,
  AgentMessage,
  AgentOptions,
  AgentTool,
  PrepareNextTurnContext,
  ThinkingLevel,
} from "@earendil-works/pi-agent-core";

export type {
  Api,
  AuthEvent,
  AuthPrompt,
  Credential,
  ImageContent,
  Model,
  TextContent,
} from "@earendil-works/pi-ai";

export type { AssistantMessage } from "@earendil-works/pi-ai/compat";

export type {
  AgentSession,
  AgentSessionEvent,
  BashOperations,
  createAgentSessionServices,
  CreateAgentSessionFromServicesOptions,
  EditOperations,
  ExtensionAPI,
  ExtensionContext,
  InlineExtension,
  JsonAgentSessionEvent,
  LoadExtensionsResult,
  ModelRuntime,
  PackageSource,
  PromptOptions,
  ReadOperations,
  ResolvedPaths,
  ResolvedResource,
  ResourceDiagnostic,
  ResourceLoader,
  ScopedModel,
  SessionManager,
  SettingsManager,
  SlashCommandInfo,
  Theme,
  WriteOperations,
} from "@earendil-works/pi-coding-agent";
