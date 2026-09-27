import { appendFile, readFile } from "fs/promises";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LOG_PATH = "/tmp/pi-web-client-diagnostics.jsonl";
const MAX_STRING_LENGTH = 1600;

function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 3) return "[truncated]";
  if (typeof value === "string") return value.slice(0, MAX_STRING_LENGTH);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitize(item, depth + 1));
  if (typeof value === "object" && value) {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .slice(0, 40)
      .map(([key, item]) => [key.slice(0, 120), sanitize(item, depth + 1)]));
  }
  return undefined;
}

export async function POST(request: Request) {
  try {
    const body = sanitize(await request.json());
    const entry = JSON.stringify({ serverTimestamp: new Date().toISOString(), body });
    await appendFile(LOG_PATH, `${entry}\n`, { encoding: "utf8", mode: 0o600 });
    return new NextResponse(null, { status: 204 });
  } catch {
    return NextResponse.json({ error: "Invalid diagnostic event" }, { status: 400 });
  }
}

export async function GET() {
  try {
    const text = await readFile(LOG_PATH, "utf8");
    const lines = text.trim().split("\n").filter(Boolean).slice(-500);
    return NextResponse.json({ events: lines.map((line) => JSON.parse(line)) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ events: [] }, { headers: { "Cache-Control": "no-store" } });
  }
}
