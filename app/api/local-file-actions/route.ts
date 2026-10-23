import { NextResponse } from "next/server";
import path from "node:path";
import { localFileCapability, isLocalFileMutationAllowed, buildLocalFileCommand, performLocalFileAction } from "@/lib/local-file-actions";
import { authorizeLocalFileAction } from "@/lib/local-file-access";
import { isValidSessionId } from "@/lib/session-file-references-core";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return NextResponse.json(localFileCapability(request), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!isLocalFileMutationAllowed(request)) return NextResponse.json({ error: "Untrusted file action request" }, { status: 403 });
  if (!localFileCapability(request).available) return NextResponse.json({ error: "Local file actions are unavailable", code: "unavailable" }, { status: 403 });
  // A small bounded body: no arbitrary URLs, commands, application names, or options.
  const reader = request.body?.getReader();
  if (!reader) return NextResponse.json({ error: "Missing request body" }, { status: 400 });
  let body: Record<string, unknown>;
  try {
    const chunks: Uint8Array[] = []; let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16 * 1024) { await reader.cancel(); return NextResponse.json({ error: "Request too large" }, { status: 413 }); }
      chunks.push(value);
    }
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  } finally { reader.releaseLock(); }
  if (!body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).some((key) => !["filePath", "sessionId", "action"].includes(key))
    || typeof body.filePath !== "string" || !path.isAbsolute(body.filePath) || /[\u0000-\u001f]/.test(body.filePath)
    || !isValidSessionId(typeof body.sessionId === "string" ? body.sessionId : null)
    || body.action !== "reveal") {
    return NextResponse.json({ error: "Invalid file action" }, { status: 400 });
  }
  // Reject network/device paths before filesystem IO; only reveal is supported.
  try { buildLocalFileCommand(body.filePath, body.action); }
  catch { return NextResponse.json({ error: "File action is not supported for this path or type" }, { status: 400 }); }
  let authorizedPath: string;
  try {
    authorizedPath = await authorizeLocalFileAction(body.filePath, body.sessionId as string);
  } catch {
    return NextResponse.json({ error: "File is unavailable or access was denied", code: "access_denied" }, { status: 403 });
  }
  try {
    await performLocalFileAction(authorizedPath, body.action);
    return NextResponse.json({ success: true });
  } catch {
    // Don't leak subprocess stderr/environment to the browser.
    return NextResponse.json({ error: "Could not reveal the local file", code: "launch_failed" }, { status: 502 });
  }
}
