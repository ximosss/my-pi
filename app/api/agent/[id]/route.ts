import { NextResponse } from "next/server";
import { resolveSessionPath } from "@/lib/session-reader";
import {
  startRpcSession,
  getRpcSession,
  setRpcSessionSandbox,
  setRpcSessionTools,
} from "@/lib/rpc-manager";
import { killTerminalsWithinRoots } from "@/lib/terminal-manager";
import { sandboxReadRoots } from "@/lib/sandbox/policy";
import { invalidateFileIndexCache } from "@/lib/file-index-cache";

// POST /api/agent/[id] - Send a command to an existing session
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let commandType: string | undefined;
  let promptAccepted = false;

  try {
    const body = (await req.json()) as { type: string; [key: string]: unknown };
    commandType = typeof body.type === "string" ? body.type : undefined;
    const requestedToolNames = body.toolNames;
    if (
      requestedToolNames !== undefined &&
      requestedToolNames !== null &&
      (!Array.isArray(requestedToolNames) ||
        requestedToolNames.some((name) => typeof name !== "string"))
    ) {
      throw new Error("toolNames must be an array of strings or null");
    }
    const toolNames = requestedToolNames as string[] | null | undefined;

    // Fast path: already-running session
    const existing = getRpcSession(id);
    if (body.type === "set_tools" || body.type === "set_sandbox") {
      const filePath = existing?.sessionFile || (await resolveSessionPath(id)) || undefined;
      if (!existing?.isAlive() && !filePath) {
        return NextResponse.json({ error: "Session not found" }, { status: 404 });
      }
      if (body.type === "set_sandbox") {
        const changed = await setRpcSessionSandbox(id, filePath, body.override);
        killTerminalsWithinRoots(sandboxReadRoots(changed.policy));
        invalidateFileIndexCache();
        return NextResponse.json({
          success: true,
          data: {
            sessionId: changed.sessionId,
            recreated: changed.recreated,
            override: changed.override,
            policy: changed.policy,
          },
        });
      }
      const changed = await setRpcSessionTools(id, filePath, toolNames);
      return NextResponse.json({
        success: true,
        data: { sessionId: changed.sessionId, recreated: changed.recreated },
      });
    }
    if (existing?.isAlive()) {
      const result = await existing.send(body);
      promptAccepted = body.type === "prompt";
      return NextResponse.json({ success: true, data: result });
    }

    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json(
        {
          error: "Session not found",
          ...(body.type === "prompt" ? { code: "prompt_rejected", accepted: false } : {}),
        },
        { status: 404 },
      );
    }

    const { session } = await startRpcSession(id, filePath, undefined, {
      ...(Array.isArray(toolNames) ? { toolNames } : {}),
    });
    const result = await session.send(body);
    promptAccepted = body.type === "prompt";

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : String(error),
        ...(commandType === "prompt" && !promptAccepted
          ? { code: "prompt_rejected", accepted: false }
          : {}),
      },
      { status: 500 },
    );
  }
}

// GET /api/agent/[id] - Get current agent state
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  try {
    const session = getRpcSession(id);
    if (!session || !session.isAlive()) {
      return NextResponse.json({ running: false });
    }

    const state = await session.send({ type: "get_state" });
    return NextResponse.json({ running: true, state });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
