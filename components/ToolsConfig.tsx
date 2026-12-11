"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { sendAgentCommand } from "@/lib/agent-client";
import type { ToolCatalogEntry, ToolsResponse } from "@/lib/api-types";
import { getLastSettingsSelection, setLastSettingsSelection } from "@/lib/settings-navigation";
import { getToolParameterFields } from "./ToolDefinitionsPanel";
import { ToolGroupToggle } from "./ToolGroupToggle";
import {
  ConfigBanner,
  ConfigButton,
  ConfigDetail,
  ConfigDetailHeader,
  ConfigDetailHeaderInfo,
  ConfigDetailStack,
  ConfigDetailTitle,
  ConfigEmptyState,
  ConfigPanelShell,
  ConfigSaveBar,
  ConfigSelect,
  ConfigSidebar,
  ConfigSidebarGroupLabel,
  ConfigSidebarHeader,
  ConfigSidebarItem,
  ConfigSidebarList,
  ConfigSidebarText,
  ConfigSplitView,
  ConfigStatusDot,
  ConfigSwitch,
} from "./SettingsUi";

function shortenPath(p: string): string {
  return p.replace(/^\/(?:Users|home)\/[^/]+/, "~");
}

function formatApproxTokens(chars: number): string {
  const tokens = Math.max(1, Math.round(chars / 4));
  if (tokens >= 1000) return `~${(tokens / 1000).toFixed(1)}k tok`;
  return `~${tokens} tok`;
}

interface Props {
  cwd: string;
  sessionId?: string | null;
  onClose: () => void;
  onReloaded?: () => void;
  embedded?: boolean;
}

