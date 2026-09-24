import { NextResponse } from "next/server";
import { connectEnabledSshConnections, listSshConnectionStatuses } from "@/lib/connection-manager";
import { createConnection, listConnections } from "@/lib/connections";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";

export async function GET() {
  void connectEnabledSshConnections();
  return NextResponse.json({ connections: listConnections(), statuses: listSshConnectionStatuses() }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  try {
    const connection = createConnection(await req.json() as Record<string, unknown>);
    return NextResponse.json({ connection }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
