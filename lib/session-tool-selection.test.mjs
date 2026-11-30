import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  TOOL_SELECTION_TYPE,
  appendSessionToolSelection,
  readSessionToolSelection,
  validateSessionToolSelection,
} = await createJiti(import.meta.url).import("./session-tool-selection.ts");

function entry(data, customType = TOOL_SELECTION_TYPE) {
  return {
    type: "custom",
    customType,
    data,
    id: Math.random().toString(16),
    parentId: null,
    timestamp: "2026-01-01T00:00:00.000Z",
  };
}

test("a missing tool-selection entry inherits global/project tool policy", () => {
  assert.equal(readSessionToolSelection([]), undefined);
  assert.equal(
    readSessionToolSelection([entry({ version: 1, tools: [] }, "pi-web:tool-selection")]),
    undefined,
  );
});

test("an empty selection is distinct from a missing selection", () => {
  assert.deepEqual(readSessionToolSelection([entry({ version: 1, tools: [] })]), []);
});

test("a null selection resets the session back to global/project policy inheritance", () => {
  const entries = [
    entry({ version: 1, tools: ["bash", "web_search"] }),
    entry({ version: 1, tools: null }),
  ];
  assert.equal(readSessionToolSelection(entries), undefined);
});

test("the newest valid selection wins and accepts both built-in and plugin tool names", () => {
  const entries = [
    entry({ version: 1, tools: ["read"] }),
    entry({ version: 2, tools: [] }),
    entry({ version: 1, tools: ["bash", "web_search", "custom_plugin_tool", "bash"] }),
  ];
  assert.deepEqual(readSessionToolSelection(entries), ["bash", "web_search", "custom_plugin_tool"]);

  entries.push(entry({ version: 1, tools: "read" }));
  assert.deepEqual(readSessionToolSelection(entries), ["bash", "web_search", "custom_plugin_tool"]);
});

test("validateSessionToolSelection trims, deduplicates, and rejects invalid inputs", () => {
  assert.deepEqual(
    validateSessionToolSelection([" read ", "web_search", "my_plugin:run", "read"]),
    ["read", "web_search", "my_plugin:run"],
  );
  assert.deepEqual(validateSessionToolSelection([]), []);
  assert.throws(() => validateSessionToolSelection(["read", ""]), /valid tool names/);
  assert.throws(() => validateSessionToolSelection(undefined), /valid tool names/);
  assert.throws(() => validateSessionToolSelection(null), /valid tool names/);
});

test("appending a selection writes the versioned custom entry for arrays and null", () => {
  const calls = [];
  const manager = { appendCustomEntry: (...args) => calls.push(args) };
  appendSessionToolSelection(manager, []);
  appendSessionToolSelection(manager, ["bash", "web_search"]);
  appendSessionToolSelection(manager, null);
  assert.deepEqual(calls, [
    [TOOL_SELECTION_TYPE, { version: 1, tools: [] }],
    [TOOL_SELECTION_TYPE, { version: 1, tools: ["bash", "web_search"] }],
    [TOOL_SELECTION_TYPE, { version: 1, tools: null }],
  ]);
});
