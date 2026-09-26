import type { SessionManager } from "@earendil-works/pi-coding-agent";
import type { SessionEntry } from "./types";

export const SESSION_APPROVAL_TYPE = "pi-web:approval-mode";

export type ApprovalMode = "ask" | "approve-for-me" | "full-access";

export interface ApprovalModeController {
  mode: ApprovalMode;
}

type ApprovalSessionManager = Pick<SessionManager, "appendCustomEntry">;

export function isApprovalMode(value: unknown): value is ApprovalMode {
  return value === "ask" || value === "approve-for-me" || value === "full-access";
}

export function readSessionApprovalMode(entries: readonly SessionEntry[]): ApprovalMode {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.type !== "custom" || entry.customType !== SESSION_APPROVAL_TYPE) continue;
    const data = entry.data;
    if (
      typeof data === "object"
      && data !== null
      && !Array.isArray(data)
      && (data as { version?: unknown }).version === 1
      && isApprovalMode((data as { mode?: unknown }).mode)
    ) return (data as { mode: ApprovalMode }).mode;
  }
  return "ask";
}

export function appendSessionApprovalMode(sessionManager: ApprovalSessionManager, mode: ApprovalMode): void {
  if (!isApprovalMode(mode)) throw new Error("Invalid approval mode");
  sessionManager.appendCustomEntry(SESSION_APPROVAL_TYPE, { version: 1, mode });
}
