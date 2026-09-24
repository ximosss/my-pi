import { NextResponse } from "next/server";
import { connectEnabledSshConnections, discoverRemoteMyPiPort, listSshConnectionStatuses } from "@/lib/connection-manager";
import { createConnection, deleteConnection, listConnections, updateConnection } from "@/lib/connections";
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
    const body = await req.json() as Record<string, unknown>;
    let connection = createConnection(body);
    if (body.remotePort === undefined || body.remotePort === null || body.remotePort === "") {
      const discoveredPort = await discoverRemoteMyPiPort(connection);
      if (!discoveredPort) {
        deleteConnection(connection.id);
        return NextResponse.json({ error: "Could not find My pi on ports 30141–30150. Check the SSH host or specify the remote port in Advanced settings." }, { status: 400 });
      }
      connection = updateConnection(connection.id, { remotePort: discoveredPort }) ?? connection;
    }
    return NextResponse.json({ connection }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
