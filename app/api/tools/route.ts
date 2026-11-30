import { NextResponse } from "next/server";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { writeDefaultPluginToolsEnabled, writeToolPolicy } from "@/lib/tool-policy";
import { loadToolsCatalog } from "@/lib/tools-service";

export const dynamic = "force-dynamic";

// GET /api/tools?cwd=<path>
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const cwd = searchParams.get("cwd");
  if (!cwd) return NextResponse.json({ error: "cwd required" }, { status: 400 });

  try {
    const allowedRoots = await getAllowedFileRoots();
    if (!isExistingFilePathAllowed(cwd, allowedRoots)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    return NextResponse.json(await loadToolsCatalog(cwd));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}

// PATCH /api/tools
// Updates global/project tool enablement policy or defaultPluginEnabled.
export async function PATCH(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }

  try {
    const body = (await req.json()) as {
      cwd?: unknown;
      toolName?: unknown;
      toolNames?: unknown;
      scope?: unknown;
      enabled?: unknown;
      defaultPluginEnabled?: unknown;
    };

    if (typeof body.cwd !== "string" || !body.cwd) {
      return NextResponse.json({ error: "cwd required" }, { status: 400 });
    }
    const allowedRoots = await getAllowedFileRoots();
    if (!isExistingFilePathAllowed(body.cwd, allowedRoots)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }

    if (body.defaultPluginEnabled !== undefined) {
      if (typeof body.defaultPluginEnabled !== "boolean") {
        return NextResponse.json(
          { error: "defaultPluginEnabled must be boolean" },
          { status: 400 },
        );
      }
      writeDefaultPluginToolsEnabled(body.defaultPluginEnabled);
      return NextResponse.json({
        success: true,
        reloadRequired: true,
        catalog: await loadToolsCatalog(body.cwd),
      });
    }

    const scope = body.scope;
    if (
      (scope !== "global" && scope !== "project") ||
      (typeof body.enabled !== "boolean" && !(scope === "project" && body.enabled === "inherit"))
    ) {
      return NextResponse.json({ error: "Valid scope and enabled required" }, { status: 400 });
    }

    const requestedNames: string[] = [];
    if (typeof body.toolName === "string" && body.toolName.trim()) {
      requestedNames.push(body.toolName.trim());
    }
    if (Array.isArray(body.toolNames)) {
      for (const item of body.toolNames) {
        if (typeof item !== "string" || !item.trim()) {
          return NextResponse.json(
            { error: "toolNames must contain non-empty strings" },
            { status: 400 },
          );
        }
        requestedNames.push(item.trim());
      }
    }
    const uniqueNames = [...new Set(requestedNames)];
    if (uniqueNames.length === 0) {
      return NextResponse.json({ error: "toolName or toolNames required" }, { status: 400 });
    }

    const catalog = await loadToolsCatalog(body.cwd);
    const knownNames = new Set(catalog.tools.map((tool) => tool.name));
    if (uniqueNames.some((name) => !knownNames.has(name))) {
      return NextResponse.json({ error: "Tool not found in current workspace" }, { status: 404 });
    }

    writeToolPolicy(uniqueNames, catalog.projectRoot, scope, body.enabled as boolean | "inherit");
    return NextResponse.json({
      success: true,
      reloadRequired: true,
      catalog: await loadToolsCatalog(body.cwd),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
