"use client";

import type { SessionInfo, SubagentSessionStatus } from "@/lib/types";
import type { SubagentPanelAction } from "./AgentSessionPanel";

interface Props {
  rootSession: SessionInfo;
  session: SessionInfo;
  running: boolean;
  onBack: () => void;
  onAction: (action: SubagentPanelAction, session: SessionInfo) => void;
}

export function SubagentSessionBar({ rootSession, session, running, onBack, onAction }: Props) {
  const relation = session.relation?.kind === "subagent" ? session.relation : null;
  if (!relation) return null;
  const status: SubagentSessionStatus = running ? "running" : relation.status;
  const active = status === "queued" || status === "starting" || status === "running";
  const buttonStyle = { height: 28, padding: "0 9px", border: "1px solid var(--border)", borderRadius: 5, background: "var(--bg)", color: "var(--text-muted)", cursor: "pointer", fontSize: 11 } as const;

  return (
    <div style={{ minHeight: 42, display: "flex", alignItems: "center", gap: 8, padding: "6px 12px", borderBottom: "1px solid var(--border)", background: "var(--bg-panel)" }}>
      <button type="button" onClick={onBack} style={{ ...buttonStyle, border: 0, background: "transparent", color: "var(--accent)" }}>← Back to main</button>
      <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
        <span style={{ color: "var(--text-dim)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{rootSession.name || rootSession.firstMessage || "Main agent"}</span>
        <span style={{ color: "var(--text-dim)" }}>›</span>
        <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{relation.description}</strong>
        <span style={{ color: active ? "var(--accent)" : "var(--text-dim)", fontSize: 11 }}>· {status}</span>
      </div>
      <div style={{ marginLeft: "auto", display: "flex", gap: 6, flexShrink: 0 }}>
        {status === "running" && <button type="button" style={buttonStyle} onClick={() => onAction("steer", session)}>Steer</button>}
        {active && <button type="button" style={{ ...buttonStyle, color: "#dc2626" }} onClick={() => onAction("abort", session)}>{status === "queued" ? "Cancel" : "Abort"}</button>}
        {!active && <button type="button" style={buttonStyle} onClick={() => onAction("resume", session)}>{status === "failed" ? "Retry" : "Resume"}</button>}
        {!active && relation.hasResult && <button type="button" style={buttonStyle} onClick={() => onAction("copy", session)}>Copy result</button>}
      </div>
    </div>
  );
}
