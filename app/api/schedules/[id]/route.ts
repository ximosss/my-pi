import { NextResponse } from "next/server";
import { deleteScheduledTask, updateScheduledTask } from "@/lib/scheduler/store";
import { rescheduleTasks } from "@/lib/scheduler/service";
import type { ScheduledTaskInput } from "@/lib/scheduler/types";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  try {
    const { id } = await params;
    const task = updateScheduledTask(id, await req.json() as ScheduledTaskInput);
    if (!task) return NextResponse.json({ error: "Scheduled task not found" }, { status: 404 });
    rescheduleTasks();
    return NextResponse.json({ task });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  const { id } = await params;
  if (!deleteScheduledTask(id)) return NextResponse.json({ error: "Scheduled task not found" }, { status: 404 });
  rescheduleTasks();
  return NextResponse.json({ success: true });
}
