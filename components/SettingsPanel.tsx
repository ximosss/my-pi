"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useTheme } from "@/hooks/useTheme";
import { THEME_OPTIONS } from "@/lib/theme";
import { ThemeIcon } from "./ThemeIcon";
import {
  CHAT_CONTENT_WIDTH_DEFAULT,
  CHAT_CONTENT_WIDTH_MAX,
  CHAT_CONTENT_WIDTH_MIN,
  CHAT_CONTENT_FONT_SIZE_DEFAULT,
  CHAT_CONTENT_FONT_SIZE_MAX,
  CHAT_CONTENT_FONT_SIZE_MIN,
  useChatAppearance,
} from "@/hooks/useChatAppearance";
import { sendAgentCommand } from "@/lib/agent-client";
import type { ShellToolSettingsResponse } from "@/lib/api-types";
import { setLastSettingsSection, type SettingsSection } from "@/lib/settings-navigation";
import {
  isThinkingExpandedByDefault,
  setThinkingExpandedByDefault,
} from "@/lib/thinking-expansion-preference";
import { ModelsConfig } from "./ModelsConfig";
import { setupPushSubscription } from "@/lib/push-client";
import { SkillsConfig } from "./SkillsConfig";
import { ToolsConfig } from "./ToolsConfig";
import { AgentsConfig } from "./AgentsConfig";
import { PluginsConfig } from "./PluginsConfig";
import { ConnectionsConfig } from "./ConnectionsConfig";
import { ScheduledPanel } from "./ScheduledPanel";
import { ConfigButton, ConfigSelect, ConfigSwitch } from "./SettingsUi";

import type { AppUpdateResponse } from "@/lib/api-types";
import { AppWordmark } from "./AppWordmark";
import { UiIcon } from "./UiIcon";

interface Props {
  cwd: string | null;
  sessionId: string | null;
  initialSection: SettingsSection;
  onClose: () => void;
  onSessionReloaded: () => void;
  onOpenSession: (sessionId: string) => void;
  quoteSelectionEnabled: boolean;
  onQuoteSelectionChange: (enabled: boolean) => void;
}

function AppUpdateLink({ label }: { label: (version: string) => string }) {
  const [update, setUpdate] = useState<AppUpdateResponse | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/app-update", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return null;
        return response.json() as Promise<AppUpdateResponse>;
      })
      .then((result) => {
        if (result?.updateAvailable && result.latestVersion && result.releaseUrl) {
          setUpdate(result);
        }
      })
      .catch(() => {
        // Update checks are best-effort and must not interrupt a new session.
      });
    return () => controller.abort();
  }, []);

  if (!update) return null;
  const accessibleLabel = label(update.latestVersion);

  return (
    <a
      href={update.releaseUrl}
      target="_blank"
      rel="noopener noreferrer"
      title={accessibleLabel}
      aria-label={accessibleLabel}
      className="settings-update-link"
    >
      <span>v{update.latestVersion}</span>
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M7 17 17 7" />
        <path d="M7 7h10v10" />
      </svg>
    </a>
  );
}

export function SettingsSectionIcon({
  section,
  size = 16,
  strokeWidth = 1.8,
}: {
  section: SettingsSection;
  size?: number;
  strokeWidth?: number;
}) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "settings-section-icon",
  };

  if (section === "scheduled")
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    );
  const icons = {
    general: "settings",
    connections: "server",
    models: "model",
    tools: "tool",
    skills: "skill",
    agents: "agent",
    plugins: "plugin",
  } as const;
  return (
    <UiIcon
      name={icons[section]}
      size={size}
      strokeWidth={strokeWidth}
      className="settings-section-icon"
    />
  );
}

