import { NextResponse } from "next/server";
import { createProject, listProjects } from "@/lib/projects";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { invalidateAllowedFileRootsCache } from "@/lib/allowed-roots";
import { listRemoteProjects } from "@/lib/remote-projects";
import { getSshConnectionStatus, publicConnectionStatus } from "@/lib/connection-manager";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const remoteProjects = listRemoteProjects().map((project) => ({
      ...project,
      additionalRoots: [],
      sandbox: { mode: "off" as const, network: false },
      remote: true as const,
      connectionStatus: publicConnectionStatus(getSshConnectionStatus(project.connectionId)),
    }));
    return NextResponse.json({ projects: [...listProjects(), ...remoteProjects] });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  try {
    const body = await req.json() as { name?: unknown; primaryRoot?: unknown };
    const project = createProject({ name: body.name, primaryRoot: body.primaryRoot });
    invalidateAllowedFileRootsCache();
    return NextResponse.json({ project }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /already registered/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
