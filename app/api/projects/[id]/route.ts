import { NextResponse } from "next/server";
import { deleteProject, getProject, isProjectId, updateProject } from "@/lib/projects";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { getKernel } from "@/lib/kernel";
import { resolve } from "node:path";
import { detectSandboxCapability } from "@/lib/sandbox/backend";
import { getRemoteProject, unlinkRemoteProject, updateRemoteProject } from "@/lib/remote-projects";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: RouteContext) {
  if (!isApiRequestAllowed(req))
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req))
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  const { id } = await params;
  if (!isProjectId(id)) return NextResponse.json({ error: "Invalid project id" }, { status: 400 });
  try {
    const body = (await req.json()) as {
      name?: unknown;
      pinned?: unknown;
      primaryRoot?: unknown;
      sandbox?: unknown;
    };
    const remote = getRemoteProject(id);
    if (remote) {
      if (body.primaryRoot !== undefined || body.sandbox !== undefined) {
        return NextResponse.json(
          { error: "Remote Project roots and Sandbox are managed by the remote My-Pi" },
          { status: 400 },
        );
      }
      const project = updateRemoteProject(id, body);
      return NextResponse.json({
        project: project
          ? {
              ...project,
              additionalRoots: [],
              sandbox: { mode: "off", network: false },
              remote: true,
            }
          : null,
      });
    }
    if (
      body.name === undefined &&
      body.pinned === undefined &&
      body.primaryRoot === undefined &&
      body.sandbox === undefined
    ) {
      return NextResponse.json({ error: "No project changes were provided" }, { status: 400 });
    }
    const previous = getProject(id);
    if (!previous) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    const kernel = getKernel();
    if (body.sandbox !== undefined && kernel.runtimeGuard.hasBusySessionForProject(id)) {
      return NextResponse.json(
        { error: "Cannot change Sandbox while a Project Chat is running" },
        { status: 409 },
      );
    }
    if (
      body.sandbox &&
      typeof body.sandbox === "object" &&
      !Array.isArray(body.sandbox) &&
      ((body.sandbox as { mode?: unknown }).mode === "read-only" ||
        (body.sandbox as { mode?: unknown }).mode === "workspace-write")
    ) {
      const capability = await detectSandboxCapability();
      if (!capability.available) {
        return NextResponse.json(
          {
            error:
              [capability.reason, capability.installHint].filter(Boolean).join(" ") ||
              "Sandbox is unavailable",
          },
          { status: 409 },
        );
      }
    }

    const project = updateProject(id, body);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    kernel.eventBus.emitSync({ type: "project.roots.changed", projectId: id });
    if (body.sandbox !== undefined) {
      await kernel.eventBus.emitAsync({
        type: "project.sandbox.changed",
        projectId: id,
        affectedRoots: [
          previous.primaryRoot,
          ...previous.additionalRoots,
          `${resolve(previous.primaryRoot)}-worktrees`,
        ],
      });
    }
    return NextResponse.json({ project });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /already registered/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(req: Request, { params }: RouteContext) {
  if (!isApiRequestAllowed(req))
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  const { id } = await params;
  if (!isProjectId(id)) return NextResponse.json({ error: "Invalid project id" }, { status: 400 });
  try {
    const remote = unlinkRemoteProject(id);
    if (remote) return NextResponse.json({ removed: remote, chatsDeleted: 0 });
    const project = deleteProject(id);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    getKernel().eventBus.emitSync({ type: "project.roots.changed", projectId: id });
    return NextResponse.json({ removed: project, chatsDeleted: 0 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
