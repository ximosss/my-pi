import { NextResponse } from "next/server";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { getProject, isProjectId, listProjects } from "@/lib/projects";
import { isApiRequestAllowed } from "@/lib/request-security";
import { appendSessionProjectMembership } from "@/lib/session-project";
import { getKernel } from "@/lib/kernel";
import {
  invalidateSessionListCache,
  listAllSessions,
  resolveSessionPath,
} from "@/lib/session-reader";
import { projectIdentityKey } from "@/lib/project-identity";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: RouteContext) {
  if (!isApiRequestAllowed(req))
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  const { id } = await params;
  if (!isProjectId(id)) return NextResponse.json({ error: "Invalid project id" }, { status: 400 });
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  try {
    const projectKey = projectIdentityKey(project.primaryRoot);
    const registeredIds = new Set(listProjects().map((item) => item.id));
    const candidates = (await listAllSessions({ force: true })).filter(
      (session) =>
        (session.projectId === undefined ||
          (typeof session.projectId === "string" && !registeredIds.has(session.projectId))) &&
        session.relation?.kind !== "subagent" &&
        session.projectKey === projectKey,
    );
    const adopted: string[] = [];
    const skippedBusy: string[] = [];
    const sessionSnapshots = getKernel().sessionSnapshots;
    for (const session of candidates) {
      const liveStatus = sessionSnapshots.adoptLiveSessionProject(session.id, id);
      if (liveStatus === "busy") {
        skippedBusy.push(session.id);
        continue;
      }
      if (liveStatus === "adopted") {
        adopted.push(session.id);
        continue;
      }
      const filePath = session.path || (await resolveSessionPath(session.id));
      if (!filePath) continue;
      appendSessionProjectMembership(SessionManager.open(filePath), id);
      adopted.push(session.id);
    }
    if (adopted.length > 0) invalidateSessionListCache();
    return NextResponse.json({ adopted, adoptedCount: adopted.length, skippedBusy });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
