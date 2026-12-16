import { existsSync, unlinkSync } from "fs";
import { NextResponse } from "next/server";
import { SessionManager } from "@/lib/pi-sdk/sessions";
import { replaceForkedSessionCwd } from "@/lib/session-fork";
import { getProject, isProjectId } from "@/lib/projects";
import { getRpcSession } from "@/lib/rpc-manager";
import {
  cacheSessionPath,
  invalidateSessionListCache,
  resolveSessionPath,
} from "@/lib/session-reader";
import { appendSessionProjectMembership } from "@/lib/session-project";
import { appendInheritedSessionGoal } from "@/lib/session-goal";
import type { SessionEntry } from "@/lib/types";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: RouteContext) {
  if (!isApiRequestAllowed(req))
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req))
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });

  const { id } = await params;
  let incompleteForkPath: string | null = null;
  try {
    const body = (await req.json()) as { projectId?: unknown };
    if (!isProjectId(body.projectId))
      return NextResponse.json({ error: "Invalid project id" }, { status: 400 });
    const project = getProject(body.projectId);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

    const rpc = getRpcSession(id);
    const liveRpc = rpc?.isAlive() ? rpc : undefined;
    if (liveRpc?.isRunning()) {
      return NextResponse.json({ error: "Cannot fork a running chat" }, { status: 409 });
    }
    const sourcePath = liveRpc?.sessionFile || (await resolveSessionPath(id));
    if (!sourcePath || !existsSync(sourcePath)) {
      return NextResponse.json(
        { error: "Chat must be saved before it can be forked" },
        { status: 409 },
      );
    }

    const source = SessionManager.open(sourcePath);
    const leafId = source.getLeafId();
    if (!leafId)
      return NextResponse.json({ error: "Empty chats cannot be forked" }, { status: 409 });
    const forkedPath = source.createBranchedSession(leafId);
    if (!forkedPath || !existsSync(forkedPath)) throw new Error("Failed to fork chat");
    incompleteForkPath = forkedPath;

    replaceForkedSessionCwd(forkedPath, project.primaryRoot);
    const forked = SessionManager.open(forkedPath, source.getSessionDir());
    appendInheritedSessionGoal(forked, source.getEntries() as unknown as SessionEntry[], id);
    appendSessionProjectMembership(forked, project.id);
    const newSessionId = forked.getSessionId();
    cacheSessionPath(newSessionId, forkedPath);
    invalidateSessionListCache();
    incompleteForkPath = null;
    return NextResponse.json({
      ok: true,
      newSessionId,
      projectId: project.id,
      cwd: project.primaryRoot,
    });
  } catch (error) {
    if (incompleteForkPath) {
      try {
        unlinkSync(incompleteForkPath);
      } catch {
        /* best-effort rollback */
      }
      invalidateSessionListCache();
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
