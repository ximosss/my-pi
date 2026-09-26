import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { ApprovalMode } from "./session-approval";
import type { ToolPreset } from "./tool-presets";

export const DEFAULT_SESSION_THINKING_LEVEL: ThinkingLevel = "medium";
export const DEFAULT_SESSION_APPROVAL_MODE: ApprovalMode = "approve-for-me";
export const DEFAULT_SESSION_TOOL_PRESET: ToolPreset = "default";
