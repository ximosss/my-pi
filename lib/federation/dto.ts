import type { RemoteProjectLink } from "../remote-projects";
import type { SessionInfo } from "../types";
import { formatRemoteSessionId } from "./session-id";

type SessionRelation = NonNullable<SessionInfo["relation"]>;

/**
 * Layer-4 explicit DTO translators for federated SSH host endpoints.
 *
 * Replaces blind key-name regex rewriting on known federation endpoints
 * (`/api/sessions`, `/api/agent/running`, `/api/agent/new`) with typed
 * schema-aware field translation.
 */

export interface RawRemoteSessionsPayload {
  readonly sessions?: readonly SessionInfo[];
  readonly runningSessionIds?: readonly string[];
  readonly completionNotificationSuppressedSessionIds?: readonly string[];
}

export interface RawRemoteRunningPayload {
  readonly runningSessionIds?: readonly string[];
  readonly completionNotificationSuppressedSessionIds?: readonly string[];
}

function qualifyRelation(relation: SessionRelation, connectionId: string): SessionRelation {
  switch (relation.kind) {
    case "fork":
      return {
        ...relation,
        ...(relation.originSessionId
          ? { originSessionId: formatRemoteSessionId(connectionId, relation.originSessionId) }
          : {}),
      };
    case "handoff":
    case "side":
      return {
        ...relation,
        sourceSessionId: formatRemoteSessionId(connectionId, relation.sourceSessionId),
      };
    case "subagent":
      return {
        ...relation,
        parentSessionId: formatRemoteSessionId(connectionId, relation.parentSessionId),
      };
  }
}

export function qualifySessionInfo(
  session: SessionInfo,
  connectionId: string,
  localProjectId: string,
): SessionInfo {
  return {
    ...session,
    id: formatRemoteSessionId(connectionId, session.id),
    projectId: localProjectId,
    ...(session.parentSessionId
      ? { parentSessionId: formatRemoteSessionId(connectionId, session.parentSessionId) }
      : {}),
    ...(session.relation ? { relation: qualifyRelation(session.relation, connectionId) } : {}),
  };
}

export function qualifySessionListPayload(
  payload: RawRemoteSessionsPayload,
  connectionId: string,
  links: readonly RemoteProjectLink[],
): {
  sessions: SessionInfo[];
  runningSessionIds: string[];
  completionNotificationSuppressedSessionIds: string[];
} {
  const linkByRemoteProject = new Map(links.map((link) => [link.remoteProjectId, link]));
  const sessions = (payload.sessions ?? []).flatMap((session) => {
    const link = session.projectId ? linkByRemoteProject.get(session.projectId) : undefined;
    return link ? [qualifySessionInfo(session, connectionId, link.id)] : [];
  });
  const visibleIds = new Set(sessions.map((session) => session.id));
  const qualifyVisibleIds = (ids: readonly string[] | undefined) =>
    (ids ?? [])
      .map((id) => formatRemoteSessionId(connectionId, id))
      .filter((id) => visibleIds.has(id));

  return {
    sessions,
    runningSessionIds: qualifyVisibleIds(payload.runningSessionIds),
    completionNotificationSuppressedSessionIds: qualifyVisibleIds(
      payload.completionNotificationSuppressedSessionIds,
    ),
  };
}

