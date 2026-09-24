import { NextResponse } from "next/server";
import { getSessionListVersion } from "@/lib/session-reader";
import { listRemoteProjects } from "@/lib/remote-projects";
import { remoteFetch } from "@/lib/connection-manager";
import { remoteSessionId } from "@/lib/remote-resource";
import {
  getCompletionNotificationSuppressedRpcSessionIds,
  getRunningRpcSessionIds,
} from "@/lib/rpc-manager";

export const dynamic = "force-dynamic";

// GET /api/agent/running - Lightweight snapshot for visible-tab polling.
export async function GET() {
  const connectionIds = [...new Set(listRemoteProjects().map((project) => project.connectionId))];
  const snapshots = await Promise.allSettled(connectionIds.map(async (connectionId) => {
    const response = await remoteFetch(connectionId, "/api/agent/running");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as {
      runningSessionIds?: string[];
      completionNotificationSuppressedSessionIds?: string[];
    };
    return {
      running: (data.runningSessionIds ?? []).map((id) => remoteSessionId(connectionId, id)),
      suppressed: (data.completionNotificationSuppressedSessionIds ?? []).map((id) => remoteSessionId(connectionId, id)),
    };
  }));
  const remote = snapshots.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  return NextResponse.json(
    {
      sessionListVersion: getSessionListVersion(),
      runningSessionIds: [...getRunningRpcSessionIds(), ...remote.flatMap((item) => item.running)],
      completionNotificationSuppressedSessionIds: [
        ...getCompletionNotificationSuppressedRpcSessionIds(),
        ...remote.flatMap((item) => item.suppressed),
      ],
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
