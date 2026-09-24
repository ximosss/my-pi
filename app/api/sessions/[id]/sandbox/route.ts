import { NextResponse } from "next/server";
import { getRpcSession } from "@/lib/rpc-manager";
import { getSessionEntries, readSessionHeader, resolveSessionPath } from "@/lib/session-reader";
import { resolveSessionSandbox } from "@/lib/sandbox/effective-policy";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const live = getRpcSession(id);
    if (live?.isAlive() && live.sandboxPolicy) {
      return NextResponse.json({ override: live.sandboxOverride, effective: live.sandboxPolicy });
    }

    const sessionFile = await resolveSessionPath(id);
    if (!sessionFile) return NextResponse.json({ error: "Session not found" }, { status: 404 });
    const header = readSessionHeader(sessionFile);
    if (!header?.cwd) return NextResponse.json({ error: "Invalid session" }, { status: 400 });
    const resolved = await resolveSessionSandbox(header.cwd, getSessionEntries(sessionFile));
    return NextResponse.json({ override: resolved.override, effective: resolved.policy });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
