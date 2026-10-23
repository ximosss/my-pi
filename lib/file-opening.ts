import { encodeFilePathForApi } from "./file-paths";

export type LocalFileAction = "reveal";

export function fileDownloadUrl(filePath: string, sessionId?: string | null): string {
  const query = new URLSearchParams({ type: "download" });
  if (sessionId) query.set("sessionId", sessionId);
  return `/api/files/${encodeFilePathForApi(filePath)}?${query}`;
}
