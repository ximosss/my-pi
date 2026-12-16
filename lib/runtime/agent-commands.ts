import { isApprovalMode, type ApprovalMode } from "../session-approval";
import type { ExtensionUiResponse } from "../types";

/**
 * Layer-2 strongly-typed discriminated union for every RPC command accepted by
 * `AgentSessionWrapper.send()` and its declarative cross-cutting policy table.
 */

export interface AgentImageAttachment {
  type: "image";
  data: string;
  mimeType: string;
}

export type AgentCommand =
  | {
      type: "prompt";
      message: string;
      images?: AgentImageAttachment[];
      streamingBehavior?: "steer" | "followUp";
    }
  | { type: "prepare_handoff"; instructions?: string }
  | { type: "abort" }
  | { type: "get_state" }
  | { type: "set_approval_mode"; mode: ApprovalMode }
  | { type: "set_model"; provider: string; modelId: string }
  | { type: "fork"; entryId: string }
  | { type: "fork_branch"; entryId: string }
  | { type: "clone"; leafId?: string }
  | { type: "navigate_tree"; targetId: string }
  | { type: "set_thinking_level"; level: string }
  | { type: "compact"; customInstructions?: string }
  | { type: "set_session_name"; name?: string }
  | { type: "get_session_stats" }
  | { type: "get_last_assistant_text" }
  | { type: "set_auto_compaction"; enabled: boolean }
  | { type: "clear_queue" }
  | { type: "steer"; message: string; images?: AgentImageAttachment[] }
  | { type: "follow_up"; message: string; images?: AgentImageAttachment[] }
  | { type: "get_tools" }
  | { type: "get_commands" }
  | { type: "set_tools"; toolNames?: string[] | null }
  | { type: "reload" }
  | { type: "abort_compaction" }
  | ({ type: "extension_ui_response" } & ExtensionUiResponse)
  | { type: "extension_ui_input"; id: string; data: string }
  | { type: "set_auto_retry"; enabled: boolean }
  | { type: "bash"; command: string; excludeFromContext?: boolean }
  | { type: "abort_bash" };

export type AgentCommandType = AgentCommand["type"];

export interface AgentCommandPolicy {
  /** Read-only or interactive UI responses permitted while a fork/clone is in flight. */
  readonly allowedDuringReplacement?: boolean;
  /** Marks a destructive replacement command that requires exclusive session access. */
  readonly isSessionReplacement?: boolean;
  /** Commands that must wait for extension binding (`session_start`) before running. */
  readonly waitForExtensions?: boolean;
  /** Status reconciliation (`get_state`) must not postpone forced idle cleanup. */
  readonly resetsIdleTimer: boolean;
  /** Commands carrying optional image attachments validated before dispatch. */
  readonly validatesImages?: boolean;
}

export const AGENT_COMMAND_POLICIES: Readonly<Record<AgentCommandType, AgentCommandPolicy>> = {
  prompt: { waitForExtensions: true, resetsIdleTimer: true, validatesImages: true },
  prepare_handoff: { resetsIdleTimer: true },
  abort: { resetsIdleTimer: true },
  get_state: { allowedDuringReplacement: true, waitForExtensions: true, resetsIdleTimer: false },
  set_approval_mode: { resetsIdleTimer: true },
  set_model: { resetsIdleTimer: true },
  fork: { isSessionReplacement: true, resetsIdleTimer: true },
  fork_branch: { resetsIdleTimer: true },
  clone: { isSessionReplacement: true, resetsIdleTimer: true },
  navigate_tree: { resetsIdleTimer: true },
  set_thinking_level: { resetsIdleTimer: true },
  compact: { resetsIdleTimer: true },
  set_session_name: { resetsIdleTimer: true },
  get_session_stats: { allowedDuringReplacement: true, resetsIdleTimer: true },
  get_last_assistant_text: { allowedDuringReplacement: true, resetsIdleTimer: true },
  set_auto_compaction: { resetsIdleTimer: true },
  clear_queue: { resetsIdleTimer: true },
  steer: { waitForExtensions: true, resetsIdleTimer: true, validatesImages: true },
  follow_up: { waitForExtensions: true, resetsIdleTimer: true, validatesImages: true },
  get_tools: { allowedDuringReplacement: true, resetsIdleTimer: true },
  get_commands: { allowedDuringReplacement: true, waitForExtensions: true, resetsIdleTimer: true },
  set_tools: { resetsIdleTimer: true },
  reload: { resetsIdleTimer: true },
  abort_compaction: { resetsIdleTimer: true },
  extension_ui_response: { allowedDuringReplacement: true, resetsIdleTimer: true },
  extension_ui_input: { allowedDuringReplacement: true, resetsIdleTimer: true },
  set_auto_retry: { resetsIdleTimer: true },
  bash: { resetsIdleTimer: true },
  abort_bash: { resetsIdleTimer: true },
};

