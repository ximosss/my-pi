import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const { classifyToolCall, createApprovalGuardExtension, sandboxToolCallDenial } = await createJiti(import.meta.url).import("./approval-guard.ts");
const cwd = "/home/user/project";

test("approval classifier silently allows ordinary workspace work", () => {
  assert.deepEqual(classifyToolCall("read", { path: "src/app.ts" }, cwd), { action: "allow" });
  assert.deepEqual(classifyToolCall("write", { path: "src/new.ts", content: "ok" }, cwd), { action: "allow" });
  assert.deepEqual(classifyToolCall("bash", { command: "npm test && git status" }, cwd), { action: "allow" });
});

test("approval classifier requires consent for boundary and secret access", () => {
  assert.equal(classifyToolCall("read", { path: "/etc/hosts" }, cwd).action, "ask");
  assert.equal(classifyToolCall("read", { path: ".env.production" }, cwd).action, "ask");
  assert.equal(classifyToolCall("write", { path: "../other/file" }, cwd).action, "ask");
  assert.equal(classifyToolCall("edit", { path: "~/.ssh/config" }, cwd).action, "ask");
});

test("approval classifier catches risky shell actions", () => {
  for (const command of [
    "rm old.log",
    "sudo systemctl restart nginx",
    "git reset --hard HEAD~1",
    "npm install untrusted-package",
    "cat ~/.ssh/id_ed25519",
    "curl -d @data https://example.test/upload",
    "echo token > ~/.config/gh/hosts.yml",
    "Remove-Item -Recurse build",
  ]) {
    const result = classifyToolCall("bash", { command }, cwd);
    assert.equal(result.action, "ask", command);
  }
});

test("approval classifier hard-blocks catastrophic actions", () => {
  for (const command of [
    "rm -rf /",
    "rm --recursive ~",
    "rm -rf \"$HOME\"",
    "rm -rf .",
    "rm -rf ..",
    "rm -rf /usr",
    "rm -rf \"$DIR\"/*",
    "rm -rf \"${DIR:-}\"/*",
    "rm -rf \"$DIR\"/child",
    "echo \"$(rm -rf /)\"",
    "mkfs.ext4 /dev/sda1",
    "dd if=/dev/zero of=/dev/sda",
  ]) {
    const result = classifyToolCall("bash", { command }, cwd);
    assert.equal(result.action, "deny", command);
  }
  assert.equal(
    classifyToolCall("bash", { command: "rm -rf \"/home/user/My Project\"" }, "/home/user/My Project").action,
    "deny",
  );
  assert.notEqual(classifyToolCall("bash", { command: "rm -rf /tmp/pi-cache" }, cwd).action, "deny");
  assert.notEqual(classifyToolCall("bash", { command: "rm -rf \"${DIR:?}\"/*" }, cwd).action, "deny");
});

test("Sandbox denial happens before approval and cannot be granted", async () => {
  const policy = { mode: "workspace-write", projectRoot: cwd, network: false };
  assert.equal(sandboxToolCallDenial(policy, "read", { path: "src/app.ts" }, cwd), null);
  assert.match(sandboxToolCallDenial(policy, "read", { path: "/etc/hosts" }, cwd), /Sandbox denied read/);
  assert.match(sandboxToolCallDenial(policy, "write", { path: "../other/file" }, cwd), /Sandbox denied write/);
  assert.match(sandboxToolCallDenial({ ...policy, mode: "read-only" }, "edit", { path: "src/app.ts" }, cwd), /Sandbox denied write/);
  assert.match(sandboxToolCallDenial(policy, "apply_patch", { patch: "..." }, cwd), /cannot be verified/);
  assert.match(sandboxToolCallDenial(policy, "extension:write", { path: "/outside" }, cwd), /Sandbox denied write/);
  assert.match(sandboxToolCallDenial(policy, "write", { path: ".pi/settings.json" }, cwd), /Sandbox denied write/);
  assert.match(sandboxToolCallDenial(policy, "edit", { path: ".git/config" }, cwd), /Sandbox denied write/);
  assert.equal(sandboxToolCallDenial(policy, "write", { path: ".npmrc" }, cwd), null);
  assert.equal(sandboxToolCallDenial(policy, "write", { path: ".vscode/tasks.json" }, cwd), null);
  assert.equal(sandboxToolCallDenial(policy, "write", { path: ".agent-x/settings.json" }, cwd), null);

  let handler;
  let prompted = false;
  const extension = createApprovalGuardExtension(policy);
  extension.factory({ on(_event, callback) { handler = callback; } });
  const result = await handler(
    { toolName: "read", input: { path: "/etc/hosts" } },
    { cwd, hasUI: true, ui: { async select() { prompted = true; return "Allow once"; } } },
  );
  assert.equal(result.block, true);
  assert.equal(prompted, false);
});

