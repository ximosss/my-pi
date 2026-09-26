import { NextResponse } from "next/server";
import { createScheduledTask, listScheduleRuns, listScheduledTasks } from "@/lib/scheduler/store";
import { rescheduleTasks } from "@/lib/scheduler/service";
import type { ScheduledTaskInput } from "@/lib/scheduler/types";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ tasks: listScheduledTasks(), runs: listScheduleRuns() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  try {
    const task = createScheduledTask(await req.json() as ScheduledTaskInput);
    rescheduleTasks();
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
