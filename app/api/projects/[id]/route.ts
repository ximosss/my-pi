import { NextResponse } from "next/server";
import { deleteProject, isProjectId, updateProject } from "@/lib/projects";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { invalidateAllowedFileRootsCache } from "@/lib/allowed-roots";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: RouteContext) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  const { id } = await params;
  if (!isProjectId(id)) return NextResponse.json({ error: "Invalid project id" }, { status: 400 });
  try {
    const body = await req.json() as { name?: unknown; pinned?: unknown; primaryRoot?: unknown };
    if (body.name === undefined && body.pinned === undefined && body.primaryRoot === undefined) {
      return NextResponse.json({ error: "No project changes were provided" }, { status: 400 });
    }
    const project = updateProject(id, body);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    invalidateAllowedFileRootsCache();
    return NextResponse.json({ project });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /already registered/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(req: Request, { params }: RouteContext) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  const { id } = await params;
  if (!isProjectId(id)) return NextResponse.json({ error: "Invalid project id" }, { status: 400 });
  try {
    const project = deleteProject(id);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    invalidateAllowedFileRootsCache();
    return NextResponse.json({ removed: project, chatsDeleted: 0 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
