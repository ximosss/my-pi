import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { buildSubagentPromptPlan, replaceLeadingSystemPrompt } = await createJiti(import.meta.url).import("./subagent-prompt.ts");

test("replaces a new SDK leading system prompt without mutating transcript messages", () => {
  const system = Object.freeze({
    role: "system",
    content: "SDK base prompt",
    sections: { base: "SDK base prompt" },
    toolsAdded: [{ name: "read" }],
    timestamp: 123,
  });
  const user = Object.freeze({ role: "user", content: "Task" });
  const messages = Object.freeze([system, user]);
  const replaced = replaceLeadingSystemPrompt(messages, "Profile prompt");

  assert.deepEqual(replaced, [{ ...system, content: "Profile prompt", sections: undefined }, user]);
  assert.equal(replaced[1], user);
  assert.equal(replaced[0].toolsAdded, system.toolsAdded);
  assert.equal(system.content, "SDK base prompt");
  assert.deepEqual(system.sections, { base: "SDK base prompt" });
});

test("preserves empty and legacy transcripts without inserting system messages", () => {
  for (const messages of [[], [{ role: "user", content: "Task" }]]) {
    assert.equal(replaceLeadingSystemPrompt(messages, "Profile prompt"), messages);
  }
});

test("does not overwrite later system messages or fall back from an empty exact prompt", () => {
  const messages = [{ role: "user", content: "Task" }, { role: "system", content: "Later prompt" }];
  assert.equal(replaceLeadingSystemPrompt(messages, "Profile prompt"), messages);
  assert.equal(replaceLeadingSystemPrompt([{ role: "system", content: "Old prompt" }], "")[0].content, "");
});

test("a tool-free subagent uses only its profile as the exact system prompt", () => {
  const plan = buildSubagentPromptPlan({
    profileSystemPrompt: "Review carefully.",
    tools: [],
    task: "Inspect the parser.",
    inheritedParentContext: "Parent context",
  });

  assert.equal(plan.chatOnly, true);
  assert.equal(plan.exactSystemPrompt, "Review carefully.");
  assert.deepEqual(plan.appendSystemPrompt, ["Review carefully."]);
  assert.equal(plan.delegatedTask, "Inspect the parser.\n\nParent context");
});

test("a tool-enabled subagent retains inherited context in its appended system prompt", () => {
  const plan = buildSubagentPromptPlan({
    profileSystemPrompt: "Explore carefully.",
    tools: ["read"],
    task: "Inspect the parser.",
    inheritedParentContext: "Parent context",
  });

  assert.equal(plan.chatOnly, false);
  assert.equal(plan.exactSystemPrompt, undefined);
  assert.deepEqual(plan.appendSystemPrompt, ["Explore carefully.", "Parent context"]);
  assert.equal(plan.delegatedTask, "Inspect the parser.");
});

test("a resource-enabled tool-free subagent keeps the normal system prompt pipeline", () => {
  for (const resources of [
    { loadSkills: true, loadExtensions: false },
    { loadSkills: false, loadExtensions: true },
  ]) {
    const plan = buildSubagentPromptPlan({
      profileSystemPrompt: "Use loaded resources.",
      tools: [],
      ...resources,
      task: "Inspect the parser.",
      inheritedParentContext: "Parent context",
    });

    assert.equal(plan.chatOnly, false);
    assert.equal(plan.exactSystemPrompt, undefined);
    assert.deepEqual(plan.appendSystemPrompt, ["Use loaded resources.", "Parent context"]);
    assert.equal(plan.delegatedTask, "Inspect the parser.");
  }
});

test("replace prompt mode makes the profile body the exact system prompt", () => {
  const plan = buildSubagentPromptPlan({
    profileSystemPrompt: "Only these instructions.",
    tools: ["read"],
    promptMode: "replace",
    task: "Inspect the parser.",
  });
  assert.equal(plan.exactSystemPrompt, "Only these instructions.");
  assert.equal(plan.delegatedTask, "Inspect the parser.");
});
