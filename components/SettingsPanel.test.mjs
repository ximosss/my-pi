import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const panelSource = await readFile(new URL("./SettingsPanel.tsx", import.meta.url), "utf8");
const cssSource = await readFile(new URL("../app/settings.css", import.meta.url), "utf8");
const globalCssSource = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
const shellSource = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");
const sidebarSource = await readFile(new URL("./SessionSidebar.tsx", import.meta.url), "utf8");
const themeSource = await readFile(new URL("../hooks/useTheme.ts", import.meta.url), "utf8");
const themeOptionsSource = await readFile(new URL("../lib/theme.ts", import.meta.url), "utf8");
const enSource = await readFile(new URL("../lib/i18n/messages/en.ts", import.meta.url), "utf8");
const zhSource = await readFile(new URL("../lib/i18n/messages/zh-CN.ts", import.meta.url), "utf8");
const loginSource = await readFile(new URL("../app/login/page.tsx", import.meta.url), "utf8");
const connectionsSource = await readFile(
  new URL("./ConnectionsConfig.tsx", import.meta.url),
  "utf8",
);

test("selects SSH config hosts and keeps transport details secondary", () => {
  assert.match(connectionsSource, /\/api\/connections\/ssh-hosts/);
  assert.match(connectionsSource, /connections-host-option/);
  assert.match(
    connectionsSource,
    /<ConfigCollapsible\s+label=\{t\("connections\.advanced"\)\}\s+open=\{advancedOpen\}\s+onOpenChange=\{setAdvancedOpen\}\s*>/,
  );
  assert.match(connectionsSource, /<ConfigSaveBar[\s\S]*?visible=\{Boolean\(editDirty\)\}/);
  assert.match(connectionsSource, /fetchConnections\(false\)/);
  assert.doesNotMatch(connectionsSource, /connections\.open/);
  assert.doesNotMatch(connectionsSource, /Open remote My pi/);
  assert.doesNotMatch(connectionsSource, /connections-title-line/);
  assert.match(connectionsSource, /<ConfigDetailActions>[\s\S]*?\{t\("connections\.remove"\)\}/);
});

