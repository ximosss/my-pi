"use client";

import type { ChatFileAttachment } from "@/lib/chat-attachments";
import { formatAttachmentBytes } from "@/lib/chat-attachments";
import { encodeFilePathForApi } from "@/lib/file-paths";
import { getFileIcon } from "./FileIcons";
import { useI18n } from "@/hooks/useI18n";
import { FileActions } from "./FileActions";
import { shouldOpenLocalFileInApp } from "@/lib/file-links";

export function ChatAttachmentCards({ files, onRemove, onOpenFile, sessionId }: {
  files: ChatFileAttachment[];
  onRemove?: (id: string) => void;
  onOpenFile?: (path: string) => void;
  sessionId?: string | null;
}) {
  const { t } = useI18n();
  if (!files.length) return null;
  return <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
    {files.map((file) => {
      const base = `/api/files/${encodeFilePathForApi(file.path)}`;
      const query = sessionId ? `&sessionId=${encodeURIComponent(sessionId)}` : "";
      return <div key={file.id} style={{ display: "flex", alignItems: "center", gap: 8, maxWidth: 300, minWidth: 140, padding: "7px 9px", border: "1px solid var(--border)", borderRadius: 8, background: "var(--bg-panel)", fontSize: 12 }}>
        {getFileIcon(file.name)}
        <a href={`${base}?type=download${query}`} title={file.name}
          onClick={onOpenFile ? (event) => { if (shouldOpenLocalFileInApp(event)) { event.preventDefault(); onOpenFile(file.path); } } : undefined}
          style={{ color: "var(--text)", minWidth: 0, flex: 1, textDecoration: "none" }}>
          <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{file.name}</span>
          <span style={{ color: "var(--text-dim)", fontSize: 10 }}>{formatAttachmentBytes(file.size)}</span>
        </a>
        {onRemove ? <button type="button" aria-label={t("chat.removeAttachment", { name: file.name })} onClick={() => onRemove(file.id)} style={{ border: 0, background: "transparent", color: "var(--text-muted)", cursor: "pointer", padding: 3 }}>×</button>
          : <FileActions filePath={file.path} sessionId={sessionId} />}
      </div>;
    })}
  </div>;
}