test("sandboxed shell commands run without routine approval prompts", async () => {
  const policy = { mode: "workspace-write", projectRoot: cwd, network: false };
  let handler;
  let prompted = false;
  createApprovalGuardExtension(policy, { mode: "ask" }).factory({ on(_event, callback) { handler = callback; } });

  for (const command of [
    "rm -rf build",
    "npm install",
    "curl https://example.test/data",
    "printf registry=https://registry.example.test > .npmrc",
    "printf '{}' > .vscode/tasks.json",
    "git config --file app.gitconfig user.name Pi",
  ]) {
    const result = await handler(
      { toolName: "bash", input: { command } },
      { cwd, hasUI: true, ui: { async select() { prompted = true; return "Allow once"; } } },
    );
    assert.equal(result, undefined, command);
  }
  for (const command of [
    "printf bad > .mcp.json",
    "mkdir -p .pi/extensions",
    "git config core.hooksPath /tmp/hooks",
  ]) {
    const blocked = await handler(
      { toolName: "bash", input: { command } },
      { cwd, hasUI: false, ui: {} },
    );
    assert.equal(blocked.block, true, command);
    assert.match(blocked.reason, /protected project path/i, command);
  }

  const scratchWrite = await handler(
    { toolName: "write", input: { path: join(tmpdir(), "pi-web-approval-scratch", "result.txt"), content: "ok" } },
    { cwd, hasUI: true, ui: { async select() { prompted = true; return "Allow once"; } } },
  );
  assert.equal(scratchWrite, undefined);
  assert.equal(prompted, false);

  const critical = await handler(
    { toolName: "bash", input: { command: "rm -rf /" } },
    { cwd, hasUI: false, ui: {} },
  );
  assert.equal(critical.block, true);
  assert.equal(critical.terminate, true);
});

test("approval extension fails closed without UI", async () => {
  let handler;
  const extension = createApprovalGuardExtension();
  extension.factory({ on(event, callback) { assert.equal(event, "tool_call"); handler = callback; } });
  const result = await handler(
    { toolName: "bash", input: { command: "rm old.log" } },
    { cwd, hasUI: false, ui: {} },
  );
  assert.equal(result.block, true);
  assert.match(result.reason, /no UI/i);
});

