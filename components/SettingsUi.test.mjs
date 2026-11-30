import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const templateSource = await readFile(new URL("./SettingsUi.tsx", import.meta.url), "utf8");
const cssSource = await readFile(new URL("../app/settings.css", import.meta.url), "utf8");
const globalCssSource = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
const layoutSource = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
const enSource = await readFile(new URL("../lib/i18n/messages/en.ts", import.meta.url), "utf8");
const zhSource = await readFile(new URL("../lib/i18n/messages/zh-CN.ts", import.meta.url), "utf8");
const configSources = await Promise.all(
  [
    "ConnectionsConfig",
    "ModelsConfig",
    "ScheduledPanel",
    "SkillsConfig",
    "AgentsConfig",
    "PluginsConfig",
  ].map(async (name) => [name, await readFile(new URL(`./${name}.tsx`, import.meta.url), "utf8")]),
);

test("provides one template for config layout and controls", () => {
  for (const primitive of [
    "ConfigPanelShell",
    "ConfigSplitView",
    "ConfigSidebar",
    "ConfigSidebarHeader",
    "ConfigSidebarIconButton",
    "ConfigSidebarGroupLabel",
    "ConfigSidebarItem",
    "ConfigSidebarText",
    "ConfigDetail",
    "ConfigDetailStack",
    "ConfigDetailHeader",
    "ConfigDetailHeaderInfo",
    "ConfigDetailActions",
    "ConfigDetailTitle",
    "ConfigSectionTitle",
    "ConfigSectionCard",
    "ConfigCollapsible",
    "ConfigField",
    "ConfigEmptyState",
    "ConfigSaveBar",
    "ConfigButton",
    "ConfigSelect",
    "ConfigSwitch",
    "ConfigStatusDot",
  ]) {
    assert.match(templateSource, new RegExp(`export function ${primitive}`));
  }
  assert.match(templateSource, /className="config-sidebar"/);
  assert.match(templateSource, /\["config-detail", className\]/);
  assert.match(cssSource, /\.config-sidebar \{[\s\S]*?width: 248px/);
  assert.match(cssSource, /\.config-detail \{[\s\S]*?padding: 20px/);
  assert.match(
    cssSource,
    /@media \(max-width: 640px\)[\s\S]*?\.config-sidebar \{[\s\S]*?width: 100%/,
  );
  assert.match(
    cssSource,
    /@media \(max-width: 640px\)[\s\S]*?\.config-detail \{[\s\S]*?padding: 14px/,
  );
});

test("loads settings presentation from its dedicated stylesheet", () => {
  assert.match(layoutSource, /import "\.\/globals\.css";\s*import "\.\/settings\.css";/);
  assert.match(cssSource, /\.config-panel-root \{/);
  assert.match(cssSource, /\.settings-dialog-backdrop \{/);
  assert.doesNotMatch(globalCssSource, /\.config-panel-root \{/);
  assert.doesNotMatch(globalCssSource, /\.settings-dialog-backdrop \{/);
});

test("all six master-detail settings sections share one unified layout and top-right add action", () => {
  for (const [name, source] of configSources) {
    for (const primitive of [
      "ConfigSplitView",
      "ConfigSidebar",
      "ConfigSidebarHeader",
      "ConfigSidebarIconButton",
      "ConfigDetail",
      "ConfigSaveBar",
    ]) {
      assert.match(source, new RegExp(`<${primitive}`), `${name} should use ${primitive}`);
    }
    assert.doesNotMatch(
      source,
      /<ConfigListAction/,
      `${name} should use ConfigSidebarHeader instead of bottom ConfigListAction`,
    );
    assert.doesNotMatch(
      source,
      /<ConfigFooter/,
      `${name} should use on-demand ConfigSaveBar instead of always-on ConfigFooter`,
    );
    assert.doesNotMatch(
      source,
      /window\.confirm/,
      `${name} should use ConfigConfirmDialog instead of window.confirm`,
    );
  }
});

test("all subpanel sidebars share one typography scale", () => {
  const sources = Object.fromEntries(configSources);
  assert.match(
    cssSource,
    /\.config-sidebar-text \{[\s\S]*?font-family: inherit[\s\S]*?font-size: 12px/,
  );
  assert.match(
    cssSource,
    /\.config-sidebar-group-label \{[\s\S]*?font-family: inherit[\s\S]*?font-size: 10px/,
  );
  for (const source of Object.values(sources)) {
    assert.match(source, /<ConfigSidebarText/);
  }
  for (const name of ["SkillsConfig", "AgentsConfig", "PluginsConfig"]) {
    assert.match(sources[name], /<ConfigSidebarGroupLabel/);
  }
});

test("skills and sub-agents share interactive sidebar rows", () => {
  const sources = Object.fromEntries(configSources);
  for (const name of [
    "SkillsConfig",
    "AgentsConfig",
    "PluginsConfig",
    "ConnectionsConfig",
    "ScheduledPanel",
  ]) {
    assert.match(sources[name], /<ConfigSidebarItem/);
  }
  assert.match(templateSource, /export function ConfigSidebarItem[\s\S]*?"config-sidebar-item"/);
  assert.match(
    cssSource,
    /\.config-sidebar-item:not\(:disabled\):hover,[\s\S]*?background: var\(--bg-hover\)/,
  );
  assert.match(
    cssSource,
    /\.config-sidebar-item:focus-visible \{[\s\S]*?outline: 2px solid var\(--accent\)/,
  );
  assert.doesNotMatch(templateSource, /setHovered|setFocusVisible/);
  assert.doesNotMatch(sources.SkillsConfig, /onMouseEnter[\s\S]*?var\(--bg-hover\)/);
});

test("shared config sidebar items support single-line 34px and multiline 50px heights", () => {
  assert.match(cssSource, /\.config-sidebar-item \{[\s\S]*?min-height: 34px/);
  assert.match(cssSource, /\.config-sidebar-item\.is-multiline \{[\s\S]*?min-height: 50px/);
});

test("plugin sidebar rows omit detail metadata", () => {
  const pluginSource = Object.fromEntries(configSources).PluginsConfig;
  const sidebarSource =
    pluginSource.match(/<ConfigSidebarList>[\s\S]*?<\/ConfigSidebarList>/)?.[0] ?? "";
  assert.match(sidebarSource, /<ConfigSidebarItem/);
  assert.match(sidebarSource, /<ConfigSidebarText[\s\S]*?\{pkg\.packageName \|\| pkg\.source\}/);
  assert.match(sidebarSource, /packageStatusLabel\(pkg, t\)/);
  assert.doesNotMatch(sidebarSource, /resourceSummary\(pkg|versionSummary\(pkg/);
});

test("skill scope group labels are localized", () => {
  const skillsSource = Object.fromEntries(configSources).SkillsConfig;
  for (const scope of ["global", "project", "path"]) {
    assert.match(skillsSource, new RegExp(`t\\("skills\\.scope\\.${scope}"\\)`));
    assert.match(enSource, new RegExp(`"skills\\.scope\\.${scope}":`));
    assert.match(zhSource, new RegExp(`"skills\\.scope\\.${scope}":`));
  }
  assert.match(zhSource, /"skills\.scope\.global": "全局"/);
  assert.match(zhSource, /"skills\.scope\.project": "项目"/);
});

test("all subpanel detail panes share one content hierarchy and measure", () => {
  const sources = Object.fromEntries(configSources);
  const detailStackRule = cssSource.match(/\.config-detail-stack \{([^}]*)\}/)?.[1] ?? "";
  assert.match(detailStackRule, /gap: 16px[\s\S]*?width: 100%[\s\S]*?max-width: 760px/);
  assert.match(cssSource, /\.config-field-label \{[\s\S]*?font-size: 11px/);
  assert.match(cssSource, /\.config-empty-state \{[\s\S]*?font-size: 12px/);
  for (const source of Object.values(sources)) {
    assert.match(source, /<ConfigDetailStack/);
    assert.match(source, /<ConfigEmptyState/);
  }
});

test("detail header actions keep buttons and switches aligned to the right", () => {
  const sources = Object.fromEntries(configSources);
  assert.match(
    cssSource,
    /\.config-detail-actions \{[\s\S]*?justify-content: flex-end[\s\S]*?margin-left: auto/,
  );
  for (const name of ["AgentsConfig", "PluginsConfig"]) {
    assert.match(sources[name], /<ConfigDetailActions>/);
  }
  assert.match(
    sources.SkillsConfig,
    /config-setting-rows[\s\S]*?<ConfigSwitch[\s\S]*?<ConfigSelect/,
  );
  assert.match(
    sources.PluginsConfig,
    /<ConfigDetailActions>[\s\S]*?<ConfigSwitch[\s\S]*?<\/ConfigDetailActions>/,
  );
});

test("keeps shared static presentation in the stylesheet", () => {
  assert.doesNotMatch(templateSource, /<style>/);
  assert.doesNotMatch(templateSource, /style=\{\{/);
  assert.doesNotMatch(templateSource, /onMouseEnter|onMouseLeave/);
  for (const className of [
    "config-panel-surface",
    "config-split-view",
    "config-sidebar-item",
    "config-detail-stack",
    "config-button",
    "config-select",
    "config-switch",
  ]) {
    assert.match(templateSource, new RegExp(className));
    assert.match(cssSource, new RegExp(`\\.${className}\\b`));
  }
});

test("embedded sections do not repeat Settings close actions", () => {
  const sources = Object.fromEntries(configSources);
  assert.match(
    sources.ModelsConfig,
    /!embedded && <ConfigButton onClick=\{onClose\}>\{t\("i18n\.cancel"\)\}/,
  );
  assert.match(
    sources.SkillsConfig,
    /!embedded && \([\s\S]*?<ConfigButton onClick=\{onClose\}>\{t\("i18n\.close"\)\}/,
  );
  assert.match(
    sources.PluginsConfig,
    /!embedded && \([\s\S]*?<ConfigButton onClick=\{onClose\}>\{t\("i18n\.close"\)\}/,
  );
});

test("save bars share sizing while maintenance actions live in sidebar headers", () => {
  const sources = Object.fromEntries(configSources);
  assert.match(cssSource, /\.config-footer-actions \{[\s\S]*?justify-content: flex-end/);
  assert.match(
    cssSource,
    /\.config-footer-actions \.config-button-default \{[\s\S]*?min-width: 96px/,
  );
  assert.match(cssSource, /\.config-button \{[\s\S]*?font-family: inherit/);
  assert.match(cssSource, /\.config-button-default \{[\s\S]*?height: 32px/);
  assert.match(
    sources.ModelsConfig,
    /<ConfigButton[\s\S]*?variant="primary"[\s\S]*?onClick=\{handleSave\}/,
  );
  assert.match(
    sources.AgentsConfig,
    /<ConfigButton[\s\S]*?variant="primary"[\s\S]*?onClick=\{\(\) => void save\(\)\}/,
  );
  assert.match(
    sources.SkillsConfig,
    /<ConfigSidebarIconButton[\s\S]*?onClick=\{\(\) => void checkForUpdates\(\)\}/,
  );
  assert.match(
    sources.PluginsConfig,
    /<ConfigSidebarIconButton[\s\S]*?onClick=\{\(\) => void loadPlugins\(\)\}/,
  );
});

test("skills, agents, and plugins share enabled and disabled controls", () => {
  const sources = Object.fromEntries(configSources);
  for (const name of ["SkillsConfig", "AgentsConfig", "PluginsConfig"]) {
    assert.match(sources[name], /<ConfigSwitch/);
    assert.match(sources[name], /<ConfigStatusDot/);
  }
});

test("exports standardized design-system form and feedback primitives", () => {
  for (const primitive of [
    "ConfigInput",
    "ConfigTextarea",
    "ConfigBadge",
    "ConfigBanner",
    "ConfigSegmented",
    "ConfigCheckbox",
    "ConfigHint",
  ]) {
    assert.match(templateSource, new RegExp(`export function ${primitive}`));
  }
  for (const className of [
    "config-input",
    "config-textarea",
    "config-badge",
    "config-banner",
    "config-segmented",
    "config-check-label",
    "config-hint",
    "config-status-error",
  ]) {
    assert.match(cssSource, new RegExp(`\\.${className}\\b`));
  }
  const sources = Object.fromEntries(configSources);
  assert.match(sources.ModelsConfig, /<ConfigInput/);
  assert.match(sources.ModelsConfig, /<ConfigCheckbox/);
  assert.match(sources.ModelsConfig, /<ConfigBanner/);
  assert.match(sources.PluginsConfig, /<ConfigBadge/);
  assert.match(sources.PluginsConfig, /<ConfigSegmented/);
  assert.match(sources.SkillsConfig, /<ConfigSegmented/);
  assert.match(sources.AgentsConfig, /<ConfigSegmented/);
  assert.match(sources.AgentsConfig, /<ConfigCheckbox/);
});

test("models sidebar omits redundant connected providers heading", () => {
  const modelsSource = Object.fromEntries(configSources).ModelsConfig;
  assert.doesNotMatch(modelsSource, /models\.connectedProviders/);
});

test("plugins detail keeps details expanded, removes ellipsis menu, and keeps header focused on toggle", () => {
  const pluginSource = Object.fromEntries(configSources).PluginsConfig;
  assert.doesNotMatch(pluginSource, /plugin-more|ConfigDisclosure|ScopeTag/);
  assert.match(pluginSource, /<ConfigSectionCard title=\{t\("settings\.details"\)\}>/);
  assert.match(pluginSource, /isRemotePackageSource\(pkg\.source\)/);
  assert.match(pluginSource, /className="plugin-danger-row"[\s\S]*?onAction\("remove", pkg\)/);
});
