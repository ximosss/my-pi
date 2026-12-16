/**
 * Pure, runtime-agnostic federated session-ID parser/formatter (works in Next.js
 * Edge proxy, Node API routes, and browser client modules).
 *
 * Centralizes `ssh:<connectionId>:<sessionId>` routing so no route, proxy, or
 * UI component duplicates raw `^ssh:...` regexes or `.startsWith("ssh:")` checks.
 */

const SESSION_UUID_RE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const REMOTE_SESSION_ID_RE = new RegExp(`^ssh:(${SESSION_UUID_RE}):(${SESSION_UUID_RE})$`, "i");

export interface RemoteSessionOrigin {
  readonly connectionId: string;
  readonly sessionId: string;
}

export type FederatedSessionRef =
  | { readonly kind: "ssh"; readonly connectionId: string; readonly sessionId: string }
  | { readonly kind: "local"; readonly sessionId: string };

export function formatRemoteSessionId(connectionId: string, sessionId: string): string {
  if (!sessionId || isRemoteSessionId(sessionId)) return sessionId;
  return `ssh:${connectionId}:${sessionId}`;
}

export function parseRemoteSessionId(value: string | null | undefined): RemoteSessionOrigin | null {
  if (!value || typeof value !== "string") return null;
  const match = REMOTE_SESSION_ID_RE.exec(value);
  return match ? { connectionId: match[1], sessionId: match[2] } : null;
}

export function parseFederatedSessionId(value: string): FederatedSessionRef {
  const remote = parseRemoteSessionId(value);
  if (remote) {
    return { kind: "ssh", connectionId: remote.connectionId, sessionId: remote.sessionId };
  }
  return { kind: "local", sessionId: value };
}

export function isRemoteSessionId(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith("ssh:");
}
