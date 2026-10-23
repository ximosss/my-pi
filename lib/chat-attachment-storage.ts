import { mkdir, lstat, realpath, writeFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { samePath } from "./paths";
import { validateUploadFileNames } from "./file-upload";
import { assertCanWritePath, SandboxPathError } from "./sandbox/path-policy";
import { isResolvedPathWithinRoots } from "./path-security";
import type { SandboxPolicy } from "./sandbox/types";
import {
  MAX_CHAT_ATTACHMENTS, MAX_CHAT_ATTACHMENT_BYTES, MAX_CHAT_ATTACHMENT_TOTAL_BYTES,
  type ChatFileAttachment,
} from "./chat-attachments";

export class ChatAttachmentValidationError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function validateChatUpload(files: File[]): void {
  if (!files.length || files.length > MAX_CHAT_ATTACHMENTS) throw new ChatAttachmentValidationError(`Choose 1–${MAX_CHAT_ATTACHMENTS} files`);
  const names = validateUploadFileNames(files.map((file) => file.name));
  if (names) throw new ChatAttachmentValidationError(names);
  if (files.some((file) => file.name.length > 255 || /[\x00-\x1f\x7f]/.test(file.name))) throw new ChatAttachmentValidationError("Invalid file name");
  if (files.some((file) => file.size > MAX_CHAT_ATTACHMENT_BYTES)) throw new ChatAttachmentValidationError("Each file must be 25 MB or smaller", 413);
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_CHAT_ATTACHMENT_TOTAL_BYTES) throw new ChatAttachmentValidationError("Files must total 100 MB or less", 413);
}

async function ensurePrivateDirectory(directory: string, policy: SandboxPolicy): Promise<void> {
  assertCanWritePath(policy, directory);
  await mkdir(directory, { mode: 0o700 }).catch((error) => { if (error.code !== "EEXIST") throw error; });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(await realpath(directory), directory)) {
    throw new ChatAttachmentValidationError("Attachment directories must not be symbolic links");
  }
  assertCanWritePath(policy, directory);
}

/** Originals are immutable-by-convention, isolated by a fresh unpredictable batch id. */
export async function storeChatAttachments(cwd: string, files: File[], policy: SandboxPolicy, signal?: AbortSignal): Promise<ChatFileAttachment[]> {
  validateChatUpload(files);
  const workspace = await realpath(cwd);
  if (!(await lstat(workspace)).isDirectory()) throw new ChatAttachmentValidationError("Upload workspace is not a directory");
  // Temporary/tooling read roots are not alternate Chat workspaces, even when
  // the underlying tool policy permits using them for scratch files.
  if (!isResolvedPathWithinRoots(workspace, new Set([policy.worktreeRoot ?? policy.projectRoot]))) throw new SandboxPathError("write", workspace);
  assertCanWritePath(policy, workspace);
  const privateRoot = join(workspace, ".my-pi");
  await ensurePrivateDirectory(privateRoot, policy);
  const uploads = join(privateRoot, "attachments");
  await ensurePrivateDirectory(uploads, policy);
  const batchId = randomUUID();
  const batch = join(uploads, batchId);
  assertCanWritePath(policy, batch);
  await mkdir(batch, { mode: 0o700 });
  const attachments: ChatFileAttachment[] = [];
  try {
    for (const [index, file] of files.entries()) {
      signal?.throwIfAborted();
      const destination = join(batch, file.name);
      assertCanWritePath(policy, destination);
      if (!samePath(await realpath(batch), batch)) throw new ChatAttachmentValidationError("Attachment directory changed during upload");
      await writeFile(destination, Buffer.from(await file.arrayBuffer()), { flag: "wx", mode: 0o600, signal });
      attachments.push({ id: `${batchId}:${index}`, name: file.name, size: file.size, mimeType: file.type && file.type.length <= 200 ? file.type : "application/octet-stream", path: destination });
    }
    return attachments;
  } catch (error) {
    // Only this request's fresh directory is eligible for rollback.
    await rm(batch, { recursive: true, force: true });
    throw error;
  }
}
