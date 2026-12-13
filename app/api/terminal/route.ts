import { stat } from "fs/promises";
import { resolve } from "path";
import { NextResponse } from "next/server";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import { getKernel } from "@/lib/kernel";
import { createTerminal, getTerminalShell } from "@/lib/terminal-manager";
import { resolveSessionPath } from "@/lib/session-reader";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { resolveProjectSandboxForCwd, resolveSessionSandbox } from "@/lib/sandbox/effective-policy";
import { wrapSandboxedCommand } from "@/lib/sandbox/command";
import { samePath } from "@/lib/paths";
import type { SessionEntry } from "@/lib/types";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req))
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req))
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  try {
    const body = (await req.json()) as {
      id?: unknown;
      sessionId?: unknown;
      cwd?: unknown;
      cols?: unknown;
      rows?: unknown;
    };
    if (body.id !== undefined && (typeof body.id !== "string" || !/^[a-f0-9]{32}$/.test(body.id))) {
      return NextResponse.json({ error: "Invalid terminal id" }, { status: 400 });
    }
    if (
      body.sessionId !== undefined &&
      (typeof body.sessionId !== "string" || !body.sessionId.trim())
    ) {
      return NextResponse.json({ error: "Invalid session id" }, { status: 400 });
    }
    if (typeof body.cwd !== "string" || !body.cwd.trim()) {
      return NextResponse.json({ error: "cwd required" }, { status: 400 });
    }
    const cwd = resolve(body.cwd);
    if (!(await stat(cwd)).isDirectory()) {
      return NextResponse.json({ error: "cwd must be a directory" }, { status: 400 });
    }
    const roots = await getAllowedFileRoots();
    if (!isExistingFilePathAllowed(cwd, roots)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    let policy = await resolveProjectSandboxForCwd(cwd);
    if (typeof body.sessionId === "string") {
      const running = getKernel().sessionSnapshots.getLiveSessionPolicy(body.sessionId);
      if (running && samePath(running.cwd, cwd) && running.sandboxPolicy) {
        policy = running.sandboxPolicy;
      } else {
        const sessionFile = await resolveSessionPath(body.sessionId);
        if (sessionFile) {
          const manager = SessionManager.open(sessionFile, undefined);
          if (samePath(manager.getCwd(), cwd)) {
            policy = (
              await resolveSessionSandbox(cwd, manager.getEntries() as unknown as SessionEntry[])
            ).policy;
          }
        }
      }
    }
    const shell = getTerminalShell();
    const wrapped = await wrapSandboxedCommand(shell.command, shell.args, policy, cwd);
    const id = createTerminal(
      cwd,
      typeof body.cols === "number" ? body.cols : 80,
      typeof body.rows === "number" ? body.rows : 24,
      body.id as string | undefined,
      wrapped,
    );
    return NextResponse.json({ id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
