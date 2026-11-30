import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { TOOL_CONTROL_EXTENSION_NAME, createToolControlExtension, ensureToolControlExtensionLast } =
  await createJiti(import.meta.url).import("./tool-control-extension.ts");

test("ensureToolControlExtensionLast always moves the control extension to the end", () => {
  const control = { path: `<inline:${TOOL_CONTROL_EXTENSION_NAME}>` };
  const thirdParty = { path: "/tmp/ext/plugin.ts" };
  const other = { path: "<inline:other>" };

  const ordered = ensureToolControlExtensionLast({
    extensions: [control, thirdParty, other],
    errors: [],
  });
  assert.deepEqual(ordered.extensions, [thirdParty, other, control]);
});

test("before_agent_start strips disallowed tools and tool_call blocks disabled tools fail-closed", () => {
  const handlers = new Map();
  let activeTools = ["read", "bash", "rogue_plugin_tool"];
  const extension = createToolControlExtension({
    getAllowedToolNames: () => new Set(["read", "bash"]),
  });

  extension.factory({
    on(event, handler) {
      handlers.set(event, handler);
    },
    getActiveTools: () => [...activeTools],
    setActiveTools: (next) => {
      activeTools = [...next];
    },
  });

  const beforeStart = handlers.get("before_agent_start");
  const event = {
    systemPromptOptions: {
      selectedTools: ["read", "rogue_plugin_tool", "bash"],
    },
  };
  beforeStart(event);

  assert.deepEqual(activeTools, ["read", "bash"]);
  assert.deepEqual(event.systemPromptOptions.selectedTools, ["read", "bash"]);

  const toolCall = handlers.get("tool_call");
  assert.equal(toolCall({ toolName: "bash" }), undefined);
  assert.deepEqual(toolCall({ toolName: "rogue_plugin_tool" }), {
    block: true,
    reason: 'Tool "rogue_plugin_tool" is disabled by the tool control layer.',
  });
});

test("null allowed set disables enforcement (for fixed-profile subagents)", () => {
  const handlers = new Map();
  const extension = createToolControlExtension({
    getAllowedToolNames: () => null,
  });

  extension.factory({
    on(event, handler) {
      handlers.set(event, handler);
    },
    getActiveTools: () => ["read"],
    setActiveTools: () => {
      throw new Error("should not mutate active tools when enforcement is disabled");
    },
  });

  assert.equal(handlers.get("tool_call")({ toolName: "anything" }), undefined);
});
