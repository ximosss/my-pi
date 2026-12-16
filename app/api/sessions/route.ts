import { NextResponse } from "next/server";
import { jsonResponse } from "@/lib/json-response";
import {
  attachSessionProjectInfo,
  getSessionListVersion,
  listAllSessions,
  mergeSessionLists,
} from "@/lib/session-reader";
import { aggregateHostSessions, listLinkedRemoteHosts, LocalExecutionHost } from "@/lib/federation";
import {
  getCompletionNotificationSuppressedRpcSessionIds,
  getRpcSessionInfos,
  getRunningRpcSessionIds,
} from "@/lib/rpc-manager";

export const dynamic = "force-dynamic";

const localExecutionHost = new LocalExecutionHost({
  async listSessions({ force } = {}) {
    const [persistedSessions, runtimeSessions] = await Promise.all([
      listAllSessions({ force }),
      attachSessionProjectInfo(getRpcSessionInfos()),
    ]);
    return {
      sessions: mergeSessionLists(persistedSessions, runtimeSessions),
      runningSessionIds: getRunningRpcSessionIds(),
      completionNotificationSuppressedSessionIds:
        getCompletionNotificationSuppressedRpcSessionIds(),
    };
  },
  getRunningSnapshot() {
    return {
      runningSessionIds: getRunningRpcSessionIds(),
      completionNotificationSuppressedSessionIds:
        getCompletionNotificationSuppressedRpcSessionIds(),
    };
  },
});

export async function GET(req: Request) {
  try {
    const force = new URL(req.url).searchParams.get("force") === "1";
    // Capture before awaiting: mutations during the scan still require a later refresh.
    const sessionListVersion = getSessionListVersion();
    const aggregated = await aggregateHostSessions(
      [localExecutionHost, ...listLinkedRemoteHosts()],
      { force },
    );
    return jsonResponse(
      req,
      {
        sessions: aggregated.sessions,
        sessionListVersion,
        runningSessionIds: aggregated.runningSessionIds,
        completionNotificationSuppressedSessionIds:
          aggregated.completionNotificationSuppressedSessionIds,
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
