import { NextResponse } from "next/server";
import { existsSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import path from "path";
import { getAgentDir } from "@/lib/pi-sdk/env";
import { loadSkillsWithInstallInfo } from "@/lib/skills-service";
import { setDisableModelInvocation } from "@/lib/skill-frontmatter";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import { skillPolicyKey, writeSkillPolicy } from "@/lib/skill-policy";
import { samePath } from "@/lib/paths";

export const dynamic = "force-dynamic";

// GET /api/skills?cwd=<path>
// Uses DefaultResourceLoader (same logic as AgentSession startup) so settings.json
// skill paths, package skills, and .agents/skills directories are all included.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const cwd = searchParams.get("cwd");
  if (!cwd) return NextResponse.json({ error: "cwd required" }, { status: 400 });

  try {
    const allowedRoots = await getAllowedFileRoots();
    if (!isExistingFilePathAllowed(cwd, allowedRoots)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    return NextResponse.json(await loadSkillsWithInstallInfo(cwd));
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

// PATCH /api/skills — scoped enablement, or the legacy frontmatter visibility setting
export async function PATCH(req: Request) {
  try {
    const body = (await req.json()) as {
      cwd?: string;
      filePath?: string;
      scope?: "global" | "project";
      enabled?: boolean | "inherit";
      disableModelInvocation?: boolean;
    };
    const { filePath, disableModelInvocation } = body;
    if (typeof filePath !== "string" || !filePath)
      return NextResponse.json({ error: "filePath required" }, { status: 400 });
    if (body.scope !== undefined) {
      if (
        (body.scope !== "global" && body.scope !== "project") ||
        (typeof body.enabled !== "boolean" &&
          !(body.scope === "project" && body.enabled === "inherit")) ||
        typeof body.cwd !== "string" ||
        !body.cwd
      ) {
        return NextResponse.json(
          { error: "Valid cwd, scope and enabled required" },
          { status: 400 },
        );
      }
      const roots = await getAllowedFileRoots();
      if (!isExistingFilePathAllowed(body.cwd, roots)) {
        return NextResponse.json({ error: "Access denied" }, { status: 403 });
      }
      const catalog = await loadSkillsWithInstallInfo(body.cwd);
      // Accept only a skill actually discovered in this cwd, never arbitrary paths/keys.
      const skill = catalog.skills.find((item) => samePath(item.filePath, filePath));
      if (!skill || !catalog.projectRoot) {
        return NextResponse.json(
          { error: "Skill not found in current workspace" },
          { status: 404 },
        );
      }
      writeSkillPolicy(
        skillPolicyKey(skill, body.cwd, catalog.projectRoot),
        catalog.projectRoot,
        body.scope,
        body.enabled!,
      );
      return NextResponse.json({ success: true, reloadRequired: true });
    }
    if (typeof disableModelInvocation !== "boolean") {
      return NextResponse.json(
        { error: "disableModelInvocation must be boolean" },
        { status: 400 },
      );
    }
    if (!existsSync(filePath))
      return NextResponse.json({ error: "file not found" }, { status: 404 });
    const allowedRoots = new Set(await getAllowedFileRoots());
    allowedRoots.add(getAgentDir());
    // Globally installed skills live in ~/.agents/skills and are symlinked into
    // the agent's skills dir; isExistingFilePathAllowed resolves the symlink, so
    // the real target sits outside getAgentDir(). Allow the global skills root
    // too (the SDK always treats ~/.agents/skills as trusted).
    const globalSkillsDir = path.join(homedir(), ".agents", "skills");
    if (existsSync(globalSkillsDir)) allowedRoots.add(globalSkillsDir);
    if (!isExistingFilePathAllowed(filePath, allowedRoots)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }

    const content = readFileSync(filePath, "utf8");
    const updated = setDisableModelInvocation(content, disableModelInvocation);
    writeFileSync(filePath, updated, "utf8");
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
