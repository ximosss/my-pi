import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");

test("renders a shared session header with title, project, branch, and running status", () => {
  assert.match(source, /className="chat-workbench-title-row"[\s\S]*?<h1>\{chatTitle\}<\/h1>/);
  assert.match(source, /runningSessionIds\.has\(selectedSession\.id\)/);
  assert.match(source, /className="chat-workbench-running" role="status"/);
  assert.match(source, /className="chat-workbench-location"[\s\S]*?\{chatProject\}[\s\S]*?\{chatBranch\}/);
});

test("groups secondary commands behind an accessible session actions button", () => {
  assert.match(source, /aria-expanded=\{activeTopPanel === "actions"\} aria-controls="chat-session-actions"/);
  const actions = source.split('id="chat-session-actions"')[1]?.split('activeTopPanel === "agents"')[0];
  assert.ok(actions);
  for (const entry of ["handleViewFullHistory()", "handleAutoName()", 'handleSystemInfoToggle("system")',
    'handleSystemInfoToggle("tools")', 'setSettingsSection("skills")']) {
    assert.ok(actions.includes(entry), entry);
  }
  assert.match(source, /event\.key !== "Escape"[\s\S]*?sessionActionsRef\.current\?\.focus\(\)/);
});

test("keeps branch and agent controls directly available", () => {
  assert.match(source, /const hasAgentControlCenter = Boolean\(activeSessionFamily && selectedSession && selectedSession\.relation\?\.kind !== "side"\)/);
  assert.match(source, /\{hasAgentControlCenter && \([\s\S]*?toggleTopPanel\("agents"\)/);
  assert.match(source, /\{sessionHasBranches && \([\s\S]*?<BranchNavigator[\s\S]*?toggleTopPanel\("branches"\)/);
  assert.match(source, /\{runningSubagents > 0 &&/);
});

test("keeps the Agents panel open while switching sessions and positions it at the left", () => {
  assert.match(source, /const AGENT_PANEL_WIDTH = 420/);
  assert.match(source, /if \(activeTopPanel === "agents"\)[\s\S]*?left: topBarRect\.left[\s\S]*?width: Math\.min\(AGENT_PANEL_WIDTH, topBarRect\.width\)/);
  assert.match(source, /<AgentSessionPanel[\s\S]*?onSelectSession=\{handleSelectSession\}/);
});

test("keeps appearance in settings and the trust warning below the header", () => {
  assert.doesNotMatch(source, /renderThemeButton|renderLanguageButton/);
  assert.match(source, /useTheme\(\);/);
  assert.match(source, /data-chat-trust-banner="true"/);
  assert.match(source, /\{renderProjectTrustWarning\(\)\}/);
});
