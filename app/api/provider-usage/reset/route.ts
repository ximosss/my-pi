import { NextResponse } from "next/server";
import { consumeCodexRateLimitResetCredit, queryProviderUsage } from "@/lib/provider-usage";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isApiRequestAllowed(request)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(request)) return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });

  let body: { providerId?: unknown; idempotencyKey?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (body.providerId !== "openai-codex") {
    return NextResponse.json({ error: "Unsupported provider" }, { status: 400 });
  }
  if (typeof body.idempotencyKey !== "string" || body.idempotencyKey.length < 1 || body.idempotencyKey.length > 128) {
    return NextResponse.json({ error: "Invalid idempotency key" }, { status: 400 });
  }

  try {
    const reset = await consumeCodexRateLimitResetCredit(body.idempotencyKey);
    const usage = await queryProviderUsage("openai-codex");
    return NextResponse.json({ ...reset, usage });
  } catch {
    return NextResponse.json({ error: "The usage limit reset failed." }, { status: 502 });
  }
}
