"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { UiIcon } from "./UiIcon";
import { useI18n } from "@/hooks/useI18n";
import {
  ConfigBadge,
  ConfigBanner,
  ConfigButton,
  ConfigCollapsible,
  ConfigConfirmDialog,
  ConfigDetail,
  ConfigDetailActions,
  ConfigDetailHeader,
  ConfigDetailHeaderInfo,
  ConfigDetailStack,
  ConfigDetailTitle,
  ConfigEmptyState,
  ConfigField,
  ConfigInput,
  ConfigSaveBar,
  ConfigSectionCard,
  ConfigSidebar,
  ConfigSidebarHeader,
  ConfigSidebarIconButton,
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

interface RemoteProject {
  id: string;
  name: string;
  primaryRoot: string;
  linkedProjectId?: string;
}
type EditForm = {
  user: string;
  port: string;
  identityFile: string;
  remotePort: string;
  enabled: boolean;
};

function editFormFor(connection: Connection): EditForm {
  return {
    user: connection.user ?? "",
    port: String(connection.port),
    identityFile: connection.identityFile ?? "",
    remotePort: String(connection.remotePort),
    enabled: connection.enabled,
  };
}

export function ConnectionsConfig() {
  const { t } = useI18n();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const [sshHosts, setSshHosts] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const [projects, setProjects] = useState<RemoteProject[]>([]);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [customHost, setCustomHost] = useState("");
  const [customOpen, setCustomOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyHost, setBusyHost] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const pendingWarningRef = useRef<string | null>(null);

  const fetchConnections = useCallback(async (replaceConnections: boolean) => {
    const response = await fetch("/api/connections", { cache: "no-store" });
    const data = (await response.json()) as {
      connections?: Connection[];
      statuses?: Record<string, Status>;
      error?: string;
    };
    if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
    if (replaceConnections) {
      const next = data.connections ?? [];
      setConnections(next);
      setSelectedId((current) =>
        current === "new"
          ? current
          : current && next.some((item) => item.id === current)
            ? current
            : (next[0]?.id ?? null),
      );
    }
    setStatuses(data.statuses ?? {});
  }, []);

  useEffect(() => {
    void Promise.all([
      fetchConnections(true),
      fetch("/api/connections/ssh-hosts", { cache: "no-store" })
        .then(async (response) =>
          response.ok ? ((await response.json()) as { hosts?: string[] }) : { hosts: [] },
        )
        .then((data) => setSshHosts(data.hosts ?? [])),
    ]).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
    const timer = window.setInterval(() => void fetchConnections(false).catch(() => {}), 2500);
    return () => window.clearInterval(timer);
  }, [fetchConnections]);

  const selected = useMemo(
    () =>
      selectedId && selectedId !== "new"
        ? connections.find((item) => item.id === selectedId)
        : undefined,
    [connections, selectedId],
  );
  const savedForm = selected ? editFormFor(selected) : null;
  const editDirty =
    editForm &&
    savedForm &&
    (Object.keys(savedForm) as (keyof EditForm)[]).some((key) => editForm[key] !== savedForm[key]);
  const status = selected ? (statuses[selected.id] ?? { state: "disconnected" as const }) : null;

  useEffect(() => {
    setConfirmRemove(false);
    const warning = pendingWarningRef.current;
    pendingWarningRef.current = null;
    setAdvancedOpen(Boolean(warning));
    setError(warning ?? "");
    setProjects([]);
    setEditForm(selected ? editFormFor(selected) : null);
  }, [selected]);

  const loadProjects = useCallback(async (connectionId: string) => {
    const response = await fetch(`/api/connections/${encodeURIComponent(connectionId)}/projects`, {
      cache: "no-store",
    });
    const data = (await response.json()) as { projects?: RemoteProject[]; error?: string };
    if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
    setProjects(data.projects ?? []);
  }, []);

  useEffect(() => {
    if (!selectedId || selectedId === "new" || status?.state !== "connected") return;
    void loadProjects(selectedId).catch((cause) =>
      setError(cause instanceof Error ? cause.message : String(cause)),
    );
  }, [loadProjects, selectedId, status?.state]);

  const addConnection = async (host: string) => {
    const normalized = host.trim();
    if (!normalized) return;
    setBusyHost(normalized);
    setError("");
    try {
      const response = await fetch("/api/connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: normalized, host: normalized, enabled: true }),
      });
      const data = (await response.json()) as {
        connection?: Connection;
        error?: string;
        warning?: string;
      };
      if (!response.ok || !data.connection)
        throw new Error(data.error ?? `HTTP ${response.status}`);
      pendingWarningRef.current = data.warning ?? null;
      await fetchConnections(true);
      setSelectedId(data.connection.id);
      setCustomHost("");
      setCustomOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyHost(null);
    }
  };

  const action = async (value: "connect" | "reconnect" | "disconnect") => {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/connections/${encodeURIComponent(selected.id)}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: value }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      await fetchConnections(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const saveAdvanced = async () => {
    if (!selected || !editForm) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/connections/${encodeURIComponent(selected.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user: editForm.user,
          port: Number(editForm.port),
          identityFile: editForm.identityFile,
          remotePort: Number(editForm.remotePort),
          enabled: editForm.enabled,
        }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      await fetchConnections(true);
      setAdvancedOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const linkProject = async (remoteProjectId: string) => {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/connections/${encodeURIComponent(selected.id)}/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remoteProjectId }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      await loadProjects(selected.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setRemoveError("");
    try {
      const response = await fetch(`/api/connections/${encodeURIComponent(selected.id)}`, {
        method: "DELETE",
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      setConfirmRemove(false);
      setConnections((current) => current.filter((item) => item.id !== selected.id));
      setSelectedId(null);
      setError("");
      await fetchConnections(true).catch((cause) =>
        setError(cause instanceof Error ? cause.message : String(cause)),
      );
    } catch (cause) {
      setRemoveError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfigSplitView>
      <ConfigSidebar>
        <ConfigSidebarHeader
          title={t("connections.title")}
          actions={
            <ConfigSidebarIconButton
              active={selectedId === "new"}
              title={t("connections.add")}
              aria-label={t("connections.add")}
              onClick={() => setSelectedId("new")}
            >
              <UiIcon name="plus" size={14} />
            </ConfigSidebarIconButton>
          }
        />
        <ConfigSidebarList>
          {connections.map((connection) => {
            const connectionStatus = statuses[connection.id]?.state ?? "disconnected";
            return (
              <ConfigSidebarItem
                key={connection.id}
                multiline
                active={selectedId === connection.id}
                onClick={() => setSelectedId(connection.id)}
              >
                <span className={`connections-status-dot is-${connectionStatus}`} />
                <ConfigSidebarText className="is-grow">
                  <strong>{connection.host}</strong>
                  <small>{t(`connections.status.${connectionStatus}`)}</small>
                </ConfigSidebarText>
              </ConfigSidebarItem>
            );
          })}
        </ConfigSidebarList>
      </ConfigSidebar>

      <div className="config-detail-pane-host">
        {selectedId === "new" ? (
          <ConfigDetail>
            <ConfigDetailStack>
              <ConfigDetailHeader>
                <ConfigDetailHeaderInfo>
                  <div className="connections-heading-copy">
                    <ConfigDetailTitle>{t("connections.chooseHost")}</ConfigDetailTitle>
                    <span className="connections-detail-subtitle">
                      {t("connections.chooseHostDescription")}
                    </span>
                  </div>
                </ConfigDetailHeaderInfo>
              </ConfigDetailHeader>
              <div className="connections-host-picker">
                {sshHosts
                  .filter((host) => !connections.some((item) => item.host === host))
                  .map((host) => (
                    <button
                      key={host}
                      type="button"
                      className="connections-host-option"
                      disabled={busyHost !== null}
                      onClick={() => void addConnection(host)}
                    >
                      <span className="connections-host-icon">
                        <UiIcon name="server" size={16} />
                      </span>
                      <span>
                        <strong>{host}</strong>
                      </span>
                      <span>
                        {busyHost === host ? (
                          t("connections.connecting")
                        ) : (
                          <UiIcon name="plus" size={15} />
                        )}
                      </span>
                    </button>
                  ))}
                {sshHosts.length === 0 && (
                  <span className="connections-no-hosts">{t("connections.noSshHosts")}</span>
                )}
                <button
                  type="button"
                  className="connections-custom-toggle"
                  aria-expanded={customOpen}
                  onClick={() => setCustomOpen((open) => !open)}
                >
                  {t("connections.customHost")}
                </button>
                {customOpen && (
                  <div className="connections-custom-host">
                    <ConfigInput
                      value={customHost}
                      onChange={(event) => setCustomHost(event.target.value)}
                      placeholder="server.example.com"
                    />
                    <ConfigButton
                      variant="primary"
                      disabled={!customHost.trim() || busyHost !== null}
                      onClick={() => void addConnection(customHost)}
                    >
                      {t("connections.connect")}
                    </ConfigButton>
                  </div>
                )}
                {error && <ConfigBanner tone="danger">{error}</ConfigBanner>}
              </div>
            </ConfigDetailStack>
          </ConfigDetail>
        ) : !selected ? (
          <ConfigEmptyState>
            <div className="connections-empty-state">
              <span className="connections-empty-icon">
                <UiIcon name="server" size={23} />
              </span>
              <strong>{t("connections.emptyTitle")}</strong>
              <span>{t("connections.empty")}</span>
              <ConfigButton variant="primary" onClick={() => setSelectedId("new")}>
                {t("connections.add")}
              </ConfigButton>
            </div>
          </ConfigEmptyState>
        ) : (
          <>
            <ConfigDetail>
              <ConfigDetailStack>
                <ConfigDetailHeader>
                  <ConfigDetailHeaderInfo>
                    <div className="connections-heading-copy">
                      <ConfigDetailTitle>{selected.host}</ConfigDetailTitle>
                      {status?.handshake?.hostname &&
                        status.handshake.hostname !== selected.host && (
                          <span className="connections-detail-subtitle">
                            {status.handshake.hostname}
                          </span>
                        )}
                    </div>
                  </ConfigDetailHeaderInfo>
                  <ConfigDetailActions>
                    {status?.state === "connected" && (
                      <ConfigButton
                        size="small"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void action("disconnect")}
                      >
                        {t("connections.disconnect")}
                      </ConfigButton>
                    )}
                    <ConfigButton
                      size="small"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void action(status?.state === "connected" ? "reconnect" : "connect")
                      }
                    >
                      {status?.state === "connected"
                        ? t("connections.reconnect")
                        : t("connections.connect")}
                    </ConfigButton>
                    <ConfigButton
                      size="small"
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        setRemoveError("");
                        setConfirmRemove(true);
                      }}
                    >
                      {t("connections.remove")}
                    </ConfigButton>
                  </ConfigDetailActions>
                </ConfigDetailHeader>

                {status?.error && <ConfigBanner tone="danger">{status.error}</ConfigBanner>}

                <ConfigSectionCard title={t("connections.remoteProjects")}>
                  {status?.state !== "connected" ? (
                    <div className="connections-project-placeholder">
                      {t("connections.connectToViewProjects")}
                    </div>
                  ) : (
                    <div className="connections-project-list">
                      {projects.map((project) => (
                        <div key={project.id}>
                          <span className="connections-project-copy">
                            <strong>{project.name}</strong>
                            <code>{project.primaryRoot}</code>
                          </span>
                          {project.linkedProjectId ? (
                            <ConfigBadge variant="success">
                              ✓ {t("connections.projectsLinked")}
                            </ConfigBadge>
                          ) : (
                            <ConfigButton
                              size="small"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => void linkProject(project.id)}
                            >
                              {t("connections.projectsLink")}
                            </ConfigButton>
                          )}
                        </div>
                      ))}
                      {projects.length === 0 && (
                        <div className="connections-project-placeholder">
                          {t("connections.noRemoteProjects")}
                        </div>
                      )}
                    </div>
                  )}
                </ConfigSectionCard>

                {editForm && (
                  <ConfigCollapsible
                    label={t("connections.advanced")}
                    open={advancedOpen}
                    onOpenChange={setAdvancedOpen}
                  >
                    <div className="connections-form-grid">
                      <ConfigField label={t("connections.user")}>
                        <ConfigInput
                          aria-label={t("connections.user")}
                          value={editForm.user}
                          onChange={(event) =>
                            setEditForm({ ...editForm, user: event.target.value })
                          }
                        />
                      </ConfigField>
                      <ConfigField label={t("connections.port")}>
                        <ConfigInput
                          aria-label={t("connections.port")}
                          inputMode="numeric"
                          value={editForm.port}
                          onChange={(event) =>
                            setEditForm({ ...editForm, port: event.target.value })
                          }
                        />
                      </ConfigField>
                      <ConfigField label={t("connections.identityFile")}>
                        <ConfigInput
                          aria-label={t("connections.identityFile")}
                          value={editForm.identityFile}
                          onChange={(event) =>
                            setEditForm({ ...editForm, identityFile: event.target.value })
                          }
                          placeholder={t("connections.identityPlaceholder")}
                        />
                      </ConfigField>
                      <ConfigField label={t("connections.remotePort")}>
                        <ConfigInput
                          aria-label={t("connections.remotePort")}
                          inputMode="numeric"
                          value={editForm.remotePort}
                          onChange={(event) =>
                            setEditForm({ ...editForm, remotePort: event.target.value })
                          }
                        />
                      </ConfigField>
                    </div>
                    <div className="connections-switch-row">
                      <span>{t("connections.autoConnect")}</span>
                      <ConfigSwitch
                        checked={editForm.enabled}
                        label={t("connections.autoConnect")}
                        onChange={(enabled) => setEditForm({ ...editForm, enabled })}
                      />
                    </div>
                    {status?.handshake?.legacy && (
                      <span className="connections-detail-subtitle">{t("connections.legacy")}</span>
                    )}
                  </ConfigCollapsible>
                )}
              </ConfigDetailStack>
            </ConfigDetail>

            <ConfigSaveBar
              visible={Boolean(editDirty)}
              status={
                error && (
                  <span className="config-status-error" role="alert">
                    {error}
                  </span>
                )
              }
            >
              {editDirty && selected && (
                <ConfigButton
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setEditForm(editFormFor(selected))}
                >
                  {t("i18n.cancel")}
                </ConfigButton>
              )}
              {editDirty && (
                <ConfigButton variant="primary" disabled={busy} onClick={() => void saveAdvanced()}>
                  {t("connections.saveSettings")}
                </ConfigButton>
              )}
            </ConfigSaveBar>

            {confirmRemove && (
              <ConfigConfirmDialog
                title={t("connections.removeConfirm", { name: selected.host })}
                description={t("connections.removeDescription")}
                cancelLabel={t("i18n.cancel")}
                confirmLabel={t("connections.removeConnection")}
                busy={busy}
                error={removeError}
                onCancel={() => setConfirmRemove(false)}
                onConfirm={() => void remove()}
              />
            )}
          </>
        )}
      </div>
    </ConfigSplitView>
  );
}
