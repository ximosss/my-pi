"use client";

import { useEffect, useRef, useState } from "react";
import type { SessionInfo } from "@/lib/types";
import type { SubagentRunInfo } from "@/lib/subagents";

export type SubagentDialogAction = "steer" | "resume";

interface Props {
  action: SubagentDialogAction;
  session: SessionInfo;
  parentSessionId: string;
  onClose: () => void;
  onChanged: (run: SubagentRunInfo | null) => void;
  onOpenSession?: (sessionId: string) => void;
}

export function SubagentActionDialog({ action, session, parentSessionId, onClose, onChanged, onOpenSession }: Props) {
  const relation = session.relation?.kind === "subagent" ? session.relation : null;
  const [message, setMessage] = useState("");
  const [runInBackground, setRunInBackground] = useState(true);
  const [run, setRun] = useState<SubagentRunInfo | null>(null);
  const [relatedGoal, setRelatedGoal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/subagents/${encodeURIComponent(session.id)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as { run?: SubagentRunInfo; error?: string };
        if (!response.ok || !body.run) throw new Error(body.error ?? `HTTP ${response.status}`);
        setRun(body.run);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      });
    inputRef.current?.focus();
    return () => controller.abort();
  }, [session.id]);

  useEffect(() => {
    if (!run?.parentGoalId) return;
    const controller = new AbortController();
    void fetch(`/api/sessions/${encodeURIComponent(parentSessionId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() as Promise<{ goal?: { goalId?: string; objective?: string } | null }> : null)
      .then((body) => {
        const goal = body?.goal;
        setRelatedGoal(goal && goal.goalId === run.parentGoalId ? goal.objective?.trim() || null : null);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [parentSessionId, run?.parentGoalId]);

  const submit = async () => {
    if (!message.trim()) {
      setError(action === "steer" ? "Enter an instruction." : "Enter the next delegated task.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/subagents/${encodeURIComponent(session.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "steer"
          ? { action: "steer", parentSessionId, message: message.trim() }
          : {
              action: "resume",
              parentSessionId,
              message: message.trim(),
              description: message.trim().split(/\n/, 1)[0].slice(0, 100),
              runInBackground,
            }),
      });
      const body = await response.json() as { run?: SubagentRunInfo | null; error?: string };
      if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
      onChanged(body.run ?? null);
      if (action === "resume" && !runInBackground) onOpenSession?.(session.id);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const title = action === "steer"
    ? `Send instruction to ${relation?.description ?? session.name ?? "subagent"}`
    : `Resume ${relation?.description ?? session.name ?? "subagent"}`;

  return (
    <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }} style={{ position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 16, background: "rgba(0,0,0,0.42)" }}>
      <div role="dialog" aria-modal="true" aria-labelledby="subagent-action-title" style={{ width: "min(520px, 100%)", border: "1px solid var(--border)", borderRadius: 10, background: "var(--bg-panel)", boxShadow: "0 24px 64px rgba(0,0,0,0.28)" }}>
        <div style={{ display: "flex", alignItems: "center", padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
          <strong id="subagent-action-title" style={{ fontSize: 14 }}>{title}</strong>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" style={{ marginLeft: "auto", border: 0, background: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 20 }}>×</button>
        </div>
        <div style={{ display: "grid", gap: 14, padding: 16 }}>
          {run && <div style={{ color: "var(--text-dim)", fontSize: 12 }}>{run.profile} · {run.status}</div>}
          {relatedGoal && <div style={{ color: "var(--text-muted)", fontSize: 12 }}><strong>Related goal:</strong> {relatedGoal}</div>}
          <textarea ref={inputRef} value={message} disabled={busy} onChange={(event) => { setMessage(event.target.value); setError(null); }} placeholder={action === "steer" ? "Add or change an instruction…" : "Describe the next focused task…"} rows={5} style={{ width: "100%", resize: "vertical", padding: 10, border: "1px solid var(--border)", borderRadius: 6, background: "var(--bg)", color: "var(--text)", font: "inherit", lineHeight: 1.45 }} />
          {action === "resume" && (
            <fieldset style={{ margin: 0, padding: 0, border: 0 }}>
              <legend style={{ marginBottom: 5, color: "var(--text-muted)", fontSize: 12, fontWeight: 600 }}>Run</legend>
              <label style={{ marginRight: 18, color: "var(--text)", fontSize: 13 }}><input type="radio" checked={runInBackground} onChange={() => setRunInBackground(true)} /> Background</label>
              <label style={{ color: "var(--text)", fontSize: 13 }}><input type="radio" checked={!runInBackground} onChange={() => setRunInBackground(false)} /> Foreground</label>
            </fieldset>
          )}
          {error && <div role="alert" style={{ color: "#dc2626", fontSize: 12 }}>{error}</div>}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "12px 16px", borderTop: "1px solid var(--border)" }}>
          <button type="button" onClick={onClose} disabled={busy} style={{ height: 34, padding: "0 14px", border: "1px solid var(--border)", borderRadius: 6, background: "var(--bg)", color: "var(--text)", cursor: "pointer" }}>Cancel</button>
          <button type="button" onClick={() => void submit()} disabled={busy} style={{ height: 34, padding: "0 14px", border: 0, borderRadius: 6, background: "var(--accent)", color: "var(--accent-contrast)", cursor: "pointer", opacity: busy ? 0.6 : 1 }}>{busy ? "Sending…" : action === "steer" ? "Send" : "Resume"}</button>
        </div>
      </div>
    </div>
  );
}
