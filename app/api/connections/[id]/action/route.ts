import { NextResponse } from "next/server";
import { connectSshConnection, disconnectSshConnection, publicConnectionStatus } from "@/lib/connection-manager";
import { getConnection } from "@/lib/connections";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  const { id } = await params;
  if (!getConnection(id)) return NextResponse.json({ error: "Connection not found" }, { status: 404 });
  try {
    const body = await req.json() as { action?: unknown };
    if (body.action === "disconnect") return NextResponse.json({ status: publicConnectionStatus(await disconnectSshConnection(id)) });
    if (body.action === "connect" || body.action === "reconnect" || body.action === "test") {
      if (body.action === "reconnect") await disconnectSshConnection(id);
      return NextResponse.json({ status: publicConnectionStatus(await connectSshConnection(id)) });
    }
    return NextResponse.json({ error: "Invalid connection action" }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 502 });
  }
}