test("fills and centers the Connections layout without horizontal detail scrolling", () => {
  assert.match(panelSource, /settings-section-\$\{id\}/);
  assert.match(
    cssSource,
    /\.settings-section-connections > \.config-split-view \{[\s\S]*?height: 100%/,
  );
  assert.match(cssSource, /\.config-detail \{[\s\S]*?overflow-x: hidden;[\s\S]*?overflow-y: auto/);
  assert.match(cssSource, /\.config-empty-state \{[\s\S]*?flex: 1;[\s\S]*?place-items: center/);
});

test("opens one settings panel from the header and session Skills action", () => {
  assert.match(shellSource, /<SettingsPanel/);
  assert.match(
    shellSource,
    /onClick=\{\(\) => setSettingsSection\(getLastSettingsSection\(projectTrustCwd\)\)\}/,
  );
  assert.match(shellSource, /initialSection=\{settingsSection\}/);
  assert.match(shellSource, /translate\("common\.settings"\)/);
  assert.match(shellSource, /id="chat-session-actions"[\s\S]*?setSettingsSection\("skills"\)/);
  assert.doesNotMatch(
    shellSource,
    /setModelsConfigOpen|setSkillsConfigOpen|setAgentsConfigOpen|setPluginsConfigOpen/,
  );
});

test("keeps every requested configuration surface inside the settings panel", () => {
  for (const section of ["general", "models", "tools", "skills", "agents", "plugins"]) {
    assert.match(panelSource, new RegExp(`id: "${section}"`));
  }
  for (const component of [
    "ModelsConfig",
    "ToolsConfig",
    "SkillsConfig",
    "AgentsConfig",
    "PluginsConfig",
  ]) {
    assert.match(panelSource, new RegExp(`<${component}\\s+embedded`));
  }
});

test("restores the settings section and each list detail selection", async () => {
  assert.match(shellSource, /getLastSettingsSection\(projectTrustCwd\)/);
  assert.match(panelSource, /setLastSettingsSection\(initialSection\)/);
  assert.match(panelSource, /setLastSettingsSection\(nextSection\)/);
  for (const name of ["ModelsConfig", "SkillsConfig", "AgentsConfig", "PluginsConfig"]) {
    assert.match(
      await readFile(new URL(`./${name}.tsx`, import.meta.url), "utf8"),
      /getLastSettingsSelection/,
    );
  }
});

test("keeps visited settings sections mounted and contains nested Escape handling", async () => {
  const modelsSource = await readFile(new URL("./ModelsConfig.tsx", import.meta.url), "utf8");
  assert.match(panelSource, /mountedSections\.has\(id\)/);
  assert.match(panelSource, /hidden=\{section !== id\}/);
  assert.match(panelSource, /event\.defaultPrevented/);
  assert.match(modelsSource, /e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*onClose\(\);/);
});

test("offers five palettes and system theme selection with native radios", () => {
  for (const preference of ["light", "dark", "mist", "rose", "pine", "auto"]) {
    assert.match(themeOptionsSource, new RegExp(`id: "${preference}"`));
  }
  assert.match(panelSource, /THEME_OPTIONS\.map/);
  assert.match(panelSource, /type="radio"/);
  assert.match(panelSource, /setThemePreference\(option\.id\)/);
  assert.match(themeSource, /const setThemePreference = useCallback/);
});

test("keeps language selection in General settings", () => {
  assert.match(panelSource, /t\("common\.language"\)/);
  assert.match(panelSource, /className="settings-language-options"/);
  assert.match(panelSource, /setLocale\(plugin\.id/);
});

test("groups chat display controls together without row backgrounds", () => {
  const appearanceSection = panelSource.slice(
    panelSource.indexOf('{t("settings.appearance")}'),
    panelSource.indexOf('{t("settings.chat")}'),
  );
  const chatSection = panelSource.slice(
    panelSource.indexOf('{t("settings.chat")}'),
    panelSource.indexOf('{t("common.language")}'),
  );

  assert.doesNotMatch(appearanceSection, /settings-chat-content/);
  assert.match(chatSection, /className="settings-chat-options"/);
  assert.equal((chatSection.match(/className="settings-chat-option(?: |")/g) ?? []).length, 4);
  assert.equal((chatSection.match(/<ConfigSwitch/g) ?? []).length, 2);
  for (const key of [
    "thinkingExpandedDefault",
    "chatContentWidth",
    "chatContentFontSize",
    "quoteSelection",
  ]) {
    assert.match(chatSection, new RegExp(`t\\("settings\\.${key}"\\)`));
  }
  assert.doesNotMatch(panelSource, /ThinkingIcon|settings-thinking-/);
  const chatOptionStyles = cssSource.match(/\.settings-chat-option \{[\s\S]*?\}/)?.[0] ?? "";
  assert.match(chatOptionStyles, /font-size: 12px/);
  assert.doesNotMatch(chatOptionStyles, /background/);
});

test("orders General settings in responsive horizontal bands", () => {
  assert.match(cssSource, /\.settings-section-general \{[\s\S]*?overflow-y: auto/);
  assert.match(cssSource, /\.settings-general \{[^}]*min-height: 100%[^}]*margin-inline: auto/);
  assert.match(cssSource, /\.settings-general-flow \{[^}]*display: grid/);
  assert.match(
    cssSource,
    /@media \(max-width: 760px\) \{\s*\.settings-general-section \{\s*grid-template-columns: minmax\(0, 1fr\)/,
  );
  assert.match(
    panelSource,
    /settings-general-flow"[\s\S]*?settings\.appearance[\s\S]*?settings\.chat[\s\S]*?common\.language[\s\S]*?settings\.pushPermission[\s\S]*?settings\.about/,
  );
});

test("keeps General free of divider rows", () => {
  assert.match(panelSource, /className="settings-sidebar"/);
  assert.match(
    cssSource,
    /\.settings-sidebar \{[\s\S]*?display: flex;[\s\S]*?flex-direction: column;[\s\S]*?width: 236px/,
  );
  assert.doesNotMatch(panelSource, /sections\.find\(\(item\) => item\.id === section\)/);
  assert.doesNotMatch(panelSource, /<section style=\{\{[^}]*borderBottom/);
  assert.doesNotMatch(panelSource, /borderLeft: index > 0/);
});

test("uses a grouped vertical waterfall sidebar on desktop and a compact section picker on mobile", () => {
  assert.match(panelSource, /className="settings-mobile-section-picker"/);
  assert.match(panelSource, /className="settings-back-button"/);
  assert.match(panelSource, /className="settings-sidebar-search"/);
  assert.match(panelSource, /className="settings-sidebar-nav"/);
  assert.match(panelSource, /className="settings-nav-group"/);
  assert.match(panelSource, /className="settings-nav-group-label"/);
  assert.match(panelSource, /className="settings-nav-item"/);
  assert.match(cssSource, /\.settings-dialog-surface \{[\s\S]*?flex-direction: row/);
  assert.match(cssSource, /\.settings-sidebar-nav \{[\s\S]*?flex-direction: column/);
  assert.match(
    cssSource,
    /\.settings-nav-item \{[\s\S]*?display: flex;[\s\S]*?align-items: center;[\s\S]*?width: 100%/,
  );
  assert.match(cssSource, /\.settings-section-icon \{[\s\S]*?flex-shrink: 0/);
  assert.doesNotMatch(cssSource, /\.config-sidebar-item\[aria-current="page"\]::before/);
  assert.doesNotMatch(cssSource, /box-shadow: 0 0 0 1px var\(--accent\)/);
  assert.match(cssSource, /\.settings-nav-item:focus-visible:not\(\[aria-current="page"\]\)/);
  assert.match(
    cssSource,
    /\.settings-nav-item:focus-visible\[aria-current="page"\][\s\S]*?outline: none/,
  );
  assert.match(
    cssSource,
    /@media \(max-width: 640px\)[\s\S]*?\.settings-sidebar-search,\s*\.settings-sidebar-nav \{[\s\S]*?display: none/,
  );
  assert.match(
    cssSource,
    /@media \(max-width: 640px\)[\s\S]*?\.settings-mobile-section-picker \{[\s\S]*?display: block/,
  );
  assert.doesNotMatch(panelSource, /width: isMobile \? "100%" : 188/);
  assert.match(panelSource, /<main className="settings-dialog-main">/);
  assert.doesNotMatch(panelSource, /<style>/);
  assert.doesNotMatch(panelSource, /style=\{\{/);
});

test("labels agent profiles as sub-agents", () => {
  assert.match(enSource, /"common\.agents": "Sub-agents"/);
  assert.match(enSource, /"agents\.new": "New sub-agent"/);
  assert.match(zhSource, /"common\.agents": "子代理"/);
  assert.match(zhSource, /"agents\.new": "新建子代理"/);
});

test("shares modern line icons across Settings and the project sidebar", () => {
  assert.match(panelSource, /general: "settings",\s*connections: "server",\s*models: "model"/);
  assert.match(
    panelSource,
    /tools: "tool",\s*skills: "skill",\s*agents: "agent",\s*plugins: "plugin"/,
  );
  assert.match(panelSource, /return\s*\(?\s*<UiIcon\s+name=\{icons\[section\]\}/);
  assert.match(sidebarSource, /<UiIcon\s+name=\{project\.remote \? "server" : "folder"\}/);
  assert.match(sidebarSource, /<UiIcon name="agent"/);
});
test("keeps password authentication to one login field and one settings action", () => {
  assert.equal((loginSource.match(/type="password"/g) ?? []).length, 1);
  assert.doesNotMatch(loginSource, /type="(?:text|email)"/);
  assert.match(loginSource, /autoComplete="current-password"/);
  assert.match(loginSource, /!destination\.startsWith\("\/\/"\)/);
  assert.match(panelSource, /fetch\("\/api\/web-auth", \{ method: "DELETE" \}\)/);
  assert.match(panelSource, /t\("auth\.logOut"\)/);
  assert.match(
    loginSource,
    /className="web-login-composer"[\s\S]*?type="password"[\s\S]*?<button type="submit"/,
  );
  assert.match(
    globalCssSource,
    /\.web-login-composer \{[\s\S]*?display: flex;[\s\S]*?border-radius: 14px/,
  );
});
