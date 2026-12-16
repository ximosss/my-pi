import { stat } from "fs/promises";
import { resolve } from "path";
import { NextResponse } from "next/server";
import { getAgentDir } from "@/lib/pi-sdk/env";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import { getKernel, runPolicyTransition } from "@/lib/kernel";
import { getProjectTrustStatus, trustProject } from "@/lib/project-trust";

export const dynamic = "force-dynamic";

async function validateCwd(value: unknown): Promise<{ cwd: string } | { response: NextResponse }> {
  if (typeof value !== "string" || !value.trim()) {
    return { response: NextResponse.json({ error: "cwd required" }, { status: 400 }) };
  }

  const cwd = resolve(value);
  try {
    if (!(await stat(cwd)).isDirectory()) {
      return { response: NextResponse.json({ error: "cwd must be a directory" }, { status: 400 }) };
    }
  } catch {
    return { response: NextResponse.json({ error: "Directory does not exist" }, { status: 400 }) };
  }

  const allowedRoots = await getAllowedFileRoots();
  if (!isExistingFilePathAllowed(cwd, allowedRoots)) {
    return { response: NextResponse.json({ error: "Access denied" }, { status: 403 }) };
  }
  return { cwd };
}

export async function GET(req: Request) {
  const result = await validateCwd(new URL(req.url).searchParams.get("cwd"));
  if ("response" in result) return result.response;
  return NextResponse.json(getProjectTrustStatus(result.cwd, getAgentDir()));
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { cwd?: unknown };
    const result = await validateCwd(body.cwd);
    if ("response" in result) return result.response;

    const agentDir = getAgentDir();
    const current = getProjectTrustStatus(result.cwd, agentDir);
    if (!current.requiresTrust) {
      return NextResponse.json(
        { error: "This project has no resources that require trust" },
        { status: 409 },
      );
    }
    const kernel = getKernel();
    if (kernel.runtimeGuard.hasBusySessionForCwd(result.cwd)) {
      return NextResponse.json(
        { error: "Wait for the active session to finish before trusting this project" },
        { status: 409 },
      );
    }

    const status = await runPolicyTransition({
      commit: () => trustProject(result.cwd, agentDir),
      teardown: () =>
        kernel.eventBus.emitAsync({
          type: "project.trust.changed",
          cwd: result.cwd,
        }),
    });
    return NextResponse.json(status);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
