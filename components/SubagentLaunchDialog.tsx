"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { SubagentProfilesResponse } from "@/lib/api-types";
import type { SubagentProfile, SubagentRunInfo } from "@/lib/subagents";

interface Props {
  open: boolean;
  parentSessionId: string | null;
  cwd: string | null;
  initialArgs: string;
  onClose: () => void;
  onStarted: (run: SubagentRunInfo) => void;
  onManageProfiles: () => void;
}

function summary(profile: SubagentProfile): string {
  const parts = [
    profile.tools.length ? profile.tools.join(", ") : "No tools",
    profile.model || "Parent model",
    profile.thinking ? `${profile.thinking} thinking` : "Default thinking",
  ];
  if (profile.loadSkills) parts.push("Skills");
  if (profile.loadExtensions) parts.push("Extensions");
  if (profile.isolation === "worktree") parts.push("Worktree isolation");
  return parts.join(" · ");
}

export function SubagentLaunchDialog({ open, parentSessionId, cwd, initialArgs, onClose, onStarted, onManageProfiles }: Props) {
  const [profiles, setProfiles] = useState<SubagentProfile[]>([]);
  const [profileName, setProfileName] = useState("");
  const [task, setTask] = useState("");
  const [inheritContext, setInheritContext] = useState(false);
  const [runInBackground, setRunInBackground] = useState(true);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [relatedGoal, setRelatedGoal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const taskRef = useRef<HTMLTextAreaElement>(null);
  const selectedProfile = useMemo(() => profiles.find((profile) => profile.name === profileName), [profileName, profiles]);

  useEffect(() => {
    if (!open || !cwd || !parentSessionId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void fetch(`/api/subagents/profiles?cwd=${encodeURIComponent(cwd)}&effective=1&sessionId=${encodeURIComponent(parentSessionId)}`, {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      const body = await response.json() as SubagentProfilesResponse & { error?: string };
      if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
      const enabled = body.profiles.filter((profile) => profile.enabled);
      setProfiles(enabled);
      const args = initialArgs.trim();
      if (!args) {
        setProfileName(enabled.find((profile) => profile.name === "general-purpose")?.name ?? enabled[0]?.name ?? "");
        setTask("");
        return;
      }
      const [requested, ...rest] = args.split(/\s+/);
      const match = enabled.find((profile) => profile.name.toLowerCase() === requested.toLowerCase());
      if (!match) {
        setProfileName(enabled.find((profile) => profile.name === "general-purpose")?.name ?? enabled[0]?.name ?? "");
        setTask(rest.join(" "));
        setError(`Unknown or disabled subagent profile: ${requested}`);
        return;
      }
      setProfileName(match.name);
      setTask(rest.join(" "));
    }).catch((reason) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [cwd, initialArgs, open, parentSessionId]);

  useEffect(() => {
    if (!open || !parentSessionId) return;
    const controller = new AbortController();
    void fetch(`/api/sessions/${encodeURIComponent(parentSessionId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() as Promise<{ goal?: { objective?: string; status?: string } | null }> : null)
      .then((body) => setRelatedGoal(body?.goal && body.goal.status !== "completed" ? body.goal.objective?.trim() || null : null))
      .catch(() => {});
    return () => controller.abort();
  }, [open, parentSessionId]);

  useEffect(() => {
    if (open && !loading) taskRef.current?.focus();
  }, [loading, open]);

  if (!open) return null;

  const start = async () => {
    if (!parentSessionId || !profileName || !task.trim()) {
      setError(!task.trim() ? "Enter a delegated task." : "Select an enabled profile.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`/api/subagents?sessionId=${encodeURIComponent(parentSessionId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parentSessionId,
          profile: profileName,
          task: task.trim(),
          description: task.trim().split(/\n/, 1)[0].slice(0, 100),
          runInBackground,
          inheritContext,
        }),
      });
      const body = await response.json() as { run?: SubagentRunInfo; error?: string };
      if (!response.ok || !body.run) throw new Error(body.error ?? `HTTP ${response.status}`);
      onStarted(body.run);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSubmitting(false);
    }
  };

  const labelStyle = { display: "block", marginBottom: 6, color: "var(--text-muted)", fontSize: 12, fontWeight: 600 } as const;
  const choiceStyle = { display: "flex", alignItems: "center", gap: 8, minHeight: 30, color: "var(--text)", fontSize: 13, cursor: "pointer" } as const;

  return (
    <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !submitting) onClose(); }} style={{ position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 16, background: "rgba(0,0,0,0.42)" }}>
      <div role="dialog" aria-modal="true" aria-labelledby="subagent-launch-title" style={{ width: "min(560px, 100%)", maxHeight: "min(760px, calc(100dvh - 32px))", overflowY: "auto", border: "1px solid var(--border)", borderRadius: 10, background: "var(--bg-panel)", boxShadow: "0 24px 64px rgba(0,0,0,0.28)" }}>
        <div style={{ display: "flex", alignItems: "center", padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
          <strong id="subagent-launch-title" style={{ fontSize: 14 }}>Start subagent</strong>
          <button type="button" onClick={onClose} disabled={submitting} aria-label="Close" style={{ marginLeft: "auto", border: 0, background: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 20 }}>×</button>
        </div>
        <div style={{ display: "grid", gap: 18, padding: 16 }}>
          <div>
            <label htmlFor="subagent-profile" style={labelStyle}>Profile</label>
            <select id="subagent-profile" value={profileName} disabled={loading || submitting} onChange={(event) => { setProfileName(event.target.value); setError(null); }} style={{ width: "100%", height: 36, padding: "0 10px", border: "1px solid var(--border)", borderRadius: 6, background: "var(--bg)", color: "var(--text)" }}>
              {profiles.map((profile) => <option key={profile.name} value={profile.name}>{profile.displayName} ({profile.name})</option>)}
            </select>
            {selectedProfile && <p style={{ margin: "7px 0 0", color: "var(--text-dim)", fontSize: 12 }}>{selectedProfile.description}</p>}
          </div>
          <div>
            <label htmlFor="subagent-task" style={labelStyle}>Task</label>
            <textarea ref={taskRef} id="subagent-task" value={task} disabled={submitting} onChange={(event) => { setTask(event.target.value); setError(null); }} placeholder="Describe one focused task…" rows={6} style={{ width: "100%", resize: "vertical", padding: 10, border: "1px solid var(--border)", borderRadius: 6, background: "var(--bg)", color: "var(--text)", font: "inherit", lineHeight: 1.45 }} />
          </div>
          <fieldset style={{ margin: 0, padding: 0, border: 0 }}><legend style={labelStyle}>Context</legend>
            <label style={choiceStyle}><input type="radio" checked={!inheritContext} onChange={() => setInheritContext(false)} /> Explicit task only</label>
            <label style={choiceStyle}><input type="radio" checked={inheritContext} onChange={() => setInheritContext(true)} /> Include current conversation</label>
          </fieldset>
          <fieldset style={{ margin: 0, padding: 0, border: 0 }}><legend style={labelStyle}>Run</legend>
            <label style={choiceStyle}><input type="radio" checked={runInBackground} onChange={() => setRunInBackground(true)} /> Background</label>
            <label style={choiceStyle}><input type="radio" checked={!runInBackground} onChange={() => setRunInBackground(false)} /> Foreground</label>
          </fieldset>
          {relatedGoal && <div style={{ padding: 10, borderRadius: 6, border: "1px solid var(--border)", color: "var(--text-muted)", fontSize: 12, lineHeight: 1.5 }}><strong>Related goal</strong><br />{relatedGoal}<br /><span style={{ color: "var(--text-dim)", fontSize: 11 }}>This subagent will work only on its delegated task.</span></div>}
          {selectedProfile && <div style={{ padding: 10, borderRadius: 6, background: "var(--bg)", color: "var(--text-dim)", fontSize: 11, lineHeight: 1.5 }}><strong style={{ color: "var(--text-muted)" }}>Profile summary</strong><br />{summary(selectedProfile)}</div>}
          {error && <div role="alert" style={{ color: "#dc2626", fontSize: 12 }}>{error}</div>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 16px", borderTop: "1px solid var(--border)" }}>
          <button type="button" onClick={onManageProfiles} style={{ border: 0, background: "none", color: "var(--accent)", cursor: "pointer", fontSize: 12 }}>Manage profiles</button>
          <button type="button" onClick={onClose} disabled={submitting} style={{ marginLeft: "auto", height: 34, padding: "0 14px", border: "1px solid var(--border)", borderRadius: 6, background: "var(--bg)", color: "var(--text)", cursor: "pointer" }}>Cancel</button>
          <button type="button" onClick={() => void start()} disabled={loading || submitting || profiles.length === 0} style={{ height: 34, padding: "0 14px", border: 0, borderRadius: 6, background: "var(--accent)", color: "var(--accent-contrast)", cursor: "pointer", opacity: loading || submitting ? 0.6 : 1 }}>{submitting ? "Starting…" : "Start subagent"}</button>
        </div>
      </div>
    </div>
  );
}
