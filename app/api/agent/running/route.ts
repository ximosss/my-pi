import { NextResponse } from "next/server";
import { getSessionListVersion } from "@/lib/session-reader";
import { collectRemoteRunningSnapshots } from "@/lib/federation";
import {
  getCompletionNotificationSuppressedRpcSessionIds,
  getRunningRpcSessionIds,
} from "@/lib/rpc-manager";

export const dynamic = "force-dynamic";

// GET /api/agent/running - Lightweight snapshot for visible-tab polling.
export async function GET() {
  const remote = await collectRemoteRunningSnapshots();
  return NextResponse.json(
    {
      sessionListVersion: getSessionListVersion(),
      runningSessionIds: [...getRunningRpcSessionIds(), ...remote.runningSessionIds],
      completionNotificationSuppressedSessionIds: [
        ...getCompletionNotificationSuppressedRpcSessionIds(),
        ...remote.completionNotificationSuppressedSessionIds,
      ],
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
