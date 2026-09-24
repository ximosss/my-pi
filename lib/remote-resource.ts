import type { SessionInfo } from "./types";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const REMOTE_SESSION_RE = new RegExp(`^ssh:(${UUID}):(${UUID})$`, "i");

export interface RemoteSessionOrigin {
  connectionId: string;
  sessionId: string;
}

export function remoteSessionId(connectionId: string, sessionId: string): string {
  return `ssh:${connectionId}:${sessionId}`;
}

export function parseRemoteSessionId(value: string): RemoteSessionOrigin | null {
  const match = REMOTE_SESSION_RE.exec(value);
  return match ? { connectionId: match[1], sessionId: match[2] } : null;
}

function mapRelationIds(value: unknown, connectionId: string): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return transformRemoteSessionReferences(value, connectionId);
}

export function remoteSessionInfo(
  session: SessionInfo,
  connectionId: string,
  localProjectId: string,
): SessionInfo {
  return {
    ...session,
    id: remoteSessionId(connectionId, session.id),
    projectId: localProjectId,
    ...(session.parentSessionId ? { parentSessionId: remoteSessionId(connectionId, session.parentSessionId) } : {}),
    ...(session.relation ? { relation: mapRelationIds(session.relation, connectionId) as SessionInfo["relation"] } : {}),
  };
}

export function transformRemoteSessionReferences(value: unknown, connectionId: string, key = ""): unknown {
  if (typeof value === "string") {
    return /(?:^|_)session_?id$/i.test(key) || /SessionId$/.test(key)
      ? remoteSessionId(connectionId, value)
      : value;
  }
  if (Array.isArray(value)) {
    const sessionIds = /sessionIds$/i.test(key);
    return value.map((item) => sessionIds && typeof item === "string"
      ? remoteSessionId(connectionId, item)
      : transformRemoteSessionReferences(item, connectionId));
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([childKey, childValue]) => [
    childKey,
    transformRemoteSessionReferences(childValue, connectionId, childKey),
  ]));
}

/** Remove this relay's origin qualifier before forwarding session-id fields to the remote server. */
export function unwrapRemoteSessionReferences(value: unknown, connectionId: string, key = ""): unknown {
  if (typeof value === "string") {
    if (!/(?:^|_)session_?id$/i.test(key) && !/SessionId$/.test(key)) return value;
    const origin = parseRemoteSessionId(value);
    return origin?.connectionId.toLowerCase() === connectionId.toLowerCase() ? origin.sessionId : value;
  }
  if (Array.isArray(value)) {
    const sessionIds = /sessionIds$/i.test(key);
    return value.map((item) => unwrapRemoteSessionReferences(item, connectionId, sessionIds ? "sessionId" : ""));
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([childKey, childValue]) => [
    childKey,
    unwrapRemoteSessionReferences(childValue, connectionId, childKey),
  ]));
}