export function ToolsConfig({ cwd, sessionId, onClose, onReloaded, embedded = false }: Props) {
  const { t } = useI18n();
  const [catalog, setCatalog] = useState<ToolsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [selectedName, setSelectedName] = useState<string | null>(() =>
    getLastSettingsSelection("tools", cwd),
  );

  const loadTools = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/tools?cwd=${encodeURIComponent(cwd)}`, {
        cache: "no-store",
      });
      const data = (await response.json()) as ToolsResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      setCatalog(data);
      setSelectedName((current) => {
        if (current && data.tools.some((tool) => tool.name === current)) return current;
        return data.tools[0]?.name ?? null;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    void loadTools();
  }, [loadTools]);

  useEffect(() => {
    if (selectedName) setLastSettingsSelection("tools", selectedName, cwd);
  }, [cwd, selectedName]);

  const groups = useMemo(() => {
    if (!catalog) return [];
    const byGroup = new Map<
      string,
      { id: string; label: string; isBuiltIn: boolean; tools: ToolCatalogEntry[] }
    >();
    for (const tool of catalog.tools) {
      const existing = byGroup.get(tool.sourceGroupId);
      if (existing) existing.tools.push(tool);
      else
        byGroup.set(tool.sourceGroupId, {
          id: tool.sourceGroupId,
          label: tool.sourceGroup,
          isBuiltIn: tool.isBuiltIn,
          tools: [tool],
        });
    }
    return [...byGroup.values()].sort((a, b) => {
      if (a.isBuiltIn !== b.isBuiltIn) return a.isBuiltIn ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
  }, [catalog]);

  const selectedTool = useMemo(
    () => catalog?.tools.find((tool) => tool.name === selectedName) ?? catalog?.tools[0] ?? null,
    [catalog, selectedName],
  );

  const effectiveEnabledCount = useMemo(
    () => catalog?.tools.filter((tool) => tool.policy.effectiveEnabled).length ?? 0,
    [catalog],
  );

  const effectiveSchemaChars = useMemo(
    () =>
      catalog?.tools
        .filter((tool) => tool.policy.effectiveEnabled)
        .reduce((sum, tool) => sum + tool.schemaChars, 0) ?? 0,
    [catalog],
  );

  const patchPolicy = async (payload: Record<string, unknown>) => {
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch("/api/tools", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd, ...payload }),
      });
      const data = (await response.json()) as {
        catalog?: ToolsResponse;
        reloadRequired?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      if (data.catalog) setCatalog(data.catalog);
      else await loadTools();
      if (data.reloadRequired) setReloadRequired(true);
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  const handleReloadSession = async () => {
    if (!sessionId) return;
    setReloading(true);
    try {
      await sendAgentCommand(sessionId, { type: "reload" });
      setReloadRequired(false);
      onReloaded?.();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setReloading(false);
    }
  };

  const fields = selectedTool ? getToolParameterFields(selectedTool.parameters) : [];

  return (
    <ConfigPanelShell embedded={embedded} title={t("common.tools")} onClose={onClose}>
      {reloadRequired && (
        <ConfigBanner
          tone="info"
          action={
            sessionId ? (
              <ConfigButton
                size="small"
                variant="primary"
                disabled={reloading}
                onClick={() => void handleReloadSession()}
              >
                {reloading ? t("i18n.reloading") : t("i18n.reloadSession")}
              </ConfigButton>
            ) : undefined
          }
        >
          <span>{t("tools.policy.reloadNotice")}</span>
        </ConfigBanner>
      )}
      {error && <ConfigBanner tone="danger">{error}</ConfigBanner>}
      {catalog && !catalog.projectResourcesLoaded && (
        <ConfigBanner tone="info">{t("tools.policy.projectUntrusted")}</ConfigBanner>
      )}

      <div className="tools-config-global-bar">
        <div className="config-setting-copy">
          <strong>{t("tools.policy.defaultPluginEnabled")}</strong>
          <small>{t("tools.policy.defaultPluginEnabledDescription")}</small>
        </div>
        <div className="tools-config-global-meta">
          {catalog && (
            <span className="tools-config-summary-pill">
              {t("tools.activeCount", {
                active: effectiveEnabledCount,
                total: catalog.tools.length,
              })}
              {" · "}
              {formatApproxTokens(effectiveSchemaChars)}
            </span>
          )}
          <ConfigSwitch
            checked={catalog?.defaultPluginEnabled ?? false}
            loading={saving}
            label={t("tools.policy.defaultPluginEnabled")}
            onChange={(checked) => void patchPolicy({ defaultPluginEnabled: checked })}
          />
        </div>
      </div>

      <ConfigSplitView>
        <ConfigSidebar>
          <ConfigSidebarHeader title={t("common.tools")} />
          <ConfigSidebarList>
            {loading && !catalog ? (
              <ConfigEmptyState>{t("tools.loading")}</ConfigEmptyState>
            ) : groups.length === 0 ? (
              <ConfigEmptyState>{t("tools.noTools")}</ConfigEmptyState>
            ) : (
              groups.map((group) => {
                const groupLabel = group.isBuiltIn ? t("tools.builtInGroup") : group.label;
                const activeCount = group.tools.filter(
                  (tool) => tool.policy.effectiveEnabled,
                ).length;
                const allEnabled = activeCount === group.tools.length;
                return (
                  <div key={group.id}>
                    <div className="tools-config-group-row">
                      <ConfigSidebarGroupLabel>{groupLabel}</ConfigSidebarGroupLabel>
                      <ToolGroupToggle
                        activeCount={activeCount}
                        totalCount={group.tools.length}
                        groupLabel={groupLabel}
                        actionLabel={allEnabled ? t("tools.turnOff") : t("tools.turnOn")}
                        disabled={saving}
                        onToggle={() => {
                          void patchPolicy({
                            toolNames: group.tools.map((tool) => tool.name),
                            scope: "project",
                            enabled: !allEnabled,
                          });
                        }}
                      />
                    </div>
                    {group.tools.map((tool) => {
                      const selected = tool.name === selectedTool?.name;
                      return (
                        <ConfigSidebarItem
                          key={tool.name}
                          active={selected}
                          onClick={() => setSelectedName(tool.name)}
                        >
                          <ConfigStatusDot active={tool.policy.effectiveEnabled} />
                          <ConfigSidebarText>{tool.name}</ConfigSidebarText>
                          <span className="tool-definitions-tokens">
                            {formatApproxTokens(tool.schemaChars)}
                          </span>
                        </ConfigSidebarItem>
                      );
                    })}
                  </div>
                );
              })
            )}
          </ConfigSidebarList>
        </ConfigSidebar>

        <ConfigDetail>
          {selectedTool && catalog ? (
            <ConfigDetailStack>
              <ConfigDetailHeader>
                <ConfigDetailHeaderInfo>
                  <div className="config-entity-identity">
                    <ConfigDetailTitle>{selectedTool.name}</ConfigDetailTitle>
                    <span
                      className={`config-entity-status ${selectedTool.policy.effectiveEnabled ? "is-enabled" : "is-disabled"}`}
                    >
                      {t(
                        selectedTool.policy.projectOverride === "inherit"
                          ? selectedTool.policy.effectiveEnabled
                            ? "skills.policy.inheritedOn"
                            : "skills.policy.inheritedOff"
                          : selectedTool.policy.effectiveEnabled
                            ? "skills.policy.projectOn"
                            : "skills.policy.projectOff",
                      )}
                    </span>
                  </div>
                  <div className="tools-config-meta-row">
                    <span>
                      {selectedTool.isBuiltIn ? t("tools.builtInGroup") : selectedTool.sourceGroup}
                    </span>
                    <span>·</span>
                    <span>{formatApproxTokens(selectedTool.schemaChars)}</span>
                  </div>
                </ConfigDetailHeaderInfo>
              </ConfigDetailHeader>

              {selectedTool.description && (
                <p className="skill-description">{selectedTool.description}</p>
              )}

              <div className="config-setting-rows">
                <div className="config-setting-row">
                  <div className="config-setting-copy">
                    <strong>{t("skills.policy.globalDefault")}</strong>
                    <small>{t("tools.policy.globalDefaultDescription")}</small>
                  </div>
                  <ConfigSwitch
                    checked={selectedTool.policy.globalEnabled}
                    loading={saving}
                    label={t("skills.policy.globalEnabled")}
                    onChange={(checked) =>
                      void patchPolicy({
                        toolName: selectedTool.name,
                        scope: "global",
                        enabled: checked,
                      })
                    }
                  />
                </div>
                <div className="config-setting-row">
                  <div className="config-setting-copy">
                    <strong>{t("skills.policy.projectScope")}</strong>
                    <small title={catalog.projectRoot}>{shortenPath(catalog.projectRoot)}</small>
                  </div>
                  <ConfigSelect
                    value={selectedTool.policy.projectOverride}
                    disabled={saving}
                    label={t("skills.policy.projectOverride")}
                    options={[
                      { value: "inherit", label: t("skills.policy.inherit") },
                      { value: "enabled", label: t("skills.policy.enabled") },
                      { value: "disabled", label: t("skills.policy.disabled") },
                    ]}
                    onChange={(value) =>
                      void patchPolicy({
                        toolName: selectedTool.name,
                        scope: "project",
                        enabled: value === "inherit" ? "inherit" : value === "enabled",
                      })
                    }
                  />
                </div>
              </div>

              {saveError && (
                <span className="config-status-error" role="alert">
                  {saveError}
                </span>
              )}

              {fields.length > 0 && (
                <div className="tools-config-schema">
                  <div className="tools-config-schema-heading">
                    <span>{t("tools.parameters")}</span>
                    <span>{t("tools.parameterCount", { count: fields.length })}</span>
                  </div>
                  <div className="tools-config-schema-list">
                    {fields.map((field) => (
                      <div key={field.name} className="tools-config-schema-row">
                        <div className="tools-config-schema-name">
                          <code>{field.name}</code>
                          <span className={field.required ? "is-required" : undefined}>
                            {t(field.required ? "tools.required" : "tools.optional")}
                          </span>
                        </div>
                        <div className="tools-config-schema-desc">
                          <code>{field.type}</code>
                          {field.description && <p>{field.description}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </ConfigDetailStack>
          ) : (
            <ConfigEmptyState>{loading ? t("tools.loading") : t("tools.noTools")}</ConfigEmptyState>
          )}
        </ConfigDetail>
      </ConfigSplitView>

      {!embedded && (
        <ConfigSaveBar>
          <ConfigButton onClick={onClose}>{t("i18n.close")}</ConfigButton>
        </ConfigSaveBar>
      )}
    </ConfigPanelShell>
  );
}
