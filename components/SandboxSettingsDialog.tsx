"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/hooks/useI18n";
import type { SandboxMode, SandboxProjectSettings } from "@/lib/sandbox/types";

interface Capability {
  available: boolean;
  backend: "bubblewrap" | "seatbelt" | null;
  reason?: string;
  installHint?: string;
}

interface Props {
  projectName: string;
  initial: SandboxProjectSettings;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onSubmit: (settings: SandboxProjectSettings) => void;
}

const MODES: SandboxMode[] = ["off", "read-only", "workspace-write"];

export function SandboxSettingsDialog({ projectName, initial, busy = false, error, onCancel, onSubmit }: Props) {
  const { t } = useI18n();
  const [mode, setMode] = useState<SandboxMode>(initial.mode);
  const [network, setNetwork] = useState(initial.network);
  const [capability, setCapability] = useState<Capability | null>(null);
  const [capabilityError, setCapabilityError] = useState<string | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setPortalTarget(document.body);
    let active = true;
    fetch("/api/sandbox/capability")
      .then(async (response) => {
        const data = await response.json() as Capability;
        if (!response.ok) throw new Error(data.reason ?? `HTTP ${response.status}`);
        if (active) setCapability(data);
      })
      .catch((cause) => { if (active) setCapabilityError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { active = false; };
  }, []);

  if (!portalTarget) return null;
  const unavailable = mode !== "off" && capability?.available === false;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && !unavailable) onSubmit({ mode, network });
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("sandbox.projectTitle")}
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}
      onKeyDown={(event) => { if (event.key === "Escape" && !busy) onCancel(); }}
      style={{ position: "fixed", inset: 0, zIndex: 1100, display: "flex", alignItems: "center", justifyContent: "center", padding: 12, background: "rgba(0,0,0,0.35)" }}
    >
      <form onSubmit={submit} style={{ width: 460, maxWidth: "100%", overflow: "hidden", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 10, boxShadow: "0 8px 32px rgba(0,0,0,0.2)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", borderBottom: "1px solid var(--border)" }}>
          <strong style={{ color: "var(--text)", fontSize: 14 }}>{t("sandbox.projectTitle")}</strong>
          <button type="button" onClick={onCancel} disabled={busy} aria-label={t("i18n.close")} style={{ border: 0, background: "none", color: "var(--text-muted)", cursor: busy ? "default" : "pointer", fontSize: 20, lineHeight: 1 }}>×</button>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: 16 }}>
          <div style={{ color: "var(--text-muted)", fontSize: 12 }}>{projectName}</div>
          <div style={{ color: "var(--text-dim)", fontSize: 12, lineHeight: 1.5 }}>{t("sandbox.description")}</div>
          <label style={{ display: "flex", flexDirection: "column", gap: 6, color: "var(--text-muted)", fontSize: 12 }}>
            {t("sandbox.mode")}
            <select value={mode} disabled={busy} onChange={(event) => setMode(event.target.value as SandboxMode)} style={{ height: 36, padding: "0 9px", border: "1px solid var(--border)", borderRadius: 6, background: "var(--bg-panel)", color: "var(--text)" }}>
              {MODES.map((value) => <option key={value} value={value}>{t(`sandbox.mode.${value}`)}</option>)}
            </select>
          </label>
          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, color: "var(--text-muted)", fontSize: 12, cursor: busy ? "default" : "pointer" }}>
            <input type="checkbox" checked={network} disabled={busy || mode === "off"} onChange={(event) => setNetwork(event.target.checked)} style={{ marginTop: 1 }} />
            <span>{t("sandbox.network")}</span>
          </label>
          {capability?.available && mode !== "off" && (
            <div style={{ color: "#4ade80", fontSize: 12 }}>{t("sandbox.backendAvailable", { backend: capability.backend ?? "" })}</div>
          )}
          {(unavailable || capabilityError) && (
            <div role="alert" style={{ color: "#f87171", fontSize: 12, lineHeight: 1.45 }}>
              {capabilityError ?? capability?.reason ?? t("sandbox.unavailable")}
              {capability?.installHint ? <div style={{ marginTop: 4 }}>{capability.installHint}</div> : null}
            </div>
          )}
          <div style={{ padding: 10, border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-dim)", fontSize: 11, lineHeight: 1.5 }}>
            {t("sandbox.extensionWarning")}
          </div>
          {error && <div role="alert" style={{ color: "#f87171", fontSize: 12 }}>{error}</div>}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 16px", borderTop: "1px solid var(--border)" }}>
          <button type="button" onClick={onCancel} disabled={busy} style={{ minWidth: 72, padding: "7px 12px", border: "1px solid var(--border)", borderRadius: 6, background: "none", color: "var(--text-muted)" }}>{t("i18n.cancel")}</button>
          <button type="submit" disabled={busy || unavailable} style={{ minWidth: 72, padding: "7px 12px", border: 0, borderRadius: 6, background: "var(--accent)", color: "var(--accent-contrast)", opacity: busy || unavailable ? 0.6 : 1, fontWeight: 600 }}>{busy ? t("projects.saving") : t("projects.save")}</button>
        </div>
      </form>
    </div>,
    portalTarget,
  );
}