export function qualifyRunningSnapshotPayload(
  payload: RawRemoteRunningPayload,
  connectionId: string,
): {
  runningSessionIds: string[];
  completionNotificationSuppressedSessionIds: string[];
} {
  return {
    runningSessionIds: (payload.runningSessionIds ?? []).map((id) =>
      formatRemoteSessionId(connectionId, id),
    ),
    completionNotificationSuppressedSessionIds: (
      payload.completionNotificationSuppressedSessionIds ?? []
    ).map((id) => formatRemoteSessionId(connectionId, id)),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Qualify known session-ID fields returned by `POST /api/agent/new` without
 * mutating arbitrary text or user-supplied payload fields.
 */
export function qualifyCreateSessionPayload(payload: unknown, connectionId: string): unknown {
  if (!isRecord(payload)) return payload;
  const out: Record<string, unknown> = { ...payload };
  if (typeof out.sessionId === "string" && out.sessionId) {
    out.sessionId = formatRemoteSessionId(connectionId, out.sessionId);
  }
  if (isRecord(out.state)) {
    const state: Record<string, unknown> = { ...out.state };
    if (typeof state.sessionId === "string" && state.sessionId) {
      state.sessionId = formatRemoteSessionId(connectionId, state.sessionId);
    }
    out.state = state;
  }
  return out;
}

const SESSION_ENTRY_MEDIA_URL_RE = /^\/api\/sessions\/([^/?#]+)(\/entries\/.*)$/;

function qualifyDeferredMediaUrl(url: string, connectionId: string): string {
  const match = SESSION_ENTRY_MEDIA_URL_RE.exec(url);
  if (!match) return url;
  let decoded: string;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    return url;
  }
  const qualified = formatRemoteSessionId(connectionId, decoded);
  if (qualified === decoded) return url;
  return `/api/sessions/${encodeURIComponent(qualified)}${match[2]}`;
}

function qualifyMessageMediaUrls(message: unknown, connectionId: string): unknown {
  if (!isRecord(message) || !Array.isArray(message.content)) return message;
  let changed = false;
  const content = message.content.map((block) => {
    if (!isRecord(block) || block.type !== "image" || !isRecord(block.source)) return block;
    if (block.source.type !== "url" || typeof block.source.url !== "string") return block;
    const nextUrl = qualifyDeferredMediaUrl(block.source.url, connectionId);
    if (nextUrl === block.source.url) return block;
    changed = true;
    return {
      ...block,
      source: {
        ...block.source,
        url: nextUrl,
      },
    };
  });
  return changed ? { ...message, content } : message;
}

/**
 * Qualify remote session detail and context payloads (`GET /api/sessions/[id]`
 * and `GET /api/sessions/[id]/context`), translating `info.id`, `info.projectId`,
 * `info.parentSessionId`, `info.relation`, and deferred tool-result image URLs.
 */
export function qualifySessionDetailPayload(
  payload: unknown,
  connectionId: string,
  links: readonly RemoteProjectLink[] = [],
): unknown {
  if (!isRecord(payload)) return payload;
  let out: Record<string, unknown> | null = null;

  if (isRecord(payload.info) && typeof payload.info.id === "string" && payload.info.id) {
    const info = payload.info as unknown as SessionInfo;
    const linkByRemoteProject = new Map(links.map((link) => [link.remoteProjectId, link]));
    const mappedProjectId =
      typeof info.projectId === "string"
        ? (linkByRemoteProject.get(info.projectId)?.id ?? info.projectId)
        : info.projectId;
    const qualifiedInfo: SessionInfo = {
      ...info,
      id: formatRemoteSessionId(connectionId, info.id),
      ...(mappedProjectId !== undefined ? { projectId: mappedProjectId } : {}),
      ...(info.parentSessionId
        ? { parentSessionId: formatRemoteSessionId(connectionId, info.parentSessionId) }
        : {}),
      ...(info.relation ? { relation: qualifyRelation(info.relation, connectionId) } : {}),
    };
    out = { ...payload, info: qualifiedInfo };
  }

  const target = out ?? payload;
  if (isRecord(target.context) && Array.isArray(target.context.messages)) {
    let messagesChanged = false;
    const messages = target.context.messages.map((message) => {
      const next = qualifyMessageMediaUrls(message, connectionId);
      if (next !== message) messagesChanged = true;
      return next;
    });
    if (messagesChanged) {
      out = {
        ...target,
        context: {
          ...target.context,
          messages,
        },
      };
    }
  }

  return out ?? payload;
}
