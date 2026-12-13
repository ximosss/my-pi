import { NextResponse } from "next/server";
import { jsonResponse } from "@/lib/json-response";
import {
  attachSessionProjectInfo,
  getSessionListVersion,
  listAllSessions,
  mergeSessionLists,
} from "@/lib/session-reader";
import { collectRemoteSessions } from "@/lib/federation";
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
    const [persistedSessions, runtimeSessions, remote] = await Promise.all([
      persistedSessionsPromise,
      attachSessionProjectInfo(getRpcSessionInfos()),
      collectRemoteSessions({ force }),
    ]);
    const sessions = mergeSessionLists(persistedSessions, runtimeSessions);
    return jsonResponse(
      req,
      {
        sessions: [...sessions, ...remote.sessions],
        sessionListVersion,
        runningSessionIds: [...getRunningRpcSessionIds(), ...remote.runningSessionIds],
        completionNotificationSuppressedSessionIds: [
          ...getCompletionNotificationSuppressedRpcSessionIds(),
          ...remote.completionNotificationSuppressedSessionIds,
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
