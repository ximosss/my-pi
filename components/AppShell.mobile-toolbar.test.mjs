import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");

test("renders a compact shared session header without redundant project, branch, or running indicator", () => {
  assert.match(source, /className="chat-workbench-title-row"[\s\S]*?<h1>\{chatTitle\}<\/h1>/);
  assert.match(source, /runningSessionIds\.has\(selectedSession\.id\)/);
  assert.doesNotMatch(
    source,
    /chat-workbench-running|chat-workbench-location|chat-workbench-branch/,
  );
});

test("groups secondary commands behind an accessible session actions button", () => {
  assert.match(
    source,
    /aria-expanded=\{activeTopPanel === "actions"\}\s+aria-controls="chat-session-actions"/,
  );
  const actions = source
    .split('id="chat-session-actions"')[1]
    ?.split('activeTopPanel === "agents"')[0];
  assert.ok(actions);
  for (const entry of [
    "handleViewFullHistory()",
    "handleAutoName()",
    'handleSystemInfoToggle("system")',
    'handleSystemInfoToggle("tools")',
    'setSettingsSection("skills")',
  ]) {
    assert.ok(actions.includes(entry), entry);
  }
  assert.match(source, /event\.key !== "Escape"[\s\S]*?sessionActionsRef\.current\?\.focus\(\)/);
});

test("keeps branch and agent controls directly available", async () => {
  const shellBranchSource = await readFile(
    new URL("./ShellBranchNavigator.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /const hasAgentControlCenter = Boolean\(\s*activeSessionFamily && selectedSession && selectedSession\.relation\?\.kind !== "side",\s*\)/,
  );
  assert.match(source, /\{hasAgentControlCenter && \([\s\S]*?toggleTopPanel\("agents"\)/);
  assert.match(source, /<ShellBranchNavigator[\s\S]*?toggleTopPanel\("branches"\)/);
  assert.match(
    shellBranchSource,
    /if \(!sessionHasBranches\) return null;[\s\S]*?<BranchNavigator/,
  );
  assert.match(source, /\{runningSubagents > 0 &&/);
});

test("keeps the Agents panel open while switching sessions and positions it at the left", () => {
  assert.match(source, /const AGENT_PANEL_WIDTH = 420/);
  assert.match(
    source,
    /if \(activeTopPanel === "agents"\)[\s\S]*?left: topBarRect\.left[\s\S]*?width: Math\.min\(AGENT_PANEL_WIDTH, topBarRect\.width\)/,
  );
  assert.match(source, /<AgentSessionPanel[\s\S]*?onSelectSession=\{handleSelectSession\}/);
});

test("keeps appearance in settings and the trust warning below the header", () => {
  assert.doesNotMatch(source, /renderThemeButton|renderLanguageButton/);
  assert.match(source, /useTheme\(\);/);
  assert.match(source, /data-chat-trust-banner="true"/);
  assert.match(source, /\{renderProjectTrustWarning\(\)\}/);
});
