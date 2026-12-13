import { NextResponse } from "next/server";
import { startUserSubagent } from "@/lib/workflows/subagent-service";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      parentSessionId?: unknown;
      profile?: unknown;
      task?: unknown;
      description?: unknown;
      runInBackground?: unknown;
      inheritContext?: unknown;
    };
    if (typeof body.parentSessionId !== "string" || !body.parentSessionId.trim()) {
      return NextResponse.json({ error: "parentSessionId required" }, { status: 400 });
    }
    if (typeof body.profile !== "string" || !body.profile.trim()) {
      return NextResponse.json({ error: "profile required" }, { status: 400 });
    }
    if (typeof body.task !== "string" || !body.task.trim()) {
      return NextResponse.json({ error: "task required" }, { status: 400 });
    }
    if (body.description !== undefined && typeof body.description !== "string") {
      return NextResponse.json({ error: "description must be a string" }, { status: 400 });
    }
    if (typeof body.runInBackground !== "boolean" || typeof body.inheritContext !== "boolean") {
      return NextResponse.json(
        { error: "runInBackground and inheritContext must be booleans" },
        { status: 400 },
      );
    }

    const run = await startUserSubagent(body.parentSessionId.trim(), {
      profile: body.profile.trim(),
      task: body.task,
      ...(body.description !== undefined ? { description: body.description } : {}),
      runInBackground: body.runInBackground,
      inheritContext: body.inheritContext,
    });
    return NextResponse.json({ run }, { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /disabled|unavailable|cannot launch/i.test(message)
      ? 403
      : /not found/i.test(message)
        ? 404
        : /required|unknown|invalid/i.test(message)
          ? 400
          : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
