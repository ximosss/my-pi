import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const panelSource = await readFile(new URL("./ToolDefinitionsPanel.tsx", import.meta.url), "utf8");
const systemSource = await readFile(new URL("./SystemPromptPanel.tsx", import.meta.url), "utf8");
const appShellSource = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");

test("keeps System and Tools in separate adjacent toolbar actions", () => {
  assert.match(
    appShellSource,
    /handleSystemInfoToggle\("system"\)[\s\S]*?handleSystemInfoToggle\("tools"\)/,
  );
  assert.match(appShellSource, /activeTopPanel === "system"[\s\S]*?<SystemPromptPanel/);
  assert.match(appShellSource, /activeTopPanel === "tools"[\s\S]*?<ToolDefinitionsPanel/);
  assert.doesNotMatch(systemSource, /ToolEntry|tools/);
  assert.doesNotMatch(systemSource, /system-prompt-heading/);
  assert.doesNotMatch(panelSource, /tool-definitions-heading/);
});

test("renders grouped tool controls and definitions in a selectable master-detail layout", () => {
  assert.match(panelSource, /groupTools\(tools\)/);
  assert.match(panelSource, /setSelectedToolName\(tool\.name\)/);
  assert.match(panelSource, /toggleTool\(tool\.name, event\.target\.checked\)/);
  assert.match(panelSource, /toggleGroup\(group\)/);
  assert.match(panelSource, /className="tool-definitions-sidebar"/);
  assert.match(panelSource, /className="tool-definition-detail"/);
  assert.match(panelSource, /grid-template-columns: clamp\(160px, 30%, 260px\) minmax\(0, 1fr\)/);
});

test("shows schema fields and metadata in the detail form", () => {
  assert.match(panelSource, /parameters\.properties/);
  assert.match(panelSource, /parameters\.required/);
  assert.match(panelSource, /field\.allowedValues/);
  assert.match(panelSource, /field\.defaultValue/);
  assert.match(panelSource, /selectedTool\.promptGuidelines/);
});

test("preserves the two-column layout on narrow screens", () => {
  assert.match(
    panelSource,
    /@media \(max-width: 640px\)[\s\S]*?\.tool-definitions-panel \{[\s\S]*?grid-template-columns: 148px minmax\(0, 1fr\)/,
  );
  assert.doesNotMatch(
    panelSource,
    /@media \(max-width: 640px\)[\s\S]*?\.tool-definitions-panel \{[\s\S]*?display: block/,
  );
});

test("uses the compact tri-state ToolGroupToggle across all grouped tool surfaces", async () => {
  const toggleSource = await readFile(new URL("./ToolGroupToggle.tsx", import.meta.url), "utf8");
  const toolsConfigSource = await readFile(new URL("./ToolsConfig.tsx", import.meta.url), "utf8");
  const chatInputSource = await readFile(new URL("./ChatInput.tsx", import.meta.url), "utf8");

  assert.match(toggleSource, /aria-pressed=\{allEnabled \? true : partial \? "mixed" : false\}/);
  assert.match(toggleSource, /className=\{`tool-group-toggle is-\$\{state\}`\}/);
  for (const source of [panelSource, toolsConfigSource, chatInputSource]) {
    assert.match(source, /<ToolGroupToggle/);
  }
});
