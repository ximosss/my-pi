import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { AGENT_COMMAND_POLICIES, isAgentCommandType, parseAgentCommand } =
  await jiti.import("./agent-commands.ts");

test("parseAgentCommand narrows known commands and rejects unsupported types or invalid modes", () => {
  assert.deepEqual(parseAgentCommand({ type: "get_state" }), { type: "get_state" });
  assert.deepEqual(parseAgentCommand({ type: "set_approval_mode", mode: "full-access" }), {
    type: "set_approval_mode",
    mode: "full-access",
  });
  assert.deepEqual(parseAgentCommand({ type: "set_tools", toolNames: null }), {
    type: "set_tools",
    toolNames: null,
  });
  assert.deepEqual(
    parseAgentCommand({ type: "prompt", message: "hello", streamingBehavior: "steer" }),
    { type: "prompt", message: "hello", streamingBehavior: "steer" },
  );

  assert.throws(() => parseAgentCommand({ type: "not_a_real_command" }), /Unsupported command/);
  assert.throws(
    () => parseAgentCommand({ type: "set_approval_mode", mode: "bogus" }),
    /Invalid approval mode/,
  );
});

test("AGENT_COMMAND_POLICIES encodes replacement, idle-timer, and extension-wait invariants", () => {
  assert.equal(isAgentCommandType("fork"), true);
  assert.equal(isAgentCommandType("unknown"), false);
  assert.equal(AGENT_COMMAND_POLICIES.get_state.resetsIdleTimer, false);
  assert.equal(AGENT_COMMAND_POLICIES.get_state.allowedDuringReplacement, true);
  assert.equal(AGENT_COMMAND_POLICIES.get_state.waitForExtensions, true);
  assert.equal(AGENT_COMMAND_POLICIES.fork.isSessionReplacement, true);
  assert.equal(AGENT_COMMAND_POLICIES.clone.isSessionReplacement, true);
  assert.equal(AGENT_COMMAND_POLICIES.prompt.validatesImages, true);
  assert.equal(AGENT_COMMAND_POLICIES.steer.validatesImages, true);
  assert.equal(AGENT_COMMAND_POLICIES.follow_up.validatesImages, true);
});
