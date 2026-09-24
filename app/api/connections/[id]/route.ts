import { NextResponse } from "next/server";
import { disconnectSshConnection, getSshConnectionStatus, publicConnectionStatus } from "@/lib/connection-manager";
import { deleteConnection, getConnection, updateConnection } from "@/lib/connections";
import { unlinkRemoteProjectsForConnection } from "@/lib/remote-projects";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const connection = getConnection(id);
  if (!connection) return NextResponse.json({ error: "Connection not found" }, { status: 404 });
  return NextResponse.json({ connection, status: publicConnectionStatus(getSshConnectionStatus(id)) }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  const { id } = await params;
  try {
    const previous = getConnection(id);
    if (!previous) return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    const connection = updateConnection(id, await req.json() as Record<string, unknown>);
    if (!connection) return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    if (!connection.enabled || previous.host !== connection.host || previous.user !== connection.user
      || previous.port !== connection.port || previous.identityFile !== connection.identityFile
      || previous.remotePort !== connection.remotePort) {
      await disconnectSshConnection(id);
    }
    return NextResponse.json({ connection, status: publicConnectionStatus(getSshConnectionStatus(id)) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  const { id } = await params;
  await disconnectSshConnection(id);
  const connection = deleteConnection(id);
  if (!connection) return NextResponse.json({ error: "Connection not found" }, { status: 404 });
  unlinkRemoteProjectsForConnection(id);
  return NextResponse.json({ success: true });
}
