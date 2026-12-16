import { NextResponse } from "next/server";
import { getKernel } from "@/lib/kernel";
import {
  aggregateHostRunningSnapshots,
  listLinkedRemoteHosts,
  LocalExecutionHost,
} from "@/lib/federation";
import {
  getCompletionNotificationSuppressedRpcSessionIds,
  getRunningRpcSessionIds,
} from "@/lib/rpc-manager";

export const dynamic = "force-dynamic";

const localRunningHost = new LocalExecutionHost({
  async listSessions() {
    return {
      sessions: [],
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

// GET /api/agent/running - Lightweight snapshot for visible-tab polling.
export async function GET() {
  const snapshot = await aggregateHostRunningSnapshots([
    localRunningHost,
    ...listLinkedRemoteHosts(),
  ]);
  return NextResponse.json(
    {
      sessionListVersion: getKernel().sessionStore.getSessionListVersion(),
      runningSessionIds: snapshot.runningSessionIds,
      completionNotificationSuppressedSessionIds:
        snapshot.completionNotificationSuppressedSessionIds,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
