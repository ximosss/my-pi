import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { createSubagentExtension, preferPiWebSubagentExtension } = await createJiti(
  import.meta.url,
).import("./subagent-extension.ts");

async function loadTools(runtime, getProfiles = () => [], isEnabled = () => true) {
  const tools = new Map();
  const sent = [];
  const listeners = new Map();
  const extension = createSubagentExtension(runtime, getProfiles, isEnabled);
  await extension.factory({
    registerTool(tool) {
      tools.set(tool.name, tool);
    },
    sendMessage(message, options) {
      sent.push({ message, options });
    },
    on(event, handler) {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
      return () => {
        const idx = list.indexOf(handler);
        if (idx !== -1) list.splice(idx, 1);
      };
    },
  });
  return { tools, sent, listeners };
}

function run(overrides = {}) {
  return {
    sessionId: "child-session",
    sessionPath: "/tmp/child.jsonl",
    parentSessionId: "parent-session",
    parentToolCallId: "tool-call",
    profile: "explore",
    description: "Find parser",
    task: "Find the parser",
    runInBackground: false,
    status: "running",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

test("integrated extension exposes the legacy-compatible tool names", async () => {
  const tools = new Map();
  const extension = createSubagentExtension(
    {
      async start(request) {
        const running = {
          sessionId: "child-session",
          sessionPath: "/tmp/child.jsonl",
          parentSessionId: "parent-session",
          parentToolCallId: request.parentToolCallId,
          profile: request.profile,
          description: request.description,
          task: request.task,
          runInBackground: true,
          status: "running",
          createdAt: "2026-01-01T00:00:00.000Z",
        };
        return {
          run: running,
          completion: Promise.resolve({
            ...running,
            status: "completed",
            completedAt: "2026-01-01T00:01:00.000Z",
            result: "Done",
          }),
        };
      },
      async get() {
        return null;
      },
      async steer() {},
      async notifyParent() {},
    },
    () => [],
  );
  await extension.factory({
    registerTool(tool) {
      tools.set(tool.name, tool);
    },
    sendMessage() {},
  });

  assert.deepEqual([...tools.keys()], ["Agent", "get_subagent_result", "steer_subagent"]);
  const result = await tools.get("Agent").execute(
    "tool-call",
    {
      subagent_type: "explore",
      prompt: "Find the parser",
      input_files: ["docs/parser.md"],
      description: "Find parser",
      run_in_background: true,
    },
    undefined,
    undefined,
    { sessionManager: { getSessionId: () => "parent-session" } },
  );
  assert.equal(result.details.kind, "pi-web-subagent");
  assert.equal(result.details.sessionId, "child-session");
});

test("integrated extension registers no tools while its feature is disabled", async () => {
  let enabled = false;
  const runtime = {
    async start() {
      throw new Error("unused");
    },
    async get() {
      return null;
    },
    async steer() {},
    async notifyParent() {},
  };
  const extension = createSubagentExtension(
    runtime,
    () => [],
    () => enabled,
  );
  const disabledTools = new Map();
  await extension.factory({
    registerTool(tool) {
      disabledTools.set(tool.name, tool);
    },
  });
  assert.deepEqual([...disabledTools], []);

  enabled = true;
  const enabledTools = new Map();
  await extension.factory({
    registerTool(tool) {
      enabledTools.set(tool.name, tool);
    },
  });
  assert.deepEqual([...enabledTools.keys()], ["Agent", "get_subagent_result", "steer_subagent"]);
});

test("Agent tool description lists enabled effective profiles and refreshes when its factory reloads", async () => {
  const runtime = {
    async start() {
      throw new Error("unused");
    },
    async get() {
      return null;
    },
    async steer() {},
    async notifyParent() {},
  };
  let profiles = [
    {
      name: "explore",
      displayName: "Explore",
      description: "Inspect the codebase",
      systemPrompt: "Explore",
      tools: ["read", "grep"],
      inheritContext: false,
      runInBackground: false,
      enabled: true,
      scope: "builtin",
    },
    {
      name: "disabled-agent",
      displayName: "Disabled agent",
      description: "Must stay hidden",
      systemPrompt: "Disabled",
      tools: [],
      model: "provider/hidden",
      inheritContext: false,
      runInBackground: false,
      enabled: false,
      scope: "project",
    },
  ];
  const extension = createSubagentExtension(runtime, () => profiles);

  const firstTools = new Map();
  await extension.factory({
    registerTool(tool) {
      firstTools.set(tool.name, tool);
    },
    sendMessage() {},
  });
  const first = firstTools.get("Agent");
  assert.match(first.description, /- explore: Inspect the codebase \(Tools: read, grep\)/);
  assert.doesNotMatch(first.description, /disabled-agent|Must stay hidden/);
  assert.match(first.parameters.properties.subagent_type.description, /Available types: explore/);

  profiles = [
    {
      name: "reviewer",
      displayName: "Reviewer",
      description: "Review a change",
      systemPrompt: "Review",
      tools: [],
      model: "provider/review-model",
      inheritContext: false,
      runInBackground: false,
      enabled: true,
      scope: "project",
    },
  ];
  const reloadedTools = new Map();
  await extension.factory({
    registerTool(tool) {
      reloadedTools.set(tool.name, tool);
    },
    sendMessage() {},
  });
  const reloaded = reloadedTools.get("Agent");
  assert.match(
    reloaded.description,
    /- reviewer: Review a change \(Tools: none; Model: provider\/review-model\)/,
  );
  assert.doesNotMatch(reloaded.description, /explore/);
  assert.match(
    reloaded.parameters.properties.subagent_type.description,
    /Available types: reviewer/,
  );
});

test("integrated extension removes a legacy extension that owns the same tools", () => {
  const host = {
    path: "<inline:pi-web-subagents>",
    tools: new Map([
      ["Agent", {}],
      ["get_subagent_result", {}],
      ["steer_subagent", {}],
    ]),
  };
  const legacy = {
    path: "/tmp/pi-subagents/index.ts",
    tools: new Map([
      ["Agent", {}],
      ["get_subagent_result", {}],
      ["steer_subagent", {}],
    ]),
  };
  const other = { path: "/tmp/other.ts", tools: new Map([["search", {}]]) };
  const lookalike = {
    path: "/tmp/unrelated/index.ts",
    tools: new Map([
      ["Agent", {}],
      ["get_subagent_result", {}],
      ["steer_subagent", {}],
      ["custom", {}],
    ]),
  };
  const result = preferPiWebSubagentExtension({
    extensions: [legacy, lookalike, host, other],
    errors: [
      { path: legacy.path, error: "duplicate" },
      { path: other.path, error: "other" },
    ],
  });

  assert.deepEqual(
    result.extensions.map((extension) => extension.path),
    [lookalike.path, host.path, other.path],
  );
  assert.deepEqual(
    result.errors.map((error) => error.path),
    [other.path],
  );
});

test("integrated extension removes recognized legacy extensions with any reserved tool", () => {
  const host = {
    path: "<inline:pi-web-subagents>",
    tools: new Map([
      ["Agent", {}],
      ["get_subagent_result", {}],
      ["steer_subagent", {}],
    ]),
  };
  for (const toolName of ["Agent", "get_subagent_result", "steer_subagent"]) {
    const legacy = {
      path: "/tmp/pi-subagents/index.ts",
      tools: new Map([
        [toolName, {}],
        ["other", {}],
      ]),
    };
    const result = preferPiWebSubagentExtension({
      extensions: [legacy, host],
      errors: [
        {
          path: host.path,
          error: `Tool "${toolName}" conflicts with ${legacy.path}`,
        },
      ],
    });
    assert.deepEqual(result.extensions, [host]);
    assert.deepEqual(result.errors, []);
  }
});

test("foreground Agent streams updates and returns the completed result", async () => {
  const updates = [];
  let request;
  const { tools } = await loadTools({
    async start(value) {
      request = value;
      value.onUpdate(run({ status: "running" }));
      return {
        run: run(),
        completion: Promise.resolve(
          run({
            status: "completed",
            completedAt: "2026-01-01T00:01:00.000Z",
            result: "Parser is in lib/parser.ts",
          }),
        ),
      };
    },
    async get() {
      return null;
    },
    async steer() {},
  });
  const result = await tools.get("Agent").execute(
    "tool-call",
    {
      subagent_type: "explore",
      prompt: "Find the parser",
      input_files: ["docs/parser.md"],
      description: "Find parser",
    },
    undefined,
    (update) => updates.push(update),
    { sessionManager: { getSessionId: () => "parent-session" } },
  );

  assert.equal(request.parentToolCallId, "tool-call");
  assert.equal(request.task, "Find the parser");
  assert.deepEqual(request.inputFiles, ["docs/parser.md"]);
  assert.equal(updates[0].details.status, "running");
  assert.equal(result.content[0].text, "Parser is in lib/parser.ts");
  assert.equal(result.details.status, "completed");
  assert.equal(result.isError, undefined);
});

test("foreground Agent reports startup and execution failures as tool errors", async () => {
  const { tools: startFailureTools } = await loadTools({
    async start() {
      throw new Error("profile missing");
    },
    async get() {
      return null;
    },
    async steer() {},
  });
  const startup = await startFailureTools
    .get("Agent")
    .execute("tool-call", { prompt: "task", description: "desc" }, undefined, undefined, {
      sessionManager: { getSessionId: () => "parent-session" },
    });
  assert.equal(startup.isError, true);
  assert.equal(startup.content[0].text, "profile missing");

  const { tools: runFailureTools } = await loadTools({
    async start() {
      return {
        run: run(),
        completion: Promise.resolve(run({ status: "failed", error: "model failed" })),
      };
    },
    async get() {
      return null;
    },
    async steer() {},
  });
  const failure = await runFailureTools
    .get("Agent")
    .execute("tool-call", { prompt: "task", description: "desc" }, undefined, undefined, {
      sessionManager: { getSessionId: () => "parent-session" },
    });
  assert.equal(failure.isError, true);
  assert.match(failure.content[0].text, /model failed/);
});

test("Agent resume routes the prompt to the existing-session runtime", async () => {
  let resumed;
  const { tools } = await loadTools({
    async start() {
      throw new Error("must use resume");
    },
    async resume(request) {
      resumed = request;
      return {
        run: run({ sessionId: "existing", runInBackground: false }),
        completion: Promise.resolve(
          run({ sessionId: "existing", status: "completed", result: "continued" }),
        ),
      };
    },
    async get() {
      return null;
    },
    async steer() {},
  });
  const result = await tools
    .get("Agent")
    .execute(
      "tool-call",
      { resume: "existing", prompt: "Continue the review", description: "Continue review" },
      undefined,
      undefined,
      { sessionManager: { getSessionId: () => "parent-session" } },
    );
  assert.equal(resumed.sessionId, "existing");
  assert.equal(resumed.task, "Continue the review");
  assert.equal(result.content[0].text, "continued");
});

test("background Agent returns immediately and delegates one completion notification", async () => {
  let finish;
  const notifications = [];
  const completion = new Promise((resolve) => {
    finish = resolve;
  });
  const { tools, sent } = await loadTools({
    async start() {
      return { run: run({ runInBackground: true }), completion };
    },
    async get() {
      return null;
    },
    async steer() {},
    async notifyParent(completed) {
      notifications.push(completed);
    },
  });
  const result = await tools
    .get("Agent")
    .execute(
      "tool-call",
      { prompt: "task", description: "desc", run_in_background: true },
      undefined,
      undefined,
      { sessionManager: { getSessionId: () => "parent-session" } },
    );
  assert.match(result.content[0].text, /started in background/);
  assert.equal(sent.length, 0);

  finish(run({ runInBackground: true, status: "completed", result: "done" }));
  await completion;
  await Promise.resolve();
  assert.equal(sent.length, 0);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].result, "done");
});

