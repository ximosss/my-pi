import { NextResponse } from "next/server";
import {
  abortUserSubagent,
  getSubagentRun,
  resumeUserSubagent,
  steerUserSubagent,
} from "@/lib/workflows/subagent-service";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const run = await getSubagentRun(id);
    if (!run) return NextResponse.json({ error: "Subagent not found" }, { status: 404 });
    return NextResponse.json({ run });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const body = (await req.json()) as {
      action?: unknown;
      message?: unknown;
      parentSessionId?: unknown;
      description?: unknown;
      runInBackground?: unknown;
    };
    if (body.action === "steer") {
      if (typeof body.parentSessionId !== "string" || !body.parentSessionId.trim()) {
        return NextResponse.json({ error: "parentSessionId required" }, { status: 400 });
      }
      if (typeof body.message !== "string" || !body.message.trim()) {
        return NextResponse.json({ error: "message required" }, { status: 400 });
      }
      await steerUserSubagent(body.parentSessionId.trim(), id, body.message);
    } else if (body.action === "abort") {
      if (typeof body.parentSessionId !== "string" || !body.parentSessionId.trim()) {
        return NextResponse.json({ error: "parentSessionId required" }, { status: 400 });
      }
      await abortUserSubagent(body.parentSessionId.trim(), id);
    } else if (body.action === "resume") {
      if (typeof body.parentSessionId !== "string" || !body.parentSessionId.trim()) {
        return NextResponse.json({ error: "parentSessionId required" }, { status: 400 });
      }
      if (typeof body.message !== "string" || !body.message.trim()) {
        return NextResponse.json({ error: "message required" }, { status: 400 });
      }
      if (typeof body.runInBackground !== "boolean") {
        return NextResponse.json({ error: "runInBackground required" }, { status: 400 });
      }
      const run = await resumeUserSubagent(body.parentSessionId.trim(), id, {
        task: body.message,
        ...(typeof body.description === "string" ? { description: body.description } : {}),
        runInBackground: body.runInBackground,
      });
      return NextResponse.json({ ok: true, run }, { status: 202 });
    } else {
      return NextResponse.json(
        { error: "action must be steer, abort, or resume" },
        { status: 400 },
      );
    }
    return NextResponse.json({ ok: true, run: await getSubagentRun(id) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /not running|already running|already queued/i.test(message)
      ? 409
      : /not found/i.test(message)
        ? 404
        : /required|does not belong|unavailable|cannot control/i.test(message)
          ? 400
          : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
