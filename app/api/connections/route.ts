import { NextResponse } from "next/server";
import { connectSshConnection, discoverRemoteMyPiPort, listSshConnectionStatuses } from "@/lib/connection-manager";
import { createConnection, listConnections, updateConnection } from "@/lib/connections";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";

export async function GET() {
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
        connection = updateConnection(connection.id, { enabled: false }) ?? connection;
        return NextResponse.json({
          connection,
          warning: "My-Pi was not found on ports 30141–30150. Specify its port in Advanced settings, then connect.",
        }, { status: 201 });
      }
      connection = updateConnection(connection.id, { remotePort: discoveredPort }) ?? connection;
    }
    const status = connection.enabled ? await connectSshConnection(connection.id) : undefined;
    return NextResponse.json({ connection, status }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
