import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./SandboxSettingsDialog.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/settings.css", import.meta.url), "utf8");

test("Sandbox uses the shared flat selector instead of the native system menu", () => {
  assert.doesNotMatch(source, /<select\b/);
  assert.match(source, /<ConfigSelect/);
  assert.match(css, /\.config-select-trigger \{[\s\S]*?background: var\(--bg-panel\)/);
  assert.match(css, /\.config-select-menu \{[\s\S]*?background: var\(--bg-panel\)/);
});

test("Sandbox checkbox has a flat app-styled appearance", () => {
  assert.match(source, /className="config-checkbox"/);
  assert.match(css, /\.config-checkbox \{[\s\S]*?appearance: none/);
});
