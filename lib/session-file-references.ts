import { getKernel } from "./kernel";
export { isFilePathReferencedByEntries } from "./session-file-references-core";
import {
  isBashOutputPathReferencedByEntries,
  isFilePathReferencedByEntries,
  isValidSessionId,
} from "./session-file-references-core";
import type { SessionEntry } from "./types";

export async function isFilePathReferencedBySession(
  filePath: string,
  sessionId: string | null,
): Promise<boolean> {
  if (!isValidSessionId(sessionId)) return false;
  try {
    const store = getKernel().sessionStore;
    const sessionPath = await store.resolveSessionPath(sessionId);
    if (!sessionPath) return false;
    return isFilePathReferencedByEntries(
      filePath,
      store.getSessionEntries(sessionPath) as SessionEntry[],
    );
  } catch {
    return false;
  }
}

export async function isBashOutputPathReferencedBySession(
  filePath: string,
  sessionId: string | null,
): Promise<boolean> {
  if (!isValidSessionId(sessionId)) return false;
  try {
    const store = getKernel().sessionStore;
    const sessionPath = await store.resolveSessionPath(sessionId);
    if (!sessionPath) return false;
    return isBashOutputPathReferencedByEntries(
      filePath,
      store.getSessionEntries(sessionPath) as SessionEntry[],
    );
  } catch {
    return false;
  }
}
