import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const {
  readToolPolicy,
  resolveEffectiveSessionTools,
  resolveToolPolicy,
  writeDefaultPluginToolsEnabled,
  writeToolPolicy,
} = await createJiti(import.meta.url).import("./tool-policy.ts");

function makeTempPolicy() {
  const dir = mkdtempSync(join(tmpdir(), "pi-tool-policy-"));
  return {
    dir,
    filePath: join(dir, "pi-web-tool-policy.json"),
    projectA: join(dir, "project-a"),
    projectB: join(dir, "project-b"),
  };
}

test("default policy enables core coding tools and keeps plugin/extra tools opt-in", () => {
  const { dir, filePath, projectA } = makeTempPolicy();
  try {
    const policy = readToolPolicy(filePath);
    assert.equal(policy.defaultPluginEnabled, false);

    const registered = [
      "read",
      "bash",
      "powershell",
      "edit",
      "write",
      "grep",
      "find",
      "ls",
      "web_search",
      "custom_plugin",
    ];
    const effective = resolveEffectiveSessionTools({
      registeredToolNames: registered,
      policy,
      projectRoot: projectA,
    });
    assert.deepEqual(effective, ["read", "bash", "edit", "write"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("global and project overrides resolve with project precedence and isolate across projects", () => {
  const { dir, filePath, projectA, projectB } = makeTempPolicy();
  try {
    writeToolPolicy(["web_search"], projectA, "global", true, filePath);
    writeToolPolicy(["web_search"], projectB, "project", false, filePath);
    writeToolPolicy(["custom_plugin", "grep"], projectA, "project", true, filePath);

    const policy = readToolPolicy(filePath);
    assert.deepEqual(resolveToolPolicy(policy, "web_search", projectA), {
      globalEnabled: true,
      projectOverride: "inherit",
      effectiveEnabled: true,
    });
    assert.deepEqual(resolveToolPolicy(policy, "web_search", projectB), {
      globalEnabled: true,
      projectOverride: "disabled",
      effectiveEnabled: false,
    });
    assert.deepEqual(resolveToolPolicy(policy, "custom_plugin", projectA), {
      globalEnabled: false,
      projectOverride: "enabled",
      effectiveEnabled: true,
    });
    assert.deepEqual(resolveToolPolicy(policy, "custom_plugin", projectB), {
      globalEnabled: false,
      projectOverride: "inherit",
      effectiveEnabled: false,
    });

    // Restoring inheritance removes project override.
    writeToolPolicy(["web_search"], projectB, "project", "inherit", filePath);
    const updated = readToolPolicy(filePath);
    assert.equal(resolveToolPolicy(updated, "web_search", projectB).projectOverride, "inherit");
    assert.equal(resolveToolPolicy(updated, "web_search", projectB).effectiveEnabled, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("defaultPluginEnabled switches opt-in behavior for unconfigured plugin tools", () => {
  const { dir, filePath, projectA } = makeTempPolicy();
  try {
    writeDefaultPluginToolsEnabled(true, filePath);
    const policy = readToolPolicy(filePath);
    assert.equal(policy.defaultPluginEnabled, true);
    assert.equal(resolveToolPolicy(policy, "new_plugin_tool", projectA).effectiveEnabled, true);
    assert.equal(resolveToolPolicy(policy, "grep", projectA).effectiveEnabled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("explicit session tool list overrides global/project policy including 0 tools and plugin-only lists", () => {
  const { dir, filePath, projectA } = makeTempPolicy();
  try {
    const policy = readToolPolicy(filePath);
    const registered = ["read", "bash", "edit", "write", "web_search", "custom_plugin"];

    assert.deepEqual(
      resolveEffectiveSessionTools({
        registeredToolNames: registered,
        sessionToolNames: [],
        policy,
        projectRoot: projectA,
      }),
      [],
    );

    assert.deepEqual(
      resolveEffectiveSessionTools({
        registeredToolNames: registered,
        sessionToolNames: ["web_search", "custom_plugin", "unregistered_tool"],
        policy,
        projectRoot: projectA,
      }),
      ["web_search", "custom_plugin"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("malformed tool policy file fails closed instead of resetting silently", () => {
  const { dir, filePath } = makeTempPolicy();
  try {
    writeFileSync(filePath, JSON.stringify({ version: 2, global: {} }));
    assert.throws(() => readToolPolicy(filePath), /Invalid tool policy configuration/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
