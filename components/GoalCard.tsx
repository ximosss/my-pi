"use client";

import { useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import type { SessionGoal, SessionGoalAction } from "@/lib/session-goal";

interface Props {
  goal: SessionGoal;
  disabled?: boolean;
  onUpdate: (action: SessionGoalAction, objective?: string) => Promise<unknown>;
}

const buttonStyle = {
  border: "1px solid var(--border)",
  borderRadius: 5,
  background: "var(--bg)",
  color: "var(--text-muted)",
  padding: "4px 8px",
  fontSize: 11,
  cursor: "pointer",
} as const;

export function GoalCard({ goal, disabled = false, onUpdate }: Props) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [objective, setObjective] = useState(goal.objective);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: SessionGoalAction, nextObjective?: string) => {
    setBusy(true);
    setError(null);
    try {
      await onUpdate(action, nextObjective);
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const controlsDisabled = disabled || busy;
  return (
    <section
      aria-label={t("goal.title")}
      style={{
        margin: "0 auto 8px",
        width: "min(100%, 896px)",
        border: "1px solid var(--border)",
        borderLeft: `3px solid ${goal.status === "active" ? "var(--accent)" : goal.status === "completed" ? "#16a34a" : "var(--text-dim)"}`,
        borderRadius: 7,
        background: "var(--bg-panel)",
        padding: "9px 11px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <strong style={{ fontSize: 12 }}>{t("goal.title")}</strong>
        <span style={{ color: "var(--text-dim)", fontSize: 10, textTransform: "uppercase", letterSpacing: ".04em" }}>
          {t(`goal.status.${goal.status}`)}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 5 }}>
          <button type="button" disabled={controlsDisabled} style={buttonStyle} onClick={() => { setObjective(goal.objective); setEditing((value) => !value); }}>{t("goal.edit")}</button>
          {goal.status === "active" && <button type="button" disabled={controlsDisabled} style={buttonStyle} onClick={() => void run("pause")}>{t("goal.pause")}</button>}
          {goal.status === "paused" && <button type="button" disabled={controlsDisabled} style={buttonStyle} onClick={() => void run("resume")}>{t("goal.resume")}</button>}
          {goal.status !== "completed" && <button type="button" disabled={controlsDisabled} style={buttonStyle} onClick={() => void run("complete")}>{t("goal.complete")}</button>}
          <button type="button" disabled={controlsDisabled} style={buttonStyle} onClick={() => void run("clear")}>{t("goal.clear")}</button>
        </div>
      </div>
      {editing ? (
        <form onSubmit={(event) => { event.preventDefault(); if (objective.trim()) void run("set", objective.trim()); }} style={{ marginTop: 8 }}>
          <textarea
            value={objective}
            onChange={(event) => setObjective(event.target.value)}
            rows={3}
            autoFocus
            style={{ width: "100%", resize: "vertical", border: "1px solid var(--border)", borderRadius: 5, background: "var(--bg)", color: "var(--text)", padding: 8, fontSize: 12, lineHeight: 1.45 }}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 6 }}>
            <button type="button" disabled={busy} style={buttonStyle} onClick={() => setEditing(false)}>{t("goal.cancel")}</button>
            <button type="submit" disabled={busy || !objective.trim()} style={{ ...buttonStyle, background: "var(--accent)", color: "var(--accent-contrast)", borderColor: "transparent" }}>{t("goal.save")}</button>
          </div>
        </form>
      ) : (
        <div style={{ marginTop: 5, color: goal.status === "completed" ? "var(--text-muted)" : "var(--text)", fontSize: 12, lineHeight: 1.45, whiteSpace: "pre-wrap" }}>
          {goal.objective}
        </div>
      )}
      {error && <div style={{ marginTop: 6, color: "#dc2626", fontSize: 11 }}>{error}</div>}
    </section>
  );
}
