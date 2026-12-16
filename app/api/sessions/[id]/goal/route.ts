import { existsSync } from "fs";
import { NextResponse } from "next/server";
import { SessionManager } from "@/lib/pi-sdk/sessions";
import { getRpcSession } from "@/lib/rpc-manager";
import { invalidateSessionListCache, resolveSessionPath } from "@/lib/session-reader";
import {
  appendSessionGoal,
  clearSessionGoal,
  createSessionGoal,
  readSessionGoal,
  type SessionGoal,
  type SessionGoalAction,
} from "@/lib/session-goal";
import { readSideRelation } from "@/lib/session-side";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import type { SessionEntry } from "@/lib/types";

export const dynamic = "force-dynamic";

const MAX_GOAL_CHARS = 20_000;
type RouteContext = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: RouteContext) {
  if (!isApiRequestAllowed(req))
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req))
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  const { id } = await params;

  try {
    const body = (await req.json()) as {
      action?: unknown;
      objective?: unknown;
      expectedUpdatedAt?: unknown;
    };
    const action = body.action as SessionGoalAction | undefined;
    if (!action || !["set", "pause", "resume", "complete", "clear"].includes(action)) {
      return NextResponse.json({ error: "Invalid goal action" }, { status: 400 });
    }
    if (
      body.expectedUpdatedAt !== undefined &&
      body.expectedUpdatedAt !== null &&
      typeof body.expectedUpdatedAt !== "string"
    ) {
      return NextResponse.json(
        { error: "expectedUpdatedAt must be a string or null" },
        { status: 400 },
      );
    }

    const rpc = getRpcSession(id);
    const liveRpc = rpc?.isAlive() ? rpc : undefined;
    if (liveRpc?.isRunning()) {
      return NextResponse.json(
        { error: "Wait for the current response to finish before changing the goal" },
        { status: 409 },
      );
    }
    const sessionPath = liveRpc?.sessionFile || (await resolveSessionPath(id));
    if (!sessionPath || !existsSync(sessionPath)) {
      return NextResponse.json(
        { error: "Session must be saved before setting a goal" },
        { status: 409 },
      );
    }
    const manager = liveRpc?.inner.sessionManager ?? SessionManager.open(sessionPath);
    const entries = manager.getEntries() as unknown as SessionEntry[];
    if (readSideRelation(entries)) {
      return NextResponse.json(
        { error: "Goals are unavailable in a side conversation" },
        { status: 409 },
      );
    }
    const current = readSessionGoal(entries);
    if (
      body.expectedUpdatedAt !== undefined &&
      body.expectedUpdatedAt !== (current?.updatedAt ?? null)
    ) {
      return NextResponse.json(
        { error: "The goal changed in another request", goal: current },
        { status: 409 },
      );
    }

    const now = new Date().toISOString();
    if (action === "clear") {
      clearSessionGoal(manager, current?.goalId, now);
      invalidateSessionListCache();
      return NextResponse.json({ ok: true, goal: null });
    }

    if (action === "set") {
      if (typeof body.objective !== "string" || !body.objective.trim()) {
        return NextResponse.json({ error: "Goal objective is required" }, { status: 400 });
      }
      const objective = body.objective.trim();
      if (objective.length > MAX_GOAL_CHARS) {
        return NextResponse.json({ error: "Goal objective is too long" }, { status: 413 });
      }
      const goal =
        current && current.status !== "completed"
          ? { ...current, objective, updatedAt: now, completedAt: undefined }
          : createSessionGoal(objective, now);
      appendSessionGoal(manager, "set", goal);
      invalidateSessionListCache();
      return NextResponse.json({ ok: true, goal });
    }

    if (!current) return NextResponse.json({ error: "No goal is currently set" }, { status: 409 });
    if (action === "pause" && current.status !== "active") {
      return NextResponse.json({ error: "Only an active goal can be paused" }, { status: 409 });
    }
    if (action === "resume" && current.status !== "paused") {
      return NextResponse.json({ error: "Only a paused goal can be resumed" }, { status: 409 });
    }
    if (action === "complete" && current.status === "completed") {
      return NextResponse.json({ error: "The goal is already complete" }, { status: 409 });
    }

    const status = action === "pause" ? "paused" : action === "resume" ? "active" : "completed";
    const goal: SessionGoal = {
      ...current,
      status,
      updatedAt: now,
      ...(status === "completed" ? { completedAt: now } : { completedAt: undefined }),
    };
    appendSessionGoal(manager, action, goal);
    invalidateSessionListCache();
    return NextResponse.json({ ok: true, goal });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