export function isAgentCommandType(value: unknown): value is AgentCommandType {
  return typeof value === "string" && Object.hasOwn(AGENT_COMMAND_POLICIES, value);
}

/**
 * Validate and narrow a raw RPC command payload into a strongly-typed
 * `AgentCommand` discriminated union before dispatch.
 */
export function parseAgentCommand(raw: Record<string, unknown>): AgentCommand {
  const type = raw.type;
  if (!isAgentCommandType(type)) {
    throw new Error(`Unsupported command: ${String(type)}`);
  }

  switch (type) {
    case "set_approval_mode":
      if (!isApprovalMode(raw.mode)) throw new Error("Invalid approval mode");
      return { type, mode: raw.mode };
    case "prompt":
      return {
        type,
        message: raw.message as string,
        ...(raw.images !== undefined ? { images: raw.images as AgentImageAttachment[] } : {}),
        ...(raw.streamingBehavior === "steer" || raw.streamingBehavior === "followUp"
          ? { streamingBehavior: raw.streamingBehavior }
          : {}),
      };
    case "steer":
    case "follow_up":
      return {
        type,
        message: raw.message as string,
        ...(raw.images !== undefined ? { images: raw.images as AgentImageAttachment[] } : {}),
      };
    case "prepare_handoff":
      return {
        type,
        ...(typeof raw.instructions === "string" ? { instructions: raw.instructions } : {}),
      };
    case "set_model":
      return { type, provider: raw.provider as string, modelId: raw.modelId as string };
    case "fork":
    case "fork_branch":
      return { type, entryId: raw.entryId as string };
    case "clone":
      return { type, ...(typeof raw.leafId === "string" ? { leafId: raw.leafId } : {}) };
    case "navigate_tree":
      return { type, targetId: raw.targetId as string };
    case "set_thinking_level":
      return { type, level: raw.level as string };
    case "compact":
      return {
        type,
        ...(typeof raw.customInstructions === "string"
          ? { customInstructions: raw.customInstructions }
          : {}),
      };
    case "set_session_name":
      return { type, ...(typeof raw.name === "string" ? { name: raw.name } : {}) };
    case "set_auto_compaction":
    case "set_auto_retry":
      return { type, enabled: raw.enabled as boolean };
    case "set_tools":
      return {
        type,
        toolNames: raw.toolNames === null ? null : (raw.toolNames as string[] | undefined),
      };
    case "extension_ui_response":
      return raw as { type: "extension_ui_response" } & ExtensionUiResponse;
    case "extension_ui_input":
      return { type, id: raw.id as string, data: raw.data as string };
    case "bash":
      return {
        type,
        command: raw.command as string,
        ...(typeof raw.excludeFromContext === "boolean"
          ? { excludeFromContext: raw.excludeFromContext }
          : {}),
      };
    case "abort":
    case "get_state":
    case "get_session_stats":
    case "get_last_assistant_text":
    case "clear_queue":
    case "get_tools":
    case "get_commands":
    case "reload":
    case "abort_compaction":
    case "abort_bash":
      return { type };
  }
}
