import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { completeSimple } from "@earendil-works/pi-ai/compat";
import { ModelRuntime, resolveModelScopeWithDiagnostics } from "@earendil-works/pi-coding-agent";

/**
 * Pi SDK model discovery, scoping, auth runtime, and completion adapter.
 */

export {
  completeSimple,
  getSupportedThinkingLevels,
  ModelRuntime,
  resolveModelScopeWithDiagnostics,
};
export type {
  Api,
  AssistantMessage,
  AuthEvent,
  AuthPrompt,
  Credential,
  Model,
  ScopedModel,
} from "./types";