test("get_subagent_result covers missing, running, completed, failed, and aborted runs", async () => {
  let current = null;
  const { tools } = await loadTools({
    async start() {
      throw new Error("unused");
    },
    async get() {
      return current;
    },
    async steer() {},
  });
  const tool = tools.get("get_subagent_result");

  let result = await tool.execute("call", { agent_id: "missing" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /not found/);

  current = run();
  result = await tool.execute("call", { agent_id: "child-session" });
  assert.equal(result.details.status, "running");
  assert.equal(result.content[0].text, "Subagent child-session is running.");

  current = run({ status: "completed", result: "done" });
  result = await tool.execute("call", { agent_id: "child-session" });
  assert.equal(result.content[0].text, "done");

  current = run({ status: "failed", error: "boom" });
  result = await tool.execute("call", { agent_id: "child-session" });
  assert.match(result.content[0].text, /boom/);
  assert.equal(result.isError, true);

  current = run({ status: "aborted" });
  result = await tool.execute("call", { agent_id: "child-session" });
  assert.match(result.content[0].text, /was stopped/);

  current = run({ status: "interrupted" });
  result = await tool.execute("call", { agent_id: "child-session" });
  assert.match(result.content[0].text, /interrupted before completion/);
});

test("get_subagent_result wait honors abort signals", async () => {
  const { tools } = await loadTools({
    async start() {
      throw new Error("unused");
    },
    async get() {
      return run();
    },
    async steer() {},
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    tools
      .get("get_subagent_result")
      .execute("call", { agent_id: "child-session", wait: true }, controller.signal),
    /Result wait aborted/,
  );
});

test("steer_subagent returns success and runtime failures", async () => {
  const calls = [];
  const { tools } = await loadTools({
    async start() {
      throw new Error("unused");
    },
    async get() {
      return null;
    },
    async steer(id, message) {
      calls.push([id, message]);
      if (message === "fail") throw new Error("not running");
    },
  });
  const tool = tools.get("steer_subagent");
  const success = await tool.execute("call", { agent_id: "child-session", message: "focus" });
  assert.deepEqual(calls[0], ["child-session", "focus"]);
  assert.match(success.content[0].text, /sent/);

  const failure = await tool.execute("call", { agent_id: "child-session", message: "fail" });
  assert.equal(failure.isError, true);
  assert.equal(failure.content[0].text, "not running");
});

test("legacy preference leaves unrelated and partial-overlap extensions intact", () => {
  const host = { path: "<inline:pi-web-subagents>", tools: new Map() };
  const partial = { path: "/tmp/partial.ts", tools: new Map([["Agent", {}]]) };
  const base = { extensions: [host, partial], errors: [] };
  assert.equal(preferPiWebSubagentExtension(base), base);

  const noHost = { extensions: [partial], errors: [] };
  assert.equal(preferPiWebSubagentExtension(noHost), noHost);
});

test("agent_end waits until all active background subagents finish and notify the parent", async () => {
  let finishFirst;
  let finishSecond;
  const firstCompletion = new Promise((resolve) => {
    finishFirst = resolve;
  });
  const secondCompletion = new Promise((resolve) => {
    finishSecond = resolve;
  });
  const notifications = [];
  let startCount = 0;
  const { tools, listeners } = await loadTools({
    async start(request) {
      startCount += 1;
      const id = `child-${startCount}`;
      return {
        run: run({
          sessionId: id,
          parentToolCallId: request.parentToolCallId,
          runInBackground: true,
        }),
        completion: startCount === 1 ? firstCompletion : secondCompletion,
      };
    },
    async get() {
      return null;
    },
    async steer() {},
    async notifyParent(completed) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      notifications.push(completed.sessionId);
    },
  });
  const ctx = {
    sessionManager: { getSessionId: () => "parent-session" },
    signal: new AbortController().signal,
  };
  await tools
    .get("Agent")
    .execute(
      "tc-1",
      { prompt: "t1", description: "d1", run_in_background: true },
      undefined,
      undefined,
      ctx,
    );
  await tools
    .get("Agent")
    .execute(
      "tc-2",
      { prompt: "t2", description: "d2", run_in_background: true },
      undefined,
      undefined,
      ctx,
    );

  const agentEndHandlers = listeners.get("agent_end") ?? [];
  assert.equal(agentEndHandlers.length, 1);

  let agentEndSettled = false;
  const waiting = Promise.all(
    agentEndHandlers.map((fn) => fn({ type: "agent_end", messages: [] }, ctx)),
  ).then(() => {
    agentEndSettled = true;
  });

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(agentEndSettled, false, "main agent must not finish while subagents are running");

  finishFirst(
    run({
      sessionId: "child-1",
      parentToolCallId: "tc-1",
      runInBackground: true,
      status: "completed",
      completedAt: "2026-01-01T00:01:00.000Z",
      result: "r1",
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(
    agentEndSettled,
    false,
    "main agent must keep waiting until the second subagent finishes",
  );
  assert.deepEqual(notifications, ["child-1"]);

  finishSecond(
    run({
      sessionId: "child-2",
      parentToolCallId: "tc-2",
      runInBackground: true,
      status: "completed",
      completedAt: "2026-01-01T00:02:00.000Z",
      result: "r2",
    }),
  );
  await waiting;
  assert.equal(agentEndSettled, true);
  assert.deepEqual(notifications, ["child-1", "child-2"]);
});

test("agent_end stops waiting immediately on parent abort or assistant error stopReason", async () => {
  const neverResolves = new Promise(() => {});
  const { tools, listeners } = await loadTools({
    async start(request) {
      return {
        run: run({
          sessionId: "child-slow",
          parentToolCallId: request.parentToolCallId,
          runInBackground: true,
        }),
        completion: neverResolves,
      };
    },
    async get() {
      return null;
    },
    async steer() {},
    async notifyParent() {},
  });
  const controller = new AbortController();
  const ctx = {
    sessionManager: { getSessionId: () => "parent-session" },
    signal: controller.signal,
  };
  await tools
    .get("Agent")
    .execute(
      "tc-slow",
      { prompt: "slow", description: "slow", run_in_background: true },
      undefined,
      undefined,
      ctx,
    );

  const [handler] = listeners.get("agent_end");
  // Error stopReason returns immediately without blocking
  await handler({ type: "agent_end", messages: [{ role: "assistant", stopReason: "error" }] }, ctx);

  // Aborting signal unblocks wait immediately
  const waitPromise = handler(
    { type: "agent_end", messages: [{ role: "assistant", stopReason: "stop" }] },
    ctx,
  );
  controller.abort();
  await waitPromise;
});

test("get_subagent_result handles queued status and suppresses duplicate notification once consumed", async () => {
  let finish;
  const completion = new Promise((resolve) => {
    finish = resolve;
  });
  const notifications = [];
  let current = run({ status: "queued", runInBackground: true });
  const { tools } = await loadTools({
    async start() {
      return { run: current, completion };
    },
    async get() {
      return current;
    },
    async steer() {},
    async notifyParent(completed) {
      notifications.push(completed);
    },
  });
  const ctx = { sessionManager: { getSessionId: () => "parent-session" } };
  await tools
    .get("Agent")
    .execute(
      "tc-q",
      { prompt: "task", description: "desc", run_in_background: true },
      undefined,
      undefined,
      ctx,
    );

  const queuedCheck = await tools
    .get("get_subagent_result")
    .execute("check-1", { agent_id: "child-session", wait: false });
  assert.equal(queuedCheck.isError, undefined);
  assert.equal(queuedCheck.content[0].text, "Subagent child-session is queued.");

  const completed = run({
    status: "completed",
    runInBackground: true,
    completedAt: "2026-01-01T00:01:00.000Z",
    result: "final",
  });
  current = completed;
  const readResult = await tools
    .get("get_subagent_result")
    .execute("check-2", { agent_id: "child-session", wait: false });
  assert.equal(readResult.content[0].text, "final");

  finish(completed);
  await completion;
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(
    notifications.length,
    0,
    "consumed subagent result should not trigger duplicate notification",
  );
});
