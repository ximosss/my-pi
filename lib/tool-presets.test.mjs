import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const {
  CODEX_IMAGE_GENERATION_TOOL_NAME,
  CODEX_WEB_SEARCH_TOOL_NAME,
  PRESET_DEFAULT,
  PRESET_FULL,
  PRESET_NONE,
  PRESET_READ_ONLY,
  getPresetFromTools,
  getToolNamesForPreset,
} = await jiti.import("./tool-presets.ts");

const BUILTIN_NAMES = ["bash", "powershell", "read", "edit", "write", "grep", "find", "ls"];

function toolEntries(activeNames, customNames = []) {
  const active = new Set(activeNames);
  return [...BUILTIN_NAMES, ...customNames].map((name) => ({
    name,
    description: name,
    active: active.has(name),
  }));
}

test("maps every tool preset to its local and Codex plugin tools", () => {
  const codexTools = [CODEX_WEB_SEARCH_TOOL_NAME, CODEX_IMAGE_GENERATION_TOOL_NAME];
  assert.deepEqual(getToolNamesForPreset("none"), PRESET_NONE);
  assert.deepEqual(getToolNamesForPreset("read-only"), [...PRESET_READ_ONLY, ...codexTools]);
  assert.deepEqual(getToolNamesForPreset("default"), [...PRESET_DEFAULT, ...codexTools]);
  assert.deepEqual(getToolNamesForPreset("full"), [...PRESET_FULL, ...codexTools]);
  assert.deepEqual(PRESET_READ_ONLY, ["read", "grep", "find", "ls"]);
});

test("recognizes presets while ignoring active custom and plugin tools", () => {
  const customNames = [CODEX_WEB_SEARCH_TOOL_NAME, CODEX_IMAGE_GENERATION_TOOL_NAME, "delegate"];

  assert.equal(getPresetFromTools(toolEntries([], customNames)), "none");
  assert.equal(
    getPresetFromTools(toolEntries([...PRESET_READ_ONLY, ...customNames], customNames)),
    "read-only",
  );
  assert.equal(
    getPresetFromTools(toolEntries([...PRESET_DEFAULT, ...customNames], customNames)),
    "default",
  );
  assert.equal(
    getPresetFromTools(toolEntries([...PRESET_FULL, ...customNames], customNames)),
    "full",
  );
});

test("returns fresh tool arrays that callers can safely modify", () => {
  const names = getToolNamesForPreset("read-only");
  names.push("custom");
  assert.deepEqual(getToolNamesForPreset("read-only"), [
    ...PRESET_READ_ONLY,
    CODEX_WEB_SEARCH_TOOL_NAME,
    CODEX_IMAGE_GENERATION_TOOL_NAME,
  ]);
});

test("recognizes PowerShell as the shell in standard presets", () => {
  assert.equal(getPresetFromTools(toolEntries(["read", "powershell", "edit", "write"])), "default");
  assert.equal(
    getPresetFromTools(toolEntries(["powershell", "read", "edit", "write", "grep", "find", "ls"])),
    "full",
  );
});
