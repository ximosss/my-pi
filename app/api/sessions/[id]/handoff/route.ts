import { existsSync } from "fs";
import { NextResponse } from "next/server";
import { SessionManager } from "@/lib/pi-sdk/sessions";
import { getRpcSession, startRpcSession } from "@/lib/rpc-manager";
import {
  cacheSessionPath,
  getLatestModelChange,
  invalidateSessionListCache,
  resolveSessionPath,
} from "@/lib/session-reader";
import {
  appendHandoffContext,
  appendHandoffRelation,
  materializeHandoffSession,
} from "@/lib/session-handoff";
import {
  appendSessionProjectMembership,
  readSessionProjectMembership,
} from "@/lib/session-project";
import { appendSessionToolSelection, readSessionToolSelection } from "@/lib/session-tool-selection";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { appendSessionGoal, inheritSessionGoal, readSessionGoal } from "@/lib/session-goal";
import type { SessionEntry } from "@/lib/types";

export const dynamic = "force-dynamic";

const MAX_HANDOFF_SUMMARY_CHARS = 100_000;
const MAX_HANDOFF_COMMAND_CHARS = 10_000;
const HANDOFF_START_PROMPT =
  "Continue the work described in the handoff context. Verify the current state, then proceed with the next appropriate step.";
type RouteContext = { params: Promise<{ id: string }> };

function hasHandoffContent(entries: readonly SessionEntry[]): boolean {
  return entries.some((entry) => {
    if (entry.type === "compaction") return true;
    if (entry.type !== "message") return false;
    return entry.message?.role === "user" || entry.message?.role === "assistant";
  });
}

function latestThinkingLevel(entries: readonly SessionEntry[]): string | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.type === "thinking_level_change" && typeof entry.thinkingLevel === "string")
      return entry.thinkingLevel;
  }
  return null;
}

export async function POST(req: Request, { params }: RouteContext) {
  if (!isApiRequestAllowed(req))
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req))
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  const { id } = await params;

  try {
    const body = (await req.json()) as { summary?: unknown; command?: unknown };
    if (typeof body.summary !== "string" || !body.summary.trim()) {
      return NextResponse.json({ error: "Handoff summary is required" }, { status: 400 });
    }
    const summary = body.summary.trim();
    if (summary.length > MAX_HANDOFF_SUMMARY_CHARS) {
      return NextResponse.json({ error: "Handoff summary is too long" }, { status: 413 });
    }
    const command = body.command === undefined ? "/handoff" : body.command;
    if (
      typeof command !== "string" ||
      command.length > MAX_HANDOFF_COMMAND_CHARS ||
      !/^\/handoff(?:[ \t]+[^\r\n]*)?$/.test(command)
    ) {
      return NextResponse.json({ error: "Invalid handoff command" }, { status: 400 });
    }

    const rpc = getRpcSession(id);
    const liveRpc = rpc?.isAlive() ? rpc : undefined;
    if (liveRpc?.isRunning())
      return NextResponse.json(
        { error: "Wait for the current response to finish" },
        { status: 409 },
      );
    const sourcePath = liveRpc?.sessionFile || (await resolveSessionPath(id));
    if (!sourcePath || !existsSync(sourcePath)) {
      return NextResponse.json({ error: "Session must be saved before handoff" }, { status: 409 });
    }

    const source = liveRpc?.inner.sessionManager ?? SessionManager.open(sourcePath);
    const sourceEntries = source.getEntries() as unknown as SessionEntry[];
    if (!hasHandoffContent(sourceEntries)) {
      return NextResponse.json({ error: "Cannot hand off an empty session" }, { status: 409 });
    }
    const target = SessionManager.create(source.getCwd(), source.getSessionDir(), {
      parentSession: sourcePath,
    });
    const targetPath = target.getSessionFile();
    if (!targetPath) throw new Error("Failed to create handoff session");

    const createdAt = new Date().toISOString();
    appendHandoffRelation(target, "successor", id, createdAt);
    appendHandoffContext(target, id, summary);
    const sourceGoal = readSessionGoal(sourceEntries);
    if (sourceGoal && sourceGoal.status !== "completed") {
      appendSessionGoal(target, "set", inheritSessionGoal(sourceGoal, id, createdAt));
    }

    const membership =
      liveRpc?.projectId !== undefined
        ? { explicit: true, projectId: liveRpc.projectId }
        : readSessionProjectMembership(sourceEntries);
    if (membership.explicit) appendSessionProjectMembership(target, membership.projectId);

    const model = liveRpc?.inner.model
      ? { provider: liveRpc.inner.model.provider, modelId: liveRpc.inner.model.id }
      : getLatestModelChange(sourceEntries);
    if (model) target.appendModelChange(model.provider, model.modelId);
    const thinkingLevel =
      liveRpc?.inner.agent.state?.thinkingLevel ?? latestThinkingLevel(sourceEntries);
    if (thinkingLevel) target.appendThinkingLevelChange(thinkingLevel);
    const tools = readSessionToolSelection(sourceEntries);
    if (tools !== undefined) appendSessionToolSelection(target, tools);
    const sourceName = source.getSessionName();
    if (sourceName) target.appendSessionInfo(`${sourceName} — handoff`);

    const newSessionId = target.getSessionId();
    // SessionManager intentionally delays writing message-free sessions until an
    // assistant response exists. A handoff successor must be visible in the
    // sidebar before its background turn finishes, so materialize it explicitly.
    materializeHandoffSession(target, targetPath);
    source.appendMessage({ role: "user", content: command, timestamp: Date.now() });
    appendHandoffRelation(source, "source", newSessionId, createdAt);
    if (liveRpc) {
      const liveAgent = liveRpc.inner.agent as unknown as { state: { messages: unknown[] } };
      liveAgent.state.messages = source.buildSessionContext().messages;
    }
    cacheSessionPath(newSessionId, targetPath);
    invalidateSessionListCache();

    let started = false;
    let warning: string | undefined;
    try {
      const { session: successor } = await startRpcSession(newSessionId, targetPath, undefined);
      await successor.send({ type: "prompt", message: HANDOFF_START_PROMPT });
      started = true;
    } catch (startError) {
      warning = startError instanceof Error ? startError.message : String(startError);
    }
    return NextResponse.json({ ok: true, newSessionId, started, ...(warning ? { warning } : {}) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