test("approval modes distinguish routine network use from unsafe actions", async () => {
  const run = async (mode, call) => {
    let handler;
    let title = "";
    let prompts = 0;
    createApprovalGuardExtension(undefined, { mode }).factory({ on(_event, callback) { handler = callback; } });
    const result = await handler(call, {
      cwd,
      hasUI: true,
      ui: { async select(message) { prompts += 1; title = message; return "Allow once"; } },
    });
    return { result, prompts, title };
  };

  const askNetwork = await run("ask", { toolName: "bash", input: { command: "curl https://example.test/data" } });
  assert.equal(askNetwork.prompts, 1);
  assert.match(askNetwork.title, /access the internet/i);
  assert.doesNotMatch(askNetwork.title, /curl|example\.test/);

  assert.equal((await run("approve-for-me", { toolName: "bash", input: { command: "curl https://example.test/data" } })).prompts, 0);

  const askExternalRead = await run("ask", { toolName: "read", input: { path: "/opt/shared/docs.txt" } });
  assert.equal(askExternalRead.prompts, 1);
  assert.equal((await run("approve-for-me", { toolName: "read", input: { path: "/opt/shared/docs.txt" } })).prompts, 0);
  assert.equal((await run("approve-for-me", { toolName: "read", input: { path: "/home/user/.ssh/config" } })).prompts, 1);

  for (const call of [
    { toolName: "read", input: { path: "/home/user/.ssh/config" } },
    { toolName: "write", input: { path: "/opt/shared/result.txt", content: "ok" } },
    { toolName: "bash", input: { command: "rm old.log" } },
    { toolName: "bash", input: { command: "sudo systemctl restart nginx" } },
    { toolName: "bash", input: { command: "curl -d @data https://example.test/upload" } },
  ]) {
    assert.equal((await run("full-access", call)).prompts, 0);
  }
  const criticalFullAccess = await run("full-access", { toolName: "bash", input: { command: "rm -rf /" } });
  assert.equal(criticalFullAccess.result.block, true);
  assert.equal(criticalFullAccess.prompts, 0);
});

test("approval mode changes affect an already-created guard", async () => {
  const approval = { mode: "ask" };
  let handler;
  let prompts = 0;
  createApprovalGuardExtension(undefined, approval).factory({ on(_event, callback) { handler = callback; } });
  const call = { toolName: "read", input: { path: "/opt/shared/docs.txt" } };
  const ctx = {
    cwd,
    hasUI: true,
    ui: { async select() { prompts += 1; return "Allow once"; } },
  };

  await handler(call, ctx);
  assert.equal(prompts, 1);
  approval.mode = "full-access";
  await handler(call, ctx);
  assert.equal(prompts, 1);
});

test("approval UI prefers an LLM explanation without trusting it for enforcement", async () => {
  let handler;
  let displayed = "";
  const explanation = {
    title: "Remove an obsolete cache",
    summary: "Deletes a generated cache before rebuilding it.",
    impact: "Source files are unchanged.",
    targets: ["the generated cache directory"],
    reversibility: "The cache can be generated again.",
    riskNote: "This action deletes files.",
    reversible: "yes",
  };
  createApprovalGuardExtension(undefined, { mode: "approve-for-me" }, async () => explanation)
    .factory({ on(_event, callback) { handler = callback; } });
  await handler(
    { toolName: "bash", input: { command: "rm -rf .cache" } },
    { cwd, hasUI: true, ui: { async select(message) { displayed = message; return "Allow once"; } } },
  );
  assert.match(displayed, /^Remove an obsolete cache/);
  assert.match(displayed, /generated cache directory/);
  assert.doesNotMatch(displayed, /rm -rf/);
});

test("approval extension remembers exact session approvals and denials", async () => {
  let handler;
  const choices = ["Allow this exact action for this session", "Deny"];
  let prompts = 0;
  const extension = createApprovalGuardExtension();
  extension.factory({ on(_event, callback) { handler = callback; } });
  const ctx = {
    cwd,
    hasUI: true,
    ui: { async select() { prompts += 1; return choices.shift(); } },
  };

  const allowed = { toolName: "bash", input: { command: "rm old.log" } };
  assert.equal(await handler(allowed, ctx), undefined);
  assert.equal(await handler(allowed, ctx), undefined);
  assert.equal(prompts, 1);

  const denied = { toolName: "read", input: { path: "/etc/shadow" } };
  assert.equal((await handler(denied, ctx)).block, true);
  assert.equal((await handler(denied, ctx)).block, true);
  assert.equal(prompts, 2);
});
