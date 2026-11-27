"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import type { ApprovalMode } from "@/lib/session-approval";

const MODES: ApprovalMode[] = ["ask", "approve-for-me", "full-access"];

export function ApprovalModeControl({
  mode,
  disabled = false,
  onChange,
}: {
  mode: ApprovalMode;
  disabled?: boolean;
  onChange?: (mode: ApprovalMode) => Promise<void> | void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [menuRight, setMenuRight] = useState(0);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!open || !root) return;
    const align = () => {
      const right = root.getBoundingClientRect().right;
      const width = Math.min(390, window.innerWidth - 16);
      setMenuRight(Math.min(0, right - (width + 8)));
    };
    align();
    const resize = new ResizeObserver(align);
    resize.observe(root);
    window.addEventListener("resize", align);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", align);
    };
  }, [open]);

  return (
    <div ref={rootRef} style={{ position: "relative", flexShrink: 0 }}>
      <button
        type="button"
        disabled={disabled || !onChange}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("approval.title")}
        onClick={() => setOpen((value) => !value)}
        style={{
          display: "inline-flex", alignItems: "center", height: 28, padding: "0 7px",
          border: 0, borderRadius: 6, background: open ? "var(--bg-hover)" : "transparent",
          color: mode === "full-access" ? "#e56b2f" : "var(--text-muted)",
          cursor: disabled || !onChange ? "not-allowed" : "pointer", opacity: disabled ? 0.55 : 1,
          fontSize: 11, fontWeight: 500, whiteSpace: "nowrap",
        }}
      >
        {t(`approval.mode.${mode}`)}
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ marginLeft: 5, transform: open ? "rotate(180deg)" : undefined }}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {open && (
        <div role="menu" aria-label={t("approval.title")} style={{
          position: "absolute", right: menuRight, bottom: "calc(100% + 6px)", zIndex: 125,
          width: 390, maxWidth: "calc(100vw - 16px)", padding: 7,
          border: "1px solid var(--border)", borderRadius: 12, background: "var(--bg)",
          boxShadow: "0 -8px 28px rgba(0,0,0,0.16)",
        }}>
          <div style={{ padding: "5px 9px 8px", color: "var(--text-muted)", fontSize: 12 }}>
            {t("approval.question")}
          </div>
          {MODES.map((value) => {
            const active = mode === value;
            const dangerous = value === "full-access";
            return (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  setOpen(false);
                  if (value !== mode) void onChange?.(value);
                }}
                style={{
                  display: "grid", gridTemplateColumns: "28px minmax(0, 1fr) 20px", gap: 8,
                  width: "100%", padding: "10px 8px", border: 0, borderRadius: 8,
                  background: active ? "var(--bg-hover)" : "transparent", cursor: "pointer", textAlign: "left",
                  color: dangerous ? "#e56b2f" : "var(--text)",
                }}
              >
                <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1.2 }}>{dangerous ? "!" : value === "ask" ? "✋" : ">_"}</span>
                <span style={{ minWidth: 0 }}>
                  <strong style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{t(`approval.mode.${value}`)}</strong>
                  <span style={{ display: "block", marginTop: 2, color: dangerous ? "#e56b2f" : "var(--text-dim)", fontSize: 11, lineHeight: 1.4 }}>
                    {t(`approval.description.${value}`)}
                  </span>
                </span>
                <span aria-hidden="true" style={{ fontSize: 16, opacity: active ? 1 : 0 }}>✓</span>
              </button>
            );
          })}
          <div style={{ padding: "7px 9px 3px", color: "var(--text-dim)", fontSize: 10, lineHeight: 1.35 }}>
            {t("approval.sandboxNote")}
          </div>
        </div>
      )}
    </div>
  );
}
