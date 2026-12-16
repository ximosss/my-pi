import { NextResponse } from "next/server";
import { getRemoteHostForConnection } from "@/lib/federation";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { linkRemoteProject, listRemoteProjects } from "@/lib/remote-projects";

export const dynamic = "force-dynamic";

async function relay(response: Response): Promise<NextResponse> {
  const text = await response.text();
  return new NextResponse(text, {
    status: response.status,
    headers: {
      "Content-Type": response.headers.get("content-type") ?? "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const host = getRemoteHostForConnection(id);
  if (!host) return NextResponse.json({ error: "Connection not found" }, { status: 404 });
  try {
    const response = await host.request("/api/projects");
    if (!response.ok) return relay(response);
    const data = (await response.json()) as { projects?: Array<Record<string, unknown>> };
    const links = listRemoteProjects().filter((item) => item.connectionId === id);
    return NextResponse.json(
      {
        ...data,
        projects: (data.projects ?? []).map((project) => ({
          ...project,
          linkedProjectId: links.find((item) => item.remoteProjectId === project.id)?.id,
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 502 },
    );
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isApiRequestAllowed(req))
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req))
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  const { id } = await params;
  const host = getRemoteHostForConnection(id);
  if (!host) return NextResponse.json({ error: "Connection not found" }, { status: 404 });
  try {
    const body = await req.text();
    const requested = JSON.parse(body) as { remoteProjectId?: unknown };
    if (typeof requested.remoteProjectId === "string") {
      const listResponse = await host.request("/api/projects");
      if (!listResponse.ok) return relay(listResponse);
      const list = (await listResponse.json()) as {
        projects?: Array<{ id?: string; name?: string; primaryRoot?: string }>;
      };
      const project = list.projects?.find((item) => item.id === requested.remoteProjectId);
      if (!project?.id || !project.name || !project.primaryRoot)
        return NextResponse.json({ error: "Remote Project not found" }, { status: 404 });
      return NextResponse.json({
        project,
        linkedProject: linkRemoteProject({
          connectionId: id,
          remoteProjectId: project.id,
          name: project.name,
          primaryRoot: project.primaryRoot,
        }),
      });
    }
    const response = await host.request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (!response.ok) return relay(response);
    const data = (await response.json()) as {
      project?: { id?: unknown; name?: unknown; primaryRoot?: unknown };
    };
    if (
      !data.project ||
      typeof data.project.id !== "string" ||
      typeof data.project.name !== "string" ||
      typeof data.project.primaryRoot !== "string"
    ) {
      throw new Error("Remote My-Pi returned an invalid Project");
    }
    const linkedProject = linkRemoteProject({
      connectionId: id,
      remoteProjectId: data.project.id,
      name: data.project.name,
      primaryRoot: data.project.primaryRoot,
    });
    return NextResponse.json({ ...data, linkedProject });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 502 },
    );
  }
}
