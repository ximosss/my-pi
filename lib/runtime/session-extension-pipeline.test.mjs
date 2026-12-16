import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { buildSessionResourceLoaderOptions } = await jiti.import("./session-extension-pipeline.ts");

function fakePolicy(overrides = {}) {
  return {
    kind: "main",
    cwd: process.cwd(),
    projectRoot: process.cwd(),
    projectMembership: { explicit: false, projectId: null },
    sandbox: { mode: "off", projectRoot: process.cwd(), network: false },
    sandboxOverride: "inherit",
    shouldPersistSandbox: false,
    approvalMode: "full",
    subagentResources: null,
    sideRelation: null,
    selectedToolNames: undefined,
    shouldPersistToolSelection: false,
    subagentLoadsResources: false,
    chatOnly: false,
    loadExtensions: true,
    loadSkills: true,
    excludedTools: [],
    trustReloadOptions: undefined,
    suppressCompletionNotifications: false,
    ...overrides,
  };
}

test("buildSessionResourceLoaderOptions wires Layer-3 contributors and keeps tool-control last", () => {
  const contributedFactory = () => {};
  const seenOverrideOrder = [];
  const options = buildSessionResourceLoaderOptions({
    policy: fakePolicy(),
    settingsManager: { getDefaultTools: () => [] },
    approvalController: { mode: "full" },
    explainApproval: async () => null,
    getAllowedToolNames: () => null,
    contributors: [
      {
        key: "test-workflow",
        createExtensionFactory: () => contributedFactory,
        overrideExtensions: (base) => {
          seenOverrideOrder.push("contributor");
          return base;
        },
      },
    ],
  });

  assert.ok(Array.isArray(options.extensionFactories));
  assert.ok(options.extensionFactories.includes(contributedFactory));
  // Tool control extension must always be the final factory in the pipeline.
  assert.notEqual(options.extensionFactories.at(-1), contributedFactory);

  const overridden = options.extensionsOverride({ extensions: [], errors: [], runtime: {} });
  assert.deepEqual(seenOverrideOrder, ["contributor"]);
  assert.ok(overridden);
});

test("buildSessionResourceLoaderOptions isolates chatOnly subagents and omits contributors", () => {
  const contributedFactory = () => {};
  const options = buildSessionResourceLoaderOptions({
    policy: fakePolicy({
      kind: "subagent",
      chatOnly: true,
      loadExtensions: false,
      loadSkills: false,
      subagentResources: {
        tools: [],
        loadExtensions: false,
        loadSkills: false,
        appendSystemPrompt: ["Concise only."],
      },
    }),
    settingsManager: { getDefaultTools: () => [] },
    approvalController: { mode: "full" },
    explainApproval: async () => null,
    getAllowedToolNames: () => null,
    contributors: [
      {
        key: "test-workflow",
        createExtensionFactory: () => contributedFactory,
      },
    ],
  });

  assert.equal(options.noExtensions, true);
  assert.equal(options.noSkills, true);
  assert.equal(options.systemPrompt, " ");
  assert.deepEqual(options.appendSystemPrompt, ["Concise only."]);
  assert.equal(options.extensionFactories.includes(contributedFactory), false);
});

test("buildSessionResourceLoaderOptions preserves InlineExtension objects (such as built-in subagents)", () => {
  const inlineExtensionObject = {
    name: "pi-web-subagents",
    hidden: true,
    factory: () => {},
  };
  const options = buildSessionResourceLoaderOptions({
    policy: fakePolicy(),
    settingsManager: { getDefaultTools: () => [] },
    approvalController: { mode: "full" },
    explainApproval: async () => null,
    getAllowedToolNames: () => null,
    contributors: [
      {
        key: "built-in-subagents",
        createExtensionFactory: () => inlineExtensionObject,
      },
    ],
  });

  assert.ok(options.extensionFactories.includes(inlineExtensionObject));
  assert.notEqual(options.extensionFactories.at(-1), inlineExtensionObject);
});
