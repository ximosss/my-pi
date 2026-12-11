import { NextResponse } from "next/server";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { existsSync } from "fs";
import { randomUUID } from "crypto";
import { createChatWorkspace } from "@/lib/chat-workspace";
import { allowFileRoot } from "@/lib/file-access";
import { invalidateSessionListCache } from "@/lib/session-reader";
import { startRpcSession } from "@/lib/rpc-manager";
import { getProject, isPathInProject, isProjectId } from "@/lib/projects";
import { getRemoteProject } from "@/lib/remote-projects";
import { remoteFetch } from "@/lib/connection-manager";
import { transformRemoteSessionReferences } from "@/lib/remote-resource";
import { DEFAULT_SESSION_THINKING_LEVEL } from "@/lib/session-defaults";

const THINKING_LEVELS = new Set<ThinkingLevel>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

function parseThinkingLevel(value: unknown): ThinkingLevel | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string" && THINKING_LEVELS.has(value as ThinkingLevel)) {
    return value as ThinkingLevel;
  }
  throw new Error(`Invalid thinking level: ${String(value)}`);
}
// POST /api/agent/new  body: { cwd: string; type: string; message?: string; ... }
// Spawns a brand-new pi session. Most calls immediately send the first command;
// type:"ensure_session" only creates the runtime so clients can query commands.
// Returns pi's real session id plus the model/thinking state selected at startup.
export async function POST(req: Request) {
  let commandType: string | undefined;
  let promptAccepted = false;
  try {
    const body = (await req.json()) as {
      cwd?: string | null;
      allocateWorkspace?: boolean;
      [key: string]: unknown;
    };
    const { cwd: rawCwd, allocateWorkspace, ...requestedCommand } = body;
    const command: Record<string, unknown> = {
      ...requestedCommand,
      ...(requestedCommand.thinkingLevel === undefined
        ? { thinkingLevel: DEFAULT_SESSION_THINKING_LEVEL }
        : {}),
    };
    commandType = typeof command.type === "string" ? command.type : undefined;

    const remoteProject =
      typeof command.projectId === "string" ? getRemoteProject(command.projectId) : undefined;
    if (remoteProject) {
      if (
        !rawCwd ||
        typeof rawCwd !== "string" ||
        (rawCwd !== remoteProject.primaryRoot &&
          !rawCwd.startsWith(`${remoteProject.primaryRoot}/`))
      ) {
        return NextResponse.json(
          { error: "Session directory is outside the selected remote Project" },
          { status: 400 },
        );
      }
      const response = await remoteFetch(remoteProject.connectionId, "/api/agent/new", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd: rawCwd, ...command, projectId: remoteProject.remoteProjectId }),
      });
      const data = transformRemoteSessionReferences(
        await response.json(),
        remoteProject.connectionId,
      );
      return NextResponse.json(data, {
        status: response.status,
        headers: { "Cache-Control": "no-store" },
      });
    }

    // Use a one-time key so startRpcSession's lock doesn't conflict with real session ids
    const { provider, modelId, toolNames, thinkingLevel, projectId, ...promptCommand } =
      command as {
        provider?: string;
        modelId?: string;
        toolNames?: string[];
        thinkingLevel?: unknown;
        projectId?: unknown;
        [key: string]: unknown;
      };
    if ((provider && !modelId) || (!provider && modelId)) {
      throw new Error("provider and modelId must be provided together");
    }
    const explicitThinkingLevel = parseThinkingLevel(thinkingLevel);
    let explicitProjectId: string | null | undefined;
    if (projectId !== undefined) {
      if (projectId !== null && !isProjectId(projectId)) {
        return NextResponse.json({ error: "Invalid project id" }, { status: 400 });
      }
      explicitProjectId = projectId;
    }

    let cwd: string;
    if (allocateWorkspace === true && (rawCwd === undefined || rawCwd === null)) {
      if (explicitProjectId) {
        return NextResponse.json(
          {
            error: "Cannot allocate an independent workspace for a Project session",
            ...(commandType === "prompt" ? { code: "prompt_rejected", accepted: false } : {}),
          },
          { status: 400 },
        );
      }
      cwd = createChatWorkspace();
      allowFileRoot(cwd);
    } else {
      if (!rawCwd || typeof rawCwd !== "string") {
        return NextResponse.json(
          {
            error: "cwd is required",
            ...(commandType === "prompt" ? { code: "prompt_rejected", accepted: false } : {}),
          },
          { status: 400 },
        );
      }
      if (!existsSync(rawCwd)) {
        return NextResponse.json(
          {
            error: `Directory does not exist: ${rawCwd}`,
            ...(commandType === "prompt" ? { code: "prompt_rejected", accepted: false } : {}),
          },
          { status: 400 },
        );
      }
      cwd = rawCwd;
    }

    if (explicitProjectId) {
      const project = getProject(explicitProjectId);
      if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
      if (!(await isPathInProject(cwd, project))) {
        return NextResponse.json(
          { error: "Session directory is outside the selected project" },
          { status: 400 },
        );
      }
    }

    // Must be unique per request: startRpcSession coalesces concurrent callers
    // that share a key onto one session. Date.now() (ms resolution) collides for
    // requests in the same millisecond, merging two new sessions into one.
    const tempKey = `__new__${randomUUID()}`;
    const { session, realSessionId } = await startRpcSession(tempKey, "", cwd, {
      ...(Array.isArray(toolNames) ? { toolNames } : {}),
      ...(explicitProjectId !== undefined ? { projectId: explicitProjectId } : {}),
      ...(provider && modelId ? { initialModel: { provider, modelId } } : {}),
      ...(explicitThinkingLevel ? { thinkingLevel: explicitThinkingLevel } : {}),
    });

    // Keep the files-route allowed-roots cache (see app/api/files/[...path]/route.ts)
    // in sync so the new cwd is immediately readable via /api/files. Without this,
    // a file request under a brand-new cwd would 403 for up to the cache TTL.
    allowFileRoot(cwd);
    invalidateSessionListCache();

    const state = (await session.send({ type: "get_state" })) as {
      model?: { id: string; provider: string };
      thinkingLevel?: string;
    };

    if (promptCommand.type === "ensure_session") {
      return NextResponse.json({
        success: true,
        sessionId: realSessionId,
        cwd,
        data: null,
        model: state.model ? { provider: state.model.provider, modelId: state.model.id } : null,
        thinkingLevel: state.thinkingLevel,
      });
    }

    const result = await session.send(promptCommand);
    promptAccepted = promptCommand.type === "prompt";

    return NextResponse.json({
      success: true,
      sessionId: realSessionId,
      cwd,
      data: result,
      model: state.model ? { provider: state.model.provider, modelId: state.model.id } : null,
      thinkingLevel: state.thinkingLevel,
    });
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
