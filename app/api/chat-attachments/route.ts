import { NextRequest, NextResponse } from "next/server";
import { isAbsolute } from "node:path";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import { isApiRequestAllowed } from "@/lib/request-security";
import { parseFormDataWithinLimit, RequestBodyTooLargeError } from "@/lib/bounded-form-data";
import { MAX_CHAT_ATTACHMENT_REQUEST_BYTES } from "@/lib/chat-attachments";
import { ChatAttachmentValidationError, storeChatAttachments } from "@/lib/chat-attachment-storage";
import { resolveRequestSandboxPolicy } from "@/lib/sandbox/request-policy";
import { SandboxPathError, assertCanWritePath } from "@/lib/sandbox/path-policy";
import { invalidateFileIndexCache } from "@/lib/file-index-cache";

export async function POST(request: NextRequest) {
  if (!isApiRequestAllowed(request)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  try {
    const cwd = request.nextUrl.searchParams.get("cwd");
    const sessionId = request.nextUrl.searchParams.get("sessionId");
    if (!sessionId) return NextResponse.json({ error: "A Chat session is required for file upload" }, { status: 400 });
    if (!cwd || !isAbsolute(cwd)) return NextResponse.json({ error: "An absolute workspace directory is required" }, { status: 400 });
    if (!isExistingFilePathAllowed(cwd, await getAllowedFileRoots())) return NextResponse.json({ error: "Access denied" }, { status: 403 });
    const policy = await resolveRequestSandboxPolicy({ sessionId, scopePath: cwd });
    assertCanWritePath(policy, cwd);
    const data = await parseFormDataWithinLimit(request, MAX_CHAT_ATTACHMENT_REQUEST_BYTES);
    const files = data.getAll("files").filter((entry): entry is File => typeof entry !== "string");
    // Recheck after receiving the body: the user may have changed Chat policy
    // while a large multipart request was still uploading.
    const currentPolicy = await resolveRequestSandboxPolicy({ sessionId, scopePath: cwd });
    const attachments = await storeChatAttachments(cwd, files, currentPolicy, request.signal);
    invalidateFileIndexCache();
    return NextResponse.json({ attachments }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = error instanceof SandboxPathError ? 403
      : error instanceof RequestBodyTooLargeError ? 413
      : error instanceof ChatAttachmentValidationError ? error.status : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status });
  }
}
