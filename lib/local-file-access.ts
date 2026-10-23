import fs from "node:fs/promises";
import { samePath } from "./paths";
import { isFilePathAllowed, isExistingFilePathAllowed, getAllowedFileRoots } from "./file-access";
import { isFilePathReferencedBySession } from "./session-file-references";
import { resolveRequestSandboxPolicy } from "./sandbox/request-policy";
import { assertCanReadPath } from "./sandbox/path-policy";

/** Same read authority as /api/files, followed by realpath/type checks for native launch. */
export async function authorizeLocalFileAction(filePath: string, sessionId: string): Promise<string> {
  const roots = await getAllowedFileRoots();
  const byRoot = isFilePathAllowed(filePath, roots);
  const byReference = !byRoot && await isFilePathReferencedBySession(filePath, sessionId);
  if (!byRoot && !byReference) throw new Error("Access denied");
  const policy = await resolveRequestSandboxPolicy({ sessionId, scopePath: filePath, requireWorkspaceMatch: !byReference });
  assertCanReadPath(policy, filePath);
  const realPath = await fs.realpath(filePath);
  if (byRoot && !isExistingFilePathAllowed(filePath, roots)) throw new Error("Access denied");
  // References outside roots are grants for the named file, not symlink targets.
  if (byReference && !samePath(realPath, filePath) && !await isFilePathReferencedBySession(realPath, sessionId)) throw new Error("Access denied");
  assertCanReadPath(policy, realPath);
  if (!(await fs.stat(realPath)).isFile()) throw new Error("Not a regular file");
  return realPath;
}
