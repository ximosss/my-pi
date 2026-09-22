"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/hooks/useI18n";

interface Props {
  summary: string;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (summary: string) => void;
}

export function HandoffDialog({ summary: initialSummary, busy = false, error, onCancel, onConfirm }: Props) {
  const { t } = useI18n();
  const [summary, setSummary] = useState(initialSummary);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  useEffect(() => setPortalTarget(document.body), []);
  if (!portalTarget) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && summary.trim()) onConfirm(summary.trim());
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("handoff.title")}
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}
      onKeyDown={(event) => { if (event.key === "Escape" && !busy) onCancel(); }}
      style={{ position: "fixed", inset: 0, zIndex: 1100, display: "flex", alignItems: "center", justifyContent: "center", padding: 12, background: "rgba(0,0,0,0.35)" }}
    >
      <form onSubmit={submit} style={{ width: 680, maxWidth: "100%", height: "min(680px, calc(100dvh - 24px))", display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 10, boxShadow: "0 8px 32px rgba(0,0,0,0.2)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", borderBottom: "1px solid var(--border)" }}>
          <div>
            <strong style={{ display: "block", color: "var(--text)", fontSize: 14 }}>{t("handoff.title")}</strong>
            <span style={{ display: "block", marginTop: 3, color: "var(--text-dim)", fontSize: 11 }}>{t("handoff.description")}</span>
          </div>
          <button type="button" onClick={onCancel} disabled={busy} aria-label={t("i18n.close")} style={{ border: 0, background: "none", color: "var(--text-muted)", cursor: busy ? "default" : "pointer", fontSize: 20, lineHeight: 1 }}>×</button>
        </div>
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: 8, padding: 16 }}>
          <label htmlFor="handoff-summary" style={{ color: "var(--text-muted)", fontSize: 12 }}>{t("handoff.summary")}</label>
          <textarea
            id="handoff-summary"
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            disabled={busy}
            autoFocus
            spellCheck
            style={{ flex: 1, minHeight: 220, resize: "none", padding: 12, border: "1px solid var(--border)", borderRadius: 7, outline: "none", background: "var(--bg-panel)", color: "var(--text)", fontFamily: "var(--font-mono)", fontSize: 12, lineHeight: 1.55 }}
          />
          {error && <div role="alert" style={{ color: "#f87171", fontSize: 12 }}>{error}</div>}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 16px", borderTop: "1px solid var(--border)" }}>
          <button type="button" onClick={onCancel} disabled={busy} style={{ minWidth: 72, padding: "7px 12px", border: "1px solid var(--border)", borderRadius: 6, background: "none", color: "var(--text-muted)", cursor: busy ? "default" : "pointer" }}>{t("i18n.cancel")}</button>
          <button type="submit" disabled={busy || !summary.trim()} style={{ minWidth: 120, padding: "7px 12px", border: 0, borderRadius: 6, background: "var(--accent)", color: "var(--accent-contrast)", cursor: busy ? "default" : "pointer", opacity: busy || !summary.trim() ? 0.6 : 1, fontWeight: 600 }}>{busy ? t("handoff.creating") : t("handoff.continue")}</button>
        </div>
      </form>
    </div>,
    portalTarget,
  );
}
