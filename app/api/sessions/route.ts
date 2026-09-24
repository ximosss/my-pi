import { NextResponse } from "next/server";
import { jsonResponse } from "@/lib/json-response";
import {
  attachSessionProjectInfo,
  getSessionListVersion,
  listAllSessions,
  mergeSessionLists,
} from "@/lib/session-reader";
import { listRemoteProjects } from "@/lib/remote-projects";
import { remoteFetch } from "@/lib/connection-manager";
import { remoteSessionId, remoteSessionInfo } from "@/lib/remote-resource";
import type { SessionInfo } from "@/lib/types";
import {
  getCompletionNotificationSuppressedRpcSessionIds,
  getRpcSessionInfos,
  getRunningRpcSessionIds,
} from "@/lib/rpc-manager";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const force = new URL(req.url).searchParams.get("force") === "1";
    const persistedSessionsPromise = listAllSessions({ force });
    // Capture before awaiting: mutations during the scan still require a later refresh.
    const sessionListVersion = getSessionListVersion();
    const [persistedSessions, runtimeSessions] = await Promise.all([
      persistedSessionsPromise,
      attachSessionProjectInfo(getRpcSessionInfos()),
    ]);
    const sessions = mergeSessionLists(persistedSessions, runtimeSessions);
    const links = listRemoteProjects();
    const linksByConnection = Map.groupBy(links, (link) => link.connectionId);
    const remoteResults = await Promise.allSettled([...linksByConnection].map(async ([connectionId, connectionLinks]) => {
      const response = await remoteFetch(connectionId, `/api/sessions${force ? "?force=1" : ""}`);
      if (!response.ok) throw new Error(`Remote sessions returned HTTP ${response.status}`);
      const data = await response.json() as {
        sessions?: SessionInfo[];
        runningSessionIds?: string[];
        completionNotificationSuppressedSessionIds?: string[];
      };
      const linkByRemoteProject = new Map(connectionLinks.map((link) => [link.remoteProjectId, link]));
      const remoteSessions = (data.sessions ?? []).flatMap((session) => {
        const link = session.projectId ? linkByRemoteProject.get(session.projectId) : undefined;
        return link ? [remoteSessionInfo(session, connectionId, link.id)] : [];
      });
      const visibleRemoteIds = new Set(remoteSessions.map((session) => session.id));
      const mapVisibleIds = (ids: string[] | undefined) => (ids ?? [])
        .map((id) => remoteSessionId(connectionId, id))
        .filter((id) => visibleRemoteIds.has(id));
      return {
        sessions: remoteSessions,
        runningSessionIds: mapVisibleIds(data.runningSessionIds),
        completionNotificationSuppressedSessionIds: mapVisibleIds(data.completionNotificationSuppressedSessionIds),
      };
    }));
    const remote = remoteResults.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    return jsonResponse(
      req,
      {
        sessions: [...sessions, ...remote.flatMap((result) => result.sessions)],
        sessionListVersion,
        runningSessionIds: [...getRunningRpcSessionIds(), ...remote.flatMap((result) => result.runningSessionIds)],
        completionNotificationSuppressedSessionIds: [
          ...getCompletionNotificationSuppressedRpcSessionIds(),
          ...remote.flatMap((result) => result.completionNotificationSuppressedSessionIds),
        ],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      { error: String(error) },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