function GeneralSettings({
  sessionId,
  onSessionReloaded,
  quoteSelectionEnabled,
  onQuoteSelectionChange,
}: Pick<
  Props,
  "sessionId" | "onSessionReloaded" | "quoteSelectionEnabled" | "onQuoteSelectionChange"
>) {
  const { locale, setLocale, supportedLocales, t } = useI18n();
  const { preference, setThemePreference } = useTheme();
  const {
    width: chatContentWidth,
    setWidth: setChatContentWidth,
    fontSize,
    setFontSize,
  } = useChatAppearance();
  const [shellSettings, setShellSettings] = useState<ShellToolSettingsResponse | null>(null);
  const [shellSaving, setShellSaving] = useState(false);
  const [shellError, setShellError] = useState<string | null>(null);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  const [pushRegistering, setPushRegistering] = useState(false);
  const [pushStatus, setPushStatus] = useState<{ kind: "ok" | "error"; message: string } | null>(
    null,
  );
  const [webAuthEnabled, setWebAuthEnabled] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");

  useEffect(() => {
    setThinkingExpanded(isThinkingExpandedByDefault());
    void fetch("/api/web-auth")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { enabled?: boolean } | null) => setWebAuthEnabled(data?.enabled === true))
      .catch(() => {});
  }, []);

  const logOut = async () => {
    setLoggingOut(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/web-auth", { method: "DELETE" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      window.location.replace("/login");
    } catch {
      setLogoutError(t("auth.logoutFailed"));
    } finally {
      setLoggingOut(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/tools/settings")
      .then(async (response) => {
        const data = (await response.json()) as ShellToolSettingsResponse & { error?: string };
        if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
        if (!cancelled) setShellSettings(data);
      })
      .catch((cause) => {
        if (!cancelled) setShellError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const togglePowerShell = async (enabled: boolean) => {
    setShellSaving(true);
    setShellError(null);
    try {
      const response = await fetch("/api/tools/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = (await response.json()) as ShellToolSettingsResponse & { error?: string };
      if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
      setShellSettings(data);
      if (sessionId) {
        await sendAgentCommand(sessionId, { type: "reload" });
        onSessionReloaded();
      }
    } catch (cause) {
      setShellError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setShellSaving(false);
    }
  };

  const registerPush = async () => {
    if (pushRegistering) return;
    setPushRegistering(true);
    setPushStatus(null);
    try {
      if (typeof window === "undefined" || !("Notification" in window)) {
        throw new Error("unsupported or not permitted");
      }
      const permission =
        Notification.permission === "default"
          ? await Notification.requestPermission()
          : Notification.permission;
      if (permission !== "granted") throw new Error("unsupported or not permitted");
      const ok = await setupPushSubscription(locale);
      if (!ok) throw new Error("unsupported or not permitted");
      setPushStatus({ kind: "ok", message: t("settings.pushRegistered") });
    } catch (cause) {
      setPushStatus({
        kind: "error",
        message: `${t("settings.pushRegisterFailed")} ${cause instanceof Error ? cause.message : String(cause)}`,
      });
    } finally {
      setPushRegistering(false);
    }
  };

  return (
    <div className="settings-general">
      <h2 className="settings-general-title">{t("settings.general")}</h2>

      <div className="settings-general-flow">
        <section className="settings-general-section">
          <h3 className="settings-general-heading">{t("settings.appearance")}</h3>
          <div
            role="radiogroup"
            aria-label={t("settings.appearance")}
            className="settings-theme-options"
          >
            {THEME_OPTIONS.map((option) => {
              const selected = preference === option.id;
              return (
                <label key={option.id} className="settings-theme-option">
                  <input
                    type="radio"
                    name="theme"
                    value={option.id}
                    checked={selected}
                    onChange={() => setThemePreference(option.id)}
                    className="sr-only"
                  />
                  <span
                    className="settings-theme-swatch"
                    data-swatch={option.id}
                    aria-hidden="true"
                  >
                    <span className="settings-theme-swatch-sidebar" />
                    <span className="settings-theme-swatch-canvas">
                      <span className="settings-theme-swatch-accent" />
                    </span>
                  </span>
                  <span className="settings-theme-option-meta">
                    <ThemeIcon preference={option.id} />
                    <span className="settings-theme-option-label">{t(option.label)}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </section>

        <section className="settings-general-section">
          <h3 className="settings-general-heading">{t("settings.chat")}</h3>
          <div className="settings-chat-options">
            <div className="settings-chat-option settings-chat-switch-option">
              <span>{t("settings.thinkingExpandedDefault")}</span>
              <ConfigSwitch
                checked={thinkingExpanded}
                label={t("settings.thinkingExpandedDefault")}
                onChange={(enabled) => {
                  setThinkingExpandedByDefault(enabled);
                  setThinkingExpanded(enabled);
                }}
              />
            </div>
            <div className="settings-chat-option settings-chat-range-option">
              <div className="settings-chat-range-header">
                <label htmlFor="settings-chat-content-width">
                  {t("settings.chatContentWidth")}
                </label>
                <output htmlFor="settings-chat-content-width">{chatContentWidth}px</output>
                <ConfigButton
                  variant="ghost"
                  size="small"
                  className="settings-chat-reset"
                  title={t("settings.resetChatContentWidth")}
                  aria-label={t("settings.resetChatContentWidth")}
                  disabled={chatContentWidth === CHAT_CONTENT_WIDTH_DEFAULT}
                  onClick={() => setChatContentWidth(CHAT_CONTENT_WIDTH_DEFAULT)}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" />
                  </svg>
                </ConfigButton>
              </div>
              <input
                id="settings-chat-content-width"
                type="range"
                min={CHAT_CONTENT_WIDTH_MIN}
                max={CHAT_CONTENT_WIDTH_MAX}
                step={10}
                value={chatContentWidth}
                onChange={(event) => setChatContentWidth(Number(event.target.value))}
              />
            </div>
            <div className="settings-chat-option settings-chat-range-option">
              <div className="settings-chat-range-header">
                <label htmlFor="settings-chat-content-font-size">
                  {t("settings.chatContentFontSize")}
                </label>
                <output htmlFor="settings-chat-content-font-size">{fontSize}px</output>
                <ConfigButton
                  variant="ghost"
                  size="small"
                  className="settings-chat-reset"
                  title={t("settings.resetChatContentFontSize")}
                  aria-label={t("settings.resetChatContentFontSize")}
                  disabled={fontSize === CHAT_CONTENT_FONT_SIZE_DEFAULT}
                  onClick={() => setFontSize(CHAT_CONTENT_FONT_SIZE_DEFAULT)}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" />
                  </svg>
                </ConfigButton>
              </div>
              <input
                id="settings-chat-content-font-size"
                type="range"
                min={CHAT_CONTENT_FONT_SIZE_MIN}
                max={CHAT_CONTENT_FONT_SIZE_MAX}
                step={1}
                value={fontSize}
                onChange={(event) => setFontSize(Number(event.target.value))}
              />
            </div>
            <div className="settings-chat-option settings-chat-switch-option">
              <span>{t("settings.quoteSelection")}</span>
              <ConfigSwitch
                checked={quoteSelectionEnabled}
                label={t("settings.quoteSelection")}
                onChange={onQuoteSelectionChange}
              />
            </div>
          </div>
        </section>

        <section className="settings-general-section">
          <h3 className="settings-general-heading">{t("common.language")}</h3>
          <div
            role="radiogroup"
            aria-label={t("common.language")}
            className="settings-language-options"
          >
            {supportedLocales.map((plugin) => {
              const selected = locale === plugin.id;
              return (
                <button
                  key={plugin.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setLocale(plugin.id as typeof locale)}
                  className="settings-language-option"
                >
                  <span className="settings-language-radio">
                    {selected && <span className="settings-language-radio-dot" />}
                  </span>
                  <span className="settings-language-label">{plugin.label}</span>
                  <span className="settings-language-code">{plugin.id}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="settings-general-section">
          <div>
            <h3 className="settings-general-heading">{t("settings.pushPermission")}</h3>
            <p className="settings-general-description">
              {t("settings.pushPermissionDescription")}
            </p>
          </div>
          <div className="settings-band-action">
            <ConfigButton
              variant="secondary"
              size="small"
              disabled={pushRegistering}
              onClick={() => void registerPush()}
            >
              {pushRegistering ? t("settings.pushRegisterLoading") : t("settings.pushRegister")}
            </ConfigButton>
            {pushStatus && (
              <p
                role="status"
                className={
                  pushStatus.kind === "ok" ? "settings-general-success" : "settings-general-error"
                }
              >
                {pushStatus.message}
              </p>
            )}
          </div>
        </section>

        {webAuthEnabled && (
          <section className="settings-general-section">
            <h3 className="settings-general-heading">{t("settings.account")}</h3>
            <div>
              <ConfigButton variant="secondary" disabled={loggingOut} onClick={() => void logOut()}>
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M10 17l5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                </svg>
                {loggingOut ? t("auth.loggingOut") : t("auth.logOut")}
              </ConfigButton>
              {logoutError && (
                <p role="alert" className="settings-general-error">
                  {logoutError}
                </p>
              )}
            </div>
          </section>
        )}
        {shellSettings?.isWindows && (
          <section className="settings-general-section">
            <div>
              <h3 className="settings-general-heading">{t("settings.shellTool")}</h3>
              <p className="settings-general-description">{t("settings.shellToolDescription")}</p>
            </div>
            <div>
              <div className="settings-shell-option">
                <span>{t("settings.usePowerShell")}</span>
                <ConfigSwitch
                  checked={shellSettings.powerShellEnabled}
                  loading={shellSaving}
                  label={t("settings.usePowerShell")}
                  onChange={(enabled) => void togglePowerShell(enabled)}
                />
              </div>
              {shellError && (
                <p role="alert" className="settings-general-error">
                  {shellError}
                </p>
              )}
            </div>
          </section>
        )}

        <section className="settings-general-section">
          <h3 className="settings-general-heading">{t("settings.about")}</h3>
          <div className="settings-about">
            <AppWordmark />
            <span>
              Web <code>v{process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0"}</code>
            </span>
            <span>
              Pi <code>v{process.env.NEXT_PUBLIC_PI_VERSION ?? "0.0.0"}</code>
            </span>
            <AppUpdateLink label={(version) => t("appUpdate.releaseNotes", { version })} />
          </div>
        </section>
      </div>
    </div>
  );
}

export function SettingsPanel({
  cwd,
  sessionId,
  initialSection,
  onClose,
  onSessionReloaded,
  onOpenSession,
  quoteSelectionEnabled,
  onQuoteSelectionChange,
}: Props) {
  const { t } = useI18n();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [navQuery, setNavQuery] = useState("");
  const [mountedSections, setMountedSections] = useState<ReadonlySet<SettingsSection>>(
    () => new Set([section]),
  );
  const sectionGroups: {
    id: "app" | "workspace";
    label: string;
    items: { id: SettingsSection; label: string; requiresProject: boolean }[];
  }[] = [
    {
      id: "app",
      label: t("settings.groupApp"),
      items: [
        { id: "general", label: t("settings.general"), requiresProject: false },
        { id: "models", label: t("common.models"), requiresProject: false },
        { id: "connections", label: t("connections.title"), requiresProject: false },
        { id: "scheduled", label: t("scheduled.title"), requiresProject: false },
      ],
    },
    {
      id: "workspace",
      label: t("settings.groupWorkspace"),
      items: [
        { id: "tools", label: t("common.tools"), requiresProject: true },
        { id: "skills", label: t("common.skills"), requiresProject: true },
        { id: "agents", label: t("common.agents"), requiresProject: true },
        { id: "plugins", label: t("common.plugins"), requiresProject: true },
      ],
    },
  ];
  const sections = sectionGroups.flatMap((group) => group.items);
  const normalizedNavQuery = navQuery.trim().toLowerCase();
  const visibleGroups = sectionGroups
    .map((group) => ({
      ...group,
      items: normalizedNavQuery
        ? group.items.filter(
            (item) =>
              item.label.toLowerCase().includes(normalizedNavQuery) ||
              item.id.toLowerCase().includes(normalizedNavQuery) ||
              group.label.toLowerCase().includes(normalizedNavQuery),
          )
        : group.items,
    }))
    .filter((group) => group.items.length > 0);

  useEffect(() => setLastSettingsSection(initialSection), [initialSection]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (
      cwd ||
      (section !== "tools" && section !== "skills" && section !== "agents" && section !== "plugins")
    )
      return;
    setSection("general");
    setMountedSections((current) => new Set(current).add("general"));
    setLastSettingsSection("general");
  }, [cwd, section]);

  const activateSection = (nextSection: SettingsSection) => {
    setMountedSections((current) => new Set(current).add(nextSection));
    setSection(nextSection);
    setLastSettingsSection(nextSection);
  };

  const sectionHost = (id: SettingsSection, content: ReactNode) =>
    mountedSections.has(id) ? (
      <div
        key={id}
        hidden={section !== id}
        className={`settings-section-host settings-section-${id}`}
      >
        {content}
      </div>
    ) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("settings.title")}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="settings-dialog-backdrop"
    >
      <div className="settings-dialog-surface">
        <aside className="settings-sidebar">
          <div className="settings-sidebar-top">
            <button
              type="button"
              onClick={onClose}
              title={t("i18n.close")}
              aria-label={t("settings.backToApp")}
              className="settings-back-button"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="settings-back-icon"
              >
                <path d="M19 12H5" />
                <path d="m12 19-7-7 7-7" />
              </svg>
              <span>{t("settings.backToApp")}</span>
            </button>
            <ConfigSelect
              label={t("settings.title")}
              value={section}
              onChange={(value) => activateSection(value as SettingsSection)}
              className="settings-mobile-section-picker"
              options={sections.map(({ id, label, requiresProject }) => ({
                value: id,
                label,
                disabled: requiresProject && !cwd,
              }))}
            />
          </div>

          <div className="settings-sidebar-search">
            <UiIcon name="search" size={14} className="settings-sidebar-search-icon" />
            <input
              type="search"
              value={navQuery}
              onChange={(event) => setNavQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && navQuery) {
                  event.preventDefault();
                  event.stopPropagation();
                  setNavQuery("");
                }
              }}
              placeholder={t("settings.searchPlaceholder")}
              aria-label={t("settings.searchPlaceholder")}
              className="settings-sidebar-search-input"
            />
          </div>

          <nav aria-label={t("settings.title")} className="settings-sidebar-nav">
            {visibleGroups.length > 0 ? (
              visibleGroups.map((group) => (
                <div key={group.id} className="settings-nav-group">
                  <div className="settings-nav-group-label">{group.label}</div>
                  <div className="settings-nav-group-list">
                    {group.items.map((item) => {
                      const selected = section === item.id;
                      const disabled = item.requiresProject && !cwd;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="settings-nav-item"
                          disabled={disabled}
                          title={disabled ? t("settings.projectRequired") : item.label}
                          aria-current={selected ? "page" : undefined}
                          onClick={() => activateSection(item.id)}
                        >
                          <SettingsSectionIcon section={item.id} size={16} strokeWidth={1.75} />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            ) : (
              <div className="settings-nav-empty">{t("settings.noMatchingSections")}</div>
            )}
          </nav>
        </aside>

        <main className="settings-dialog-main">
          {sectionHost(
            "general",
            <GeneralSettings
              sessionId={sessionId}
              onSessionReloaded={onSessionReloaded}
              quoteSelectionEnabled={quoteSelectionEnabled}
              onQuoteSelectionChange={onQuoteSelectionChange}
            />,
          )}
          {sectionHost("connections", <ConnectionsConfig />)}
          {sectionHost("models", <ModelsConfig embedded onClose={onClose} />)}
          {sectionHost(
            "scheduled",
            <ScheduledPanel embedded onClose={onClose} onOpenSession={onOpenSession} />,
          )}
          {cwd &&
            sectionHost(
              "tools",
              <ToolsConfig
                embedded
                key={cwd}
                cwd={cwd}
                sessionId={sessionId}
                onClose={onClose}
                onReloaded={onSessionReloaded}
              />,
            )}
          {cwd &&
            sectionHost("skills", <SkillsConfig embedded key={cwd} cwd={cwd} onClose={onClose} />)}
          {cwd &&
            sectionHost(
              "agents",
              <AgentsConfig
                embedded
                key={cwd}
                cwd={cwd}
                sessionId={sessionId}
                onClose={onClose}
                onReloaded={onSessionReloaded}
              />,
            )}
          {cwd &&
            sectionHost(
              "plugins",
              <PluginsConfig
                embedded
                key={cwd}
                cwd={cwd}
                sessionId={sessionId}
                onClose={onClose}
                onReloaded={onSessionReloaded}
              />,
            )}
        </main>
      </div>
    </div>
  );
}
