"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/hooks/useI18n";

interface Props {
  mode: "create" | "rename" | "remove";
  initialName: string;
  folder?: string;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onSubmit: (value: { name: string; adoptExisting: boolean }) => void;
}

export function ProjectDialog({ mode, initialName, folder, busy = false, error, onCancel, onSubmit }: Props) {
  const { t } = useI18n();
  const [name, setName] = useState(initialName);
  const [adoptExisting, setAdoptExisting] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setPortalTarget(document.body);
    requestAnimationFrame(() => inputRef.current?.select());
  }, []);

  if (!portalTarget) return null;
  const destructive = mode === "remove";
  const title = mode === "create"
    ? t("projects.addProject")
    : mode === "rename"
      ? t("projects.renameProject")
      : t("projects.removeProject");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || (!destructive && !name.trim())) return;
    onSubmit({ name: name.trim(), adoptExisting });
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) onCancel();
      }}
      style={{ position: "fixed", inset: 0, zIndex: 1100, display: "flex", alignItems: "center", justifyContent: "center", padding: 12, background: "rgba(0,0,0,0.35)" }}
    >
      <form onSubmit={submit} style={{ width: 420, maxWidth: "100%", overflow: "hidden", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 10, boxShadow: "0 8px 32px rgba(0,0,0,0.2)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", borderBottom: "1px solid var(--border)" }}>
          <strong style={{ color: "var(--text)", fontSize: 14 }}>{title}</strong>
          <button type="button" onClick={onCancel} disabled={busy} aria-label={t("i18n.close")} style={{ border: 0, background: "none", color: "var(--text-muted)", cursor: busy ? "default" : "pointer", fontSize: 20, lineHeight: 1 }}>×</button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16 }}>
          {destructive ? (
            <div style={{ color: "var(--text-muted)", fontSize: 13, lineHeight: 1.5 }}>
              {t("projects.removeDescription", { name: initialName })}
            </div>
          ) : (
            <>
              <label style={{ display: "flex", flexDirection: "column", gap: 6, color: "var(--text-muted)", fontSize: 12 }}>
                {t("projects.name")}
                <input
                  ref={inputRef}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                  disabled={busy}
                  autoFocus
                  style={{ height: 36, padding: "0 10px", border: "1px solid var(--border)", borderRadius: 6, outline: "none", background: "var(--bg-panel)", color: "var(--text)", fontSize: 13 }}
                />
              </label>
              {folder && (
                <div style={{ color: "var(--text-dim)", fontFamily: "var(--font-mono)", fontSize: 11, overflowWrap: "anywhere" }}>{folder}</div>
              )}
              {mode === "create" && (
                <label style={{ display: "flex", alignItems: "flex-start", gap: 8, color: "var(--text-muted)", fontSize: 12, cursor: "pointer" }}>
                  <input type="checkbox" checked={adoptExisting} onChange={(event) => setAdoptExisting(event.target.checked)} style={{ marginTop: 1 }} />
                  <span>{t("projects.adoptExisting")}</span>
                </label>
              )}
            </>
          )}
          {error && <div role="alert" style={{ color: "#f87171", fontSize: 12 }}>{error}</div>}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 16px", borderTop: "1px solid var(--border)" }}>
          <button type="button" onClick={onCancel} disabled={busy} style={{ minWidth: 72, padding: "7px 12px", border: "1px solid var(--border)", borderRadius: 6, background: "none", color: "var(--text-muted)", cursor: busy ? "default" : "pointer" }}>{t("i18n.cancel")}</button>
          <button type="submit" disabled={busy || (!destructive && !name.trim())} style={{ minWidth: 72, padding: "7px 12px", border: 0, borderRadius: 6, background: destructive ? "#dc2626" : "var(--accent)", color: destructive ? "white" : "var(--accent-contrast)", cursor: busy ? "default" : "pointer", opacity: busy || (!destructive && !name.trim()) ? 0.6 : 1, fontWeight: 600 }}>
            {busy ? t("projects.saving") : destructive ? t("projects.remove") : mode === "create" ? t("projects.add") : t("projects.save")}
          </button>
        </div>
      </form>
    </div>,
    portalTarget,
  );
}
