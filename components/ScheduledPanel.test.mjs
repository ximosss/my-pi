import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./ScheduledPanel.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const settingsCss = readFileSync(new URL("../app/settings.css", import.meta.url), "utf8");

test("scheduler uses app-styled selectors instead of native gradient controls", () => {
  assert.doesNotMatch(source, /<select\b/);
  assert.match(source, /<ConfigSelect/);
  assert.match(settingsCss, /\.config-select-trigger \{[\s\S]*?background: var\(--bg-panel\)/);
  assert.match(settingsCss, /\.config-select-menu \{[\s\S]*?background: var\(--bg-panel\)/);
});

test("scheduler keeps destructive confirmation inside the settings surface via ConfigConfirmDialog", () => {
  assert.doesNotMatch(source, /window\.confirm/);
  assert.match(source, /<ConfigConfirmDialog/);
  assert.match(source, /setConfirmDelete\(true\)/);
  assert.match(source, /<ConfigSplitView>/);
  assert.match(source, /<ConfigSidebarHeader/);
  assert.match(source, /<ConfigSaveBar/);
});

test("scheduler typography follows compact settings sizing", () => {
  assert.match(css, /\.scheduled-overlay \{[\s\S]*?font-size: 12px/);
  assert.match(css, /\.scheduled-name \{[\s\S]*?font-size: 16px/);
  assert.match(css, /\.scheduled-prompt \{[\s\S]*?font-size: 12px/);
  assert.match(css, /\.scheduled-model-row > button \{[\s\S]*?font-size: 16px/);
  assert.doesNotMatch(css, /\.scheduled-model-row button \{/);
});
