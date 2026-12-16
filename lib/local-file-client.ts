import { isRemoteSessionId } from "./federation/session-id";
import type { LocalFileAction } from "./file-opening";
import type { LocalFileCapability } from "./local-file-actions";

export type FileActionErrorCode = "unavailable" | "access_denied" | "launch_failed";
export class FileActionError extends Error {
  constructor(public readonly code: FileActionErrorCode) {
    super(code);
  }
}

export function isLocalDesktop(location: Pick<Location, "hostname">, userAgent: string): boolean {
  return (
    ["localhost", "127.0.0.1", "[::1]", "::1"].includes(location.hostname.toLowerCase()) &&
    !/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)
  );
}

let capabilityPromise: Promise<LocalFileCapability> | undefined;
export function getLocalFileCapability(): Promise<LocalFileCapability> {
  if (
    typeof window === "undefined" ||
    !isLocalDesktop(window.location, navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  ) {
    return Promise.resolve({ available: false, platform: "", reason: "remote" });
  }
  capabilityPromise ??= fetch("/api/local-file-actions", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) throw new FileActionError("unavailable");
      return (await response.json()) as LocalFileCapability;
    })
    .catch((error) => {
      capabilityPromise = undefined;
      throw error;
    });
  return capabilityPromise;
}

export async function requestLocalFileAction(
  filePath: string,
  sessionId: string | null | undefined,
  action: LocalFileAction,
): Promise<void> {
  if (!sessionId || isRemoteSessionId(sessionId)) throw new FileActionError("unavailable");
  if (!(await getLocalFileCapability()).available) throw new FileActionError("unavailable");
  const response = await fetch("/api/local-file-actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filePath, sessionId, action }),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { code?: FileActionErrorCode };
    throw new FileActionError(
      data.code === "access_denied" || data.code === "launch_failed" ? data.code : "unavailable",
    );
  }
}
