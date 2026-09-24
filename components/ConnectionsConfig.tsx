"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import {
  ConfigButton,
  ConfigDetail,
  ConfigDetailActions,
  ConfigDetailHeader,
  ConfigDetailHeaderInfo,
  ConfigDetailStack,
  ConfigDetailTitle,
  ConfigEmptyState,
  ConfigField,
  ConfigFooter,
  ConfigSectionTitle,
  ConfigSidebar,
  ConfigSidebarItem,
  ConfigSidebarList,
  ConfigSidebarText,
  ConfigSplitView,
  ConfigSwitch,
} from "./SettingsUi";

interface Connection {
  id: string;
  name: string;
  host: string;
  user?: string;
  port: number;
  identityFile?: string;
  remotePort: number;
  enabled: boolean;
}

interface Status {
  state: "disconnected" | "connecting" | "connected" | "error";
  error?: string;
  handshake?: { appVersion?: string; hostname?: string; platform?: string; legacy?: boolean };
}

interface RemoteProject { id: string; name: string; primaryRoot: string; linkedProjectId?: string }

const EMPTY_FORM = { name: "", host: "", user: "", port: "22", identityFile: "", remotePort: "", enabled: true };

export function ConnectionsConfig() {
  const { t } = useI18n();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [projects, setProjects] = useState<RemoteProject[]>([]);
  const [projectForm, setProjectForm] = useState({ name: "", primaryRoot: "" });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/connections", { cache: "no-store" });
    const data = await response.json() as { connections?: Connection[]; statuses?: Record<string, Status>; error?: string };
    if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
    setConnections(data.connections ?? []);
    setStatuses(data.statuses ?? {});
    setSelectedId((current) => current ?? data.connections?.[0]?.id ?? null);
  }, []);

  useEffect(() => {
    void load().catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
    const timer = window.setInterval(() => void load().catch(() => {}), 2500);
    return () => window.clearInterval(timer);
  }, [load]);

  const selected = selectedId && selectedId !== "new" ? connections.find((item) => item.id === selectedId) : undefined;
  const status = selected ? statuses[selected.id] ?? { state: "disconnected" as const } : null;

  useEffect(() => {
    setConfirmRemove(false);
    if (selectedId === "new") {
      setForm(EMPTY_FORM);
      setAdvancedOpen(false);
    } else if (selected) setForm({
      name: selected.name, host: selected.host, user: selected.user ?? "", port: String(selected.port),
      identityFile: selected.identityFile ?? "", remotePort: String(selected.remotePort), enabled: selected.enabled,
    });
  }, [selected, selectedId]);

  const loadProjects = useCallback(async (connectionId: string) => {
    const response = await fetch(`/api/connections/${encodeURIComponent(connectionId)}/projects`, { cache: "no-store" });
    const data = await response.json() as { projects?: RemoteProject[]; error?: string };
    if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
    setProjects(data.projects ?? []);
  }, []);

  useEffect(() => {
    setProjects([]);
    if (!selected || status?.state !== "connected") return;
    void loadProjects(selected.id).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
  }, [loadProjects, selected, status?.state]);

  const save = async () => {
    setBusy(true); setError("");
    try {
      const response = await fetch(selected ? `/api/connections/${encodeURIComponent(selected.id)}` : "/api/connections", {
        method: selected ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          name: form.name.trim() || form.host.trim(),
          port: Number(form.port),
          remotePort: form.remotePort.trim() ? Number(form.remotePort) : undefined,
        }),
      });
      const data = await response.json() as { connection?: Connection; error?: string };
      if (!response.ok || !data.connection) throw new Error(data.error ?? `HTTP ${response.status}`);
      setSelectedId(data.connection.id);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const action = async (value: "connect" | "reconnect" | "disconnect" | "test") => {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/connections/${encodeURIComponent(selected.id)}/action`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: value }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/connections/${encodeURIComponent(selected.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setSelectedId(null); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const addProject = async () => {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/connections/${encodeURIComponent(selected.id)}/projects`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(projectForm),
      });
      const data = await response.json() as { project?: RemoteProject; error?: string };
      if (!response.ok || !data.project) throw new Error(data.error ?? `HTTP ${response.status}`);
      await loadProjects(selected.id);
      setProjectForm({ name: "", primaryRoot: "" });
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const linkProject = async (remoteProjectId: string) => {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/connections/${encodeURIComponent(selected.id)}/projects`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ remoteProjectId }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      await loadProjects(selected.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  return (
    <ConfigSplitView>
      <ConfigSidebar>
        <div className="connections-sidebar-header">
          <strong>{t("connections.title")}</strong>
          <ConfigButton size="small" variant="ghost" onClick={() => setSelectedId("new")}>＋</ConfigButton>
        </div>
        <ConfigSidebarList>
          {connections.map((connection) => {
            const connectionStatus = statuses[connection.id]?.state ?? "disconnected";
            return <ConfigSidebarItem key={connection.id} active={selectedId === connection.id} onClick={() => setSelectedId(connection.id)}>
              <span className={`connections-status-dot is-${connectionStatus}`} />
              <ConfigSidebarText><strong>{connection.name}</strong><small>{connection.host}</small></ConfigSidebarText>
            </ConfigSidebarItem>;
          })}
        </ConfigSidebarList>
      </ConfigSidebar>
      <ConfigDetailStack>
        {!selected && selectedId !== "new" ? <ConfigEmptyState>
          <div className="connections-empty-state">
            <span className="connections-empty-icon" aria-hidden="true">⌁</span>
            <strong>{t("connections.emptyTitle")}</strong>
            <span>{t("connections.empty")}</span>
            <ConfigButton onClick={() => setSelectedId("new")}>{t("connections.add")}</ConfigButton>
          </div>
        </ConfigEmptyState> : (
          <ConfigDetail>
            <ConfigDetailHeader>
              <ConfigDetailHeaderInfo>
                <ConfigDetailTitle>{selected ? selected.name : t("connections.add")}</ConfigDetailTitle>
                {status && <span className={`connections-status is-${status.state}`}>{t(`connections.status.${status.state}`)}</span>}
              </ConfigDetailHeaderInfo>
              <ConfigDetailActions>
                {selected && status?.state === "connected" && <ConfigButton onClick={() => window.open(`/remote/${encodeURIComponent(selected.id)}`, "_blank", "noopener,noreferrer")}>{t("connections.open")}</ConfigButton>}
                {selected && <ConfigButton variant="secondary" disabled={busy} onClick={() => void action(status?.state === "connected" ? "reconnect" : "connect")}>{status?.state === "connected" ? t("connections.reconnect") : t("connections.connect")}</ConfigButton>}
              </ConfigDetailActions>
            </ConfigDetailHeader>
            <div className="connections-editor">
              <p className="connections-editor-description">{t("connections.description")}</p>
              <div className="connections-primary-fields">
                <ConfigField label={t("connections.host")}><input autoFocus={selectedId === "new"} value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} placeholder="ximo_home_1" /></ConfigField>
                <ConfigField label={t("connections.nameOptional")}><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={form.host || t("connections.namePlaceholder")} /></ConfigField>
              </div>
              <button type="button" className="connections-advanced-toggle" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((open) => !open)}>
                <span>{advancedOpen ? "⌄" : "›"}</span>{t("connections.advanced")}
              </button>
              {advancedOpen && <div className="connections-advanced-panel">
                <div className="connections-form-grid">
                  <ConfigField label={t("connections.user")}><input value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} /></ConfigField>
                  <ConfigField label={t("connections.port")}><input inputMode="numeric" value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} /></ConfigField>
                  <ConfigField label={t("connections.identityFile")}><input value={form.identityFile} onChange={(e) => setForm({ ...form, identityFile: e.target.value })} placeholder={t("connections.identityPlaceholder")} /></ConfigField>
                  <ConfigField label={t("connections.remotePort")}><input inputMode="numeric" value={form.remotePort} onChange={(e) => setForm({ ...form, remotePort: e.target.value })} placeholder={t("connections.remotePortAuto")} /></ConfigField>
                </div>
                <div className="connections-switch-row"><span>{t("connections.autoConnect")}</span><ConfigSwitch checked={form.enabled} label={t("connections.autoConnect")} onChange={(enabled) => setForm({ ...form, enabled })} /></div>
              </div>}
            </div>
            {status?.handshake && <div className="connections-handshake">{status.handshake.hostname ?? selected?.host} · {status.handshake.platform ?? ""} · {status.handshake.legacy ? t("connections.legacy") : status.handshake.appVersion ?? "My pi"}</div>}
            {selected && status?.state === "connected" && <>
              <ConfigSectionTitle>{t("connections.remoteProjects")}</ConfigSectionTitle>
              <div className="connections-project-list">{projects.map((project) => <div key={project.id}>
                <strong>{project.name}</strong><code>{project.primaryRoot}</code>
                {project.linkedProjectId
                  ? <span className="connections-project-linked">{t("connections.projectsLinked")}</span>
                  : <ConfigButton size="small" variant="ghost" disabled={busy} onClick={() => void linkProject(project.id)}>{t("connections.projectsLink")}</ConfigButton>}
              </div>)}</div>
              <div className="connections-project-add">
                <input value={projectForm.name} onChange={(e) => setProjectForm({ ...projectForm, name: e.target.value })} placeholder={t("connections.projectName")} />
                <input value={projectForm.primaryRoot} onChange={(e) => setProjectForm({ ...projectForm, primaryRoot: e.target.value })} placeholder="/home/ubuntu/project" />
                <ConfigButton disabled={busy || !projectForm.name || !projectForm.primaryRoot} onClick={() => void addProject()}>{t("connections.addProject")}</ConfigButton>
              </div>
            </>}
            <ConfigFooter status={error ? <span className="config-status-error">{error}</span> : undefined}>
              {selected && (confirmRemove
                ? <><span className="config-status-error">{t("connections.removeConfirm", { name: selected.name })}</span><ConfigButton variant="danger" disabled={busy} onClick={() => void remove()}>{t("connections.remove")}</ConfigButton><ConfigButton variant="ghost" onClick={() => setConfirmRemove(false)}>×</ConfigButton></>
                : <ConfigButton variant="danger" disabled={busy} onClick={() => setConfirmRemove(true)}>{t("connections.remove")}</ConfigButton>)}
              {selected && status?.state === "connected" && <ConfigButton variant="secondary" disabled={busy} onClick={() => void action("disconnect")}>{t("connections.disconnect")}</ConfigButton>}
              <ConfigButton disabled={busy || !form.host.trim()} onClick={() => void save()}>{selected ? t("common.save") : t("connections.addAndConnect")}</ConfigButton>
            </ConfigFooter>
          </ConfigDetail>
        )}
      </ConfigDetailStack>
    </ConfigSplitView>
  );
}
