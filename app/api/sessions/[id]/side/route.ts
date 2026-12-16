import { existsSync, unlinkSync } from "fs";
import { NextResponse } from "next/server";
import { SessionManager } from "@/lib/pi-sdk/sessions";
import { getRpcSession, startRpcSession } from "@/lib/rpc-manager";
import {
  cacheSessionPath,
  invalidateSessionListCache,
  invalidateSessionPathCache,
  resolveSessionPath,
} from "@/lib/session-reader";
import { appendSideMetadata, readSideRelation } from "@/lib/session-side";
import { clearSessionGoal, readSessionGoal } from "@/lib/session-goal";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import type { SessionEntry } from "@/lib/types";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
const MAX_SIDE_PROMPT_CHARS = 100_000;

export async function POST(req: Request, { params }: RouteContext) {
  if (!isApiRequestAllowed(req))
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req))
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  const { id } = await params;
  let createdSide: { id: string; path: string } | null = null;

  try {
    const body = (await req.json()) as { prompt?: unknown; leafId?: unknown };
    if (body.prompt !== undefined && typeof body.prompt !== "string") {
      return NextResponse.json(
        { error: "Side conversation prompt must be a string" },
        { status: 400 },
      );
    }
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (prompt.length > MAX_SIDE_PROMPT_CHARS) {
      return NextResponse.json({ error: "Side conversation prompt is too long" }, { status: 413 });
    }

    const liveRpc = getRpcSession(id);
    if (liveRpc?.isRunning()) {
      return NextResponse.json(
        { error: "Wait for the current response to finish before starting a side conversation" },
        { status: 409 },
      );
    }
    const sourcePath = liveRpc?.sessionFile || (await resolveSessionPath(id));
    if (!sourcePath || !existsSync(sourcePath)) {
      return NextResponse.json(
        { error: "The main session must be saved before starting a side conversation" },
        { status: 409 },
      );
    }

    const source = liveRpc?.inner.sessionManager ?? SessionManager.open(sourcePath);
    const sourceEntries = source.getEntries() as unknown as SessionEntry[];
    if (readSideRelation(sourceEntries)) {
      return NextResponse.json(
        { error: "A side conversation cannot start another side conversation" },
        { status: 409 },
      );
    }
    const leafId =
      typeof body.leafId === "string" && body.leafId ? body.leafId : source.getLeafId();
    if (!leafId || !source.getEntry(leafId)) {
      return NextResponse.json(
        { error: "Send a message in the main session before starting a side conversation" },
        { status: 409 },
      );
    }
    const hasAssistant = source
      .getBranch(leafId)
      .some((entry) => entry.type === "message" && entry.message.role === "assistant");
    if (!hasAssistant) {
      return NextResponse.json(
        { error: "Wait for the first response before starting a side conversation" },
        { status: 409 },
      );
    }

    const forkSource = SessionManager.open(sourcePath, source.getSessionDir());
    const sidePath = forkSource.createBranchedSession(leafId);
    if (!sidePath || !existsSync(sidePath))
      throw new Error("Failed to create the side conversation");
    const side = SessionManager.open(sidePath, source.getSessionDir());
    const newSessionId = side.getSessionId();
    createdSide = { id: newSessionId, path: sidePath };
    appendSideMetadata(side, id, new Date().toISOString());
    const inheritedGoal = readSessionGoal(side.getEntries() as unknown as SessionEntry[]);
    if (inheritedGoal) clearSessionGoal(side, inheritedGoal.goalId);
    side.appendSessionInfo(prompt ? `Side: ${prompt.slice(0, 60)}` : "Side conversation");
    cacheSessionPath(newSessionId, sidePath);
    invalidateSessionListCache();

    const { session } = await startRpcSession(newSessionId, sidePath, undefined);
    if (prompt) await session.send({ type: "prompt", message: prompt });

    return NextResponse.json({ ok: true, newSessionId, started: Boolean(prompt) });
  } catch (error) {
    if (createdSide) {
      const failedRpc = getRpcSession(createdSide.id);
      if (failedRpc?.isAlive()) {
        if (failedRpc.isRunning()) await failedRpc.send({ type: "abort" }).catch(() => {});
        await failedRpc.shutdown().catch(() => {});
      }
      if (existsSync(createdSide.path)) {
        try {
          unlinkSync(createdSide.path);
        } catch {
          /* best-effort rollback */
        }
      }
      invalidateSessionPathCache(createdSide.id);
      invalidateSessionListCache();
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}

export async function DELETE(req: Request, { params }: RouteContext) {
  if (!isApiRequestAllowed(req))
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  const { id } = await params;

  try {
    const sidePath = await resolveSessionPath(id);
    if (!sidePath || !existsSync(sidePath)) return NextResponse.json({ ok: true });
    const manager = SessionManager.open(sidePath);
    if (!readSideRelation(manager.getEntries() as unknown as SessionEntry[])) {
      return NextResponse.json(
        { error: "Only side conversations can be closed through this endpoint" },
        { status: 409 },
      );
    }
    const rpc = getRpcSession(id);
    if (rpc?.isAlive()) {
      if (rpc.isRunning()) await rpc.send({ type: "abort" }).catch(() => {});
      await rpc.shutdown();
    }
    if (existsSync(sidePath)) unlinkSync(sidePath);
    invalidateSessionPathCache(id);
    invalidateSessionListCache();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
