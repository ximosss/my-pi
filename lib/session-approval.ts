import type { SessionManager } from "./pi-sdk/types";
import { TranscriptMetaCodec } from "./storage";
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

const approvalModeCodec = new TranscriptMetaCodec<ApprovalMode>({
  customType: SESSION_APPROVAL_TYPE,
  version: 1,
  parse: (data) => (isApprovalMode(data.mode) ? data.mode : undefined),
  serialize: (mode) => ({ version: 1, mode }),
});

export function readSessionApprovalMode(entries: readonly SessionEntry[]): ApprovalMode {
  return approvalModeCodec.read(entries) ?? "ask";
}

export function appendSessionApprovalMode(
  sessionManager: ApprovalSessionManager,
  mode: ApprovalMode,
): void {
  if (!isApprovalMode(mode)) throw new Error("Invalid approval mode");
  approvalModeCodec.append(sessionManager, mode);
}
