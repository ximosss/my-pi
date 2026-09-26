import { NextResponse } from "next/server";
import { getSchedulerService } from "@/lib/scheduler/service";
import { isApiRequestAllowed } from "@/lib/request-security";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  try {
    const { id } = await params;
    const started = await getSchedulerService().runNow(id);
    if (!started) return NextResponse.json({ error: "Scheduled task not found or run already exists" }, { status: 404 });
    return NextResponse.json({ success: true }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
