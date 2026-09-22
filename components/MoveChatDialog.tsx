"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/hooks/useI18n";

interface ProjectOption {
  id: string;
  name: string;
  primaryRoot: string;
}

interface Props {
  chatTitle: string;
  currentProjectId?: string | null;
  projects: ProjectOption[];
  busy?: boolean;
  error?: string | null;
  forkProjectId?: string | null;
  onCancel: () => void;
  onSelect: (projectId: string | null) => void;
  onFork: (projectId: string) => void;
}

export function MoveChatDialog({ chatTitle, currentProjectId, projects, busy = false, error, forkProjectId, onCancel, onSelect, onFork }: Props) {
  const { t } = useI18n();
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [targetProjectId, setTargetProjectId] = useState<string | null>(currentProjectId ?? null);

  useEffect(() => setPortalTarget(document.body), []);
  if (!portalTarget) return null;

  const optionStyle = (selected: boolean): CSSProperties => ({
    width: "100%",
    display: "flex",
    flexDirection: "column",
    gap: 3,
    padding: "9px 10px",
    border: selected ? "1px solid var(--accent)" : "1px solid transparent",
    borderRadius: 6,
    background: selected ? "var(--bg-selected)" : "none",
    color: "var(--text)",
    cursor: selected || busy ? "default" : "pointer",
    textAlign: "left",
    opacity: busy ? 0.65 : 1,
  });

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("projects.moveChat")}
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}
      onKeyDown={(event) => { if (event.key === "Escape" && !busy) onCancel(); }}
      style={{ position: "fixed", inset: 0, zIndex: 1100, display: "flex", alignItems: "center", justifyContent: "center", padding: 12, background: "rgba(0,0,0,0.35)" }}
    >
      <div style={{ width: 440, maxWidth: "100%", maxHeight: "min(560px, calc(100dvh - 24px))", display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 10, boxShadow: "0 8px 32px rgba(0,0,0,0.2)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ minWidth: 0 }}>
            <strong style={{ display: "block", color: "var(--text)", fontSize: 14 }}>{t("projects.moveChat")}</strong>
            <span title={chatTitle} style={{ display: "block", marginTop: 3, color: "var(--text-dim)", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{chatTitle}</span>
          </div>
          <button type="button" onClick={onCancel} disabled={busy} aria-label={t("i18n.close")} style={{ border: 0, background: "none", color: "var(--text-muted)", cursor: busy ? "default" : "pointer", fontSize: 20, lineHeight: 1 }}>×</button>
        </div>
        <div style={{ overflowY: "auto", padding: 8 }}>
          <button type="button" disabled={busy || targetProjectId === null} onClick={() => { setTargetProjectId(null); onSelect(null); }} style={optionStyle(targetProjectId === null)}>
            <span style={{ fontSize: 13 }}>{t("projects.recents")}</span>
            <span style={{ color: "var(--text-dim)", fontSize: 11 }}>{t("projects.noProject")}</span>
          </button>
          {projects.map((project) => {
            const selected = targetProjectId === project.id;
            return (
              <button key={project.id} type="button" disabled={busy || selected} onClick={() => { setTargetProjectId(project.id); onSelect(project.id); }} style={optionStyle(selected)}>
                <span style={{ fontSize: 13 }}>{project.name}</span>
                <span style={{ color: "var(--text-dim)", fontFamily: "var(--font-mono)", fontSize: 10, overflowWrap: "anywhere" }}>{project.primaryRoot}</span>
              </button>
            );
          })}
          {projects.length === 0 && <div style={{ padding: 10, color: "var(--text-dim)", fontSize: 12 }}>{t("projects.addFirst")}</div>}
          {error && <div role="alert" style={{ padding: "8px 10px", color: "#f87171", fontSize: 12 }}>{error}</div>}
          {forkProjectId && (
            <div style={{ padding: "4px 10px 8px" }}>
              <div style={{ marginBottom: 8, color: "var(--text-dim)", fontSize: 11, lineHeight: 1.45 }}>{t("projects.forkExplanation")}</div>
              <button type="button" disabled={busy} onClick={() => onFork(forkProjectId)} style={{ padding: "7px 11px", border: 0, borderRadius: 6, background: "var(--accent)", color: "var(--accent-contrast)", cursor: busy ? "default" : "pointer", fontSize: 12, fontWeight: 600, opacity: busy ? 0.6 : 1 }}>{t("projects.forkIntoProject")}</button>
            </div>
          )}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", padding: "10px 16px", borderTop: "1px solid var(--border)" }}>
          <button type="button" onClick={onCancel} disabled={busy} style={{ minWidth: 72, padding: "7px 12px", border: "1px solid var(--border)", borderRadius: 6, background: "none", color: "var(--text-muted)", cursor: busy ? "default" : "pointer" }}>{t("i18n.cancel")}</button>
        </div>
      </div>
    </div>,
    portalTarget,
  );
}
