import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { AgentSessionWrapper } = await jiti.import("./rpc-manager.ts");

test("get_tools preserves the SDK tool definition fields", async () => {
  const source = await readFile(
    new URL("./runtime/command-dispatcher.ts", import.meta.url),
    "utf8",
  );
  const getToolsSource = source.slice(
    source.indexOf('case "get_tools"'),
    source.indexOf('case "get_commands"'),
  );

  assert.match(getToolsSource, /\.getAllTools\(\)/);
  assert.match(getToolsSource, /\.\.\.t,/);
  assert.match(getToolsSource, /active: active\.has\(t\.name\)/);
});

test("RPC session startup preloads extension-registered providers before restoring models", async () => {
  const source = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const startupSource = source.slice(source.indexOf("export async function startRpcSession"));

  assert.match(startupSource, /createAgentSessionServices\(/);
  assert.match(startupSource, /createAgentSessionFromServices\(/);
  assert.doesNotMatch(startupSource, /await createAgentSession\(/);
});

test("built-in subagents persist their selected resource policy", async () => {
  const source = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const policySource = await readFile(
    new URL("./policy/effective-session-policy.ts", import.meta.url),
    "utf8",
  );
  const pipelineSource = await readFile(
    new URL("./runtime/session-extension-pipeline.ts", import.meta.url),
    "utf8",
  );
  const subagentServiceSource = await readFile(
    new URL("./workflows/subagent-service.ts", import.meta.url),
    "utf8",
  );
  const subagentSource = await readFile(new URL("./subagent-runtime.ts", import.meta.url), "utf8");
  const startupSource = source.slice(source.indexOf("export async function startRpcSession"));

  assert.match(
    subagentSource,
    /SessionManager\.create\(parent\.cwd, undefined, \{ parentSession: parent\.sessionFile \}\)/,
  );
  assert.match(subagentSource, /appendCustomEntry\(SUBAGENT_META_TYPE/);
  assert.match(subagentSource, /appendCustomEntry\(SUBAGENT_RESULT_TYPE/);
  assert.match(subagentSource, /dependencies\.registerSession\(inner, \{/);
  assert.match(subagentSource, /noExtensions: !profile\.loadExtensions/);
  assert.match(subagentSource, /noSkills: !profile\.loadSkills/);
  assert.match(subagentSource, /excludeTools: \[\.\.\.SUBAGENT_CONTROL_TOOL_NAMES\]/);
  assert.match(subagentSource, /withSubagentExtensionTools\(profile\.tools, extensionToolNames\)/);
  assert.match(subagentSource, /resourceSnapshot:/);
  assert.match(subagentSource, /approvalController[^=]*= \{ mode: parent\.approvalMode \}/);
  assert.match(subagentSource, /createApprovalGuardExtension\(sandboxPolicy, approvalController\)/);
  assert.match(
    subagentSource,
    /appendSessionApprovalMode\(sessionManager, approvalController\.mode\)/,
  );
  assert.match(
    subagentSource,
    /dependencies\.registerSession\(inner, \{[\s\S]*?approvalController,[\s\S]*?\}\)/,
  );
  assert.match(source, /approvalController: options\?\.approvalController/);
  assert.match(policySource, /readSubagentSessionResources\(/);
  assert.match(startupSource, /resolveEffectiveSessionPolicy\(/);
  assert.match(startupSource, /buildSessionResourceLoaderOptions\(/);
  assert.match(pipelineSource, /if \(policy\.subagentResources\)/);
  assert.match(pipelineSource, /appendSystemPrompt: policy\.subagentResources\.appendSystemPrompt/);
  assert.match(pipelineSource, /noExtensions: !policy\.loadExtensions/);
  assert.match(pipelineSource, /noSkills: !policy\.loadSkills/);
  assert.match(
    policySource,
    /subagentResources \|\| sideRelation \? \[\.\.\.SUBAGENT_CONTROL_TOOL_NAMES\] : \[\]/,
  );
  assert.match(
    startupSource,
    /effectivePolicy\.excludedTools\.length > 0\s*\?\s*\{\s*excludeTools:\s*\[\.\.\.effectivePolicy\.excludedTools\],?\s*\}/,
  );
  assert.match(
    startupSource,
    /const toolsOption: string\[\] \| undefined = subagentResources\?\.tools/,
  );
  assert.match(subagentServiceSource, /createSubagentController\(/);
  assert.match(source, /suppressCompletionNotifications: true/);
  assert.match(
    policySource,
    /suppressCompletionNotifications: Boolean\(subagentResources \|\| sideRelation\)/,
  );
  assert.match(
    startupSource,
    /suppressCompletionNotifications: effectivePolicy\.suppressCompletionNotifications/,
  );
  assert.match(
    subagentServiceSource,
    /createSubagentExtension\([\s\S]*?controller\.extensionRuntime,[\s\S]*?\(\) => listSubagentProfiles\(cwd\),[\s\S]*?isBuiltInSubagentsEnabled/,
  );
  assert.match(subagentServiceSource, /preferPiWebSubagentExtension\(/);
});

test("running snapshots expose sessions with suppressed completion notifications", async () => {
  const poolSource = await readFile(
    new URL("./runtime/session-host-pool.ts", import.meta.url),
    "utf8",
  );
  const runningRouteSource = await readFile(
    new URL("../app/api/agent/running/route.ts", import.meta.url),
    "utf8",
  );
  const sessionsRouteSource = await readFile(
    new URL("../app/api/sessions/route.ts", import.meta.url),
    "utf8",
  );
  const snapshotSource = poolSource.slice(
    poolSource.indexOf("export function getCompletionNotificationSuppressedPooledSessionIds"),
  );

  assert.match(
    snapshotSource,
    /session\.isRunning\(\) && session\.hasSuppressedCompletionNotifications\(\)/,
  );
  assert.match(runningRouteSource, /getCompletionNotificationSuppressedRpcSessionIds\(\)/);
  assert.match(sessionsRouteSource, /getCompletionNotificationSuppressedRpcSessionIds\(\)/);
  assert.match(runningRouteSource, /aggregateHostRunningSnapshots\(/);
  assert.match(sessionsRouteSource, /aggregateHostSessions\(/);
  assert.match(runningRouteSource, /snapshot\.completionNotificationSuppressedSessionIds/);
  assert.match(sessionsRouteSource, /aggregated\.completionNotificationSuppressedSessionIds/);
});

test("SessionHostPort maps realSessionId to sessionId and avoids unsafe as-never casts", async () => {
  const rpcSource = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const registrationSource = rpcSource.slice(
    rpcSource.indexOf("export function registerRpcManagerKernelHandlers"),
  );
  assert.match(
    registrationSource,
    /return \{ session: started\.session, sessionId: started\.realSessionId \};/,
  );
  assert.doesNotMatch(registrationSource, /as never/);
});

test("RPC session startup resolves and passes the SDK-native enabled model scope", async () => {
  const source = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const startupSource = source.slice(source.indexOf("export async function startRpcSession"));
  const resolveIndex = startupSource.indexOf("resolveVisibleModels(");
  const createIndex = startupSource.indexOf("createAgentSessionFromServices(");

  assert.ok(resolveIndex >= 0);
  assert.ok(createIndex > resolveIndex);
  assert.match(startupSource, /selectInitialModelScope\(/);
  assert.match(startupSource, /scopedModels: \[\.\.\.scope\.scopedModels\]/);
  assert.match(startupSource, /model: startupModel/);
  assert.match(startupSource, /thinkingLevel: initial\.thinkingLevel/);
});

test("RPC session startup treats only sessions with messages as continuing", async () => {
  const source = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const startupSource = source.slice(source.indexOf("export async function startRpcSession"));

  assert.match(
    startupSource,
    /const hasExistingMessages = branch\.some\(\(entry\) => entry\.type === "message"\)/,
  );
  assert.match(startupSource, /const initial = hasExistingMessages/);
  assert.match(startupSource, /getLatestModelChange\(branch as unknown as SessionEntry\[\]\)/);
  assert.match(startupSource, /model: startupModel/);
  assert.doesNotMatch(startupSource, /const initial = sessionFile/);
  assert.doesNotMatch(startupSource, /sessionManager\.buildSessionContext\(\)/);
});

test("RPC session startup opens an existing session file only once and trusts its cwd", async () => {
  const source = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const startupSource = source.slice(source.indexOf("export async function startRpcSession"));
  const routeSource = await readFile(
    new URL("../app/api/agent/[id]/route.ts", import.meta.url),
    "utf8",
  );
  const eventRouteSource = await readFile(
    new URL("../app/api/agent/[id]/events/route.ts", import.meta.url),
    "utf8",
  );
  const autoNameRouteSource = await readFile(
    new URL("../app/api/sessions/[id]/auto-name/route.ts", import.meta.url),
    "utf8",
  );

  const policySource = await readFile(
    new URL("./policy/effective-session-policy.ts", import.meta.url),
    "utf8",
  );
  assert.equal((startupSource.match(/SessionManager\.open\(/g) ?? []).length, 1);
  assert.match(startupSource, /const sessionCwd = sessionManager\.getCwd\(\)/);
  assert.match(policySource, /projectTrustReloadOptions\(cwd, agentDir\)/);
  assert.match(startupSource, /cwd: sessionCwd/);
  for (const route of [routeSource, eventRouteSource, autoNameRouteSource]) {
    assert.doesNotMatch(route, /SessionManager\.open\(/);
  }
});

test("RPC wrapper avoids per-chunk idle maintenance", async () => {
  const source = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const startSource = source.slice(
    source.indexOf("  start(): void"),
    source.indexOf("  beginExtensionBinding"),
  );

  assert.match(startSource, /IDLE_RESET_EVENT_TYPES\.has\(event\.type\)/);
  assert.doesNotMatch(
    startSource,
    /subscribe\(\(event: AgentEvent\) => \{\s*this\.resetIdleTimer\(\)/,
  );
});

test("normal session teardown paths use graceful extension shutdown", async () => {
  const source = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const dispatcherSource = await readFile(
    new URL("./runtime/command-dispatcher.ts", import.meta.url),
    "utf8",
  );
  const deleteRouteSource = await readFile(
    new URL("../app/api/sessions/[id]/route.ts", import.meta.url),
    "utf8",
  );
  const trustRouteSource = await readFile(
    new URL("../app/api/project-trust/route.ts", import.meta.url),
    "utf8",
  );
  const idleSource = source.slice(
    source.indexOf("  private resetIdleTimer"),
    source.indexOf("  private persistBashOnlySession"),
  );
  const forkSource = dispatcherSource.slice(
    dispatcherSource.indexOf('case "fork"'),
    dispatcherSource.indexOf('case "clone"'),
  );
  const cloneSource = dispatcherSource.slice(
    dispatcherSource.indexOf('case "clone"'),
    dispatcherSource.indexOf('case "navigate_tree"'),
  );
  const replacementShutdownSource = source.slice(
    source.indexOf("  private async shutdownAfterSessionReplacement"),
    source.indexOf("  private createCommandDispatcherHost("),
  );

  assert.match(idleSource, /this\.shutdown\(\)/);
  assert.match(replacementShutdownSource, /await this\.shutdown\(\)/);
  assert.match(forkSource, /shutdownAfterSessionReplacement\("fork"\)/);
  assert.match(cloneSource, /shutdownAfterSessionReplacement\("clone"\)/);
  assert.match(deleteRouteSource, /await getRpcSession\(id\)\?\.shutdown\(\)/);
  assert.match(
    trustRouteSource,
    /emitAsync\(\{\s*type:\s*"project\.trust\.changed",\s*cwd:\s*result\.cwd,?\s*\}\)/,
  );
  assert.match(
    source,
    /subscribeOnce\("project\.trust\.changed"[\s\S]*?destroyRpcSessionsForCwd\(event\.cwd\)/,
  );
});

test("handoff summary uses a temporary agent and keeps its output out of the source session", async () => {
  const source = await readFile(
    new URL("./runtime/command-dispatcher.ts", import.meta.url),
    "utf8",
  );
  const workflowSource = await readFile(
    new URL("./workflows/session-workflows.ts", import.meta.url),
    "utf8",
  );
  const handoffSource = source.slice(
    source.indexOf('case "prepare_handoff"'),
    source.indexOf('case "abort"'),
  );

  assert.match(handoffSource, /workflowHooks\.prepareHandoff/);
  assert.match(workflowSource, /generateHandoffSummary\(/);
  assert.match(workflowSource, /visibleCommand = extraInstructions \? `\/handoff/);
  assert.match(workflowSource, /return \{ summary, visibleCommand \}/);
  assert.doesNotMatch(handoffSource, /sessionManager\.appendMessage\(/);
  assert.doesNotMatch(handoffSource, /this\.inner\.prompt\(prompt/);
  assert.doesNotMatch(handoffSource, /getLastAssistantText\(\)/);
  assert.doesNotMatch(handoffSource, /shutdownAfterSessionReplacement/);
});

test("clone copies the requested leaf into a child session", async () => {
  const source = await readFile(
    new URL("./runtime/command-dispatcher.ts", import.meta.url),
    "utf8",
  );
  const cloneSource = source.slice(
    source.indexOf('case "clone"'),
    source.indexOf('case "navigate_tree"'),
  );

  assert.match(cloneSource, /typeof command\.leafId === "string"/);
  assert.match(cloneSource, /branchHasAssistant/);
  assert.match(cloneSource, /createBranchedSession\(leafId\)/);
  assert.match(cloneSource, /cacheSessionPath\(newSessionId, clonedPath\)/);
  assert.match(cloneSource, /invalidateSessionListCache\(\)/);
  assert.match(cloneSource, /return \{ cancelled: false, newSessionId \}/);
});

test("fork_branch copies the selected assistant entry without replacing the source session", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-web-quoted-branch-"));
  const sessionDir = join(root, "sessions");
  await mkdir(sessionDir);
  const manager = SessionManager.create(root, sessionDir);
  manager.appendMessage({ role: "user", content: "source prompt", timestamp: Date.now() });
  manager.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "selected response" }],
    api: "test",
    provider: "test",
    model: "test",
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: Date.now(),
  });
  const selectedEntryId = manager.getLeafId();
  const sourceFile = manager.getSessionFile();
  let forkedFile;
  let disposed = false;
  const wrapper = new AgentSessionWrapper({
    sessionId: manager.getSessionId(),
    sessionFile: sourceFile,
    sessionManager: manager,
    isStreaming: false,
    isCompacting: false,
    isBashRunning: false,
    extensionRunner: {},
    agent: { state: {} },
    dispose() {
      disposed = true;
    },
  });

  try {
    const result = await wrapper.send({ type: "fork_branch", entryId: selectedEntryId });
    const sessions = await SessionManager.list(root, sessionDir);
    const forkedInfo = sessions.find((session) => session.id === result.newSessionId);
    assert.ok(forkedInfo);
    forkedFile = forkedInfo.path;
    assert.equal(SessionManager.open(forkedFile, sessionDir).getLeafId(), selectedEntryId);
    assert.equal(manager.getLeafId(), selectedEntryId);
    assert.equal(disposed, false);
  } finally {
    wrapper.destroy();
    if (forkedFile) await unlink(forkedFile);
    if (sourceFile) await unlink(sourceFile);
    await rmdir(sessionDir);
    await rmdir(root);
  }
});

test("fork before the first message persists a reopenable message-free child session", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-web-root-fork-"));
  const sessionDir = join(root, "sessions");
  await mkdir(sessionDir);
  const manager = SessionManager.create(root, sessionDir);
  const settingsEntryId = manager.appendModelChange("test", "test-model");
  const firstEntryId = manager.appendMessage({
    role: "user",
    content: "source prompt",
    timestamp: Date.now(),
  });
  manager.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "source response" }],
    api: "test",
    provider: "test",
    model: "test",
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: Date.now(),
  });
  const sourceFile = manager.getSessionFile();
  let forkedFile;
  const wrapper = new AgentSessionWrapper({
    sessionId: manager.getSessionId(),
    sessionFile: sourceFile,
    sessionManager: manager,
    isStreaming: false,
    isCompacting: false,
    isBashRunning: false,
    extensionRunner: { emit: async () => {} },
    agent: { state: {} },
    dispose() {},
  });

  try {
    const result = await wrapper.send({ type: "fork", entryId: firstEntryId });
    const sessions = await SessionManager.list(root, sessionDir);
    const forkedInfo = sessions.find((session) => session.id === result.newSessionId);
    assert.ok(forkedInfo);
    forkedFile = forkedInfo.path;

    const forked = SessionManager.open(forkedFile, sessionDir);
    assert.equal(forked.getHeader().parentSession, sourceFile);
    assert.equal(forked.getLeafId(), settingsEntryId);
    assert.deepEqual(forked.getEntries(), [manager.getEntry(settingsEntryId)]);
  } finally {
    wrapper.destroy();
    if (forkedFile) await unlink(forkedFile);
    if (sourceFile) await unlink(sourceFile);
    await rmdir(sessionDir);
    await rmdir(root);
  }
});

test("session replacement rejects active work and clone writes one reopenable child", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-web-clone-"));
  const sessionDir = join(root, "sessions");
  await mkdir(sessionDir);
  const manager = SessionManager.create(root, sessionDir);
  manager.appendMessage({ role: "user", content: "clone fixture", timestamp: Date.now() });
  manager.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "fixture response" }],
    api: "test",
    provider: "test",
    model: "test",
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: Date.now(),
  });
  const cloneLeafId = manager.getLeafId();
  manager.appendSessionInfo("source-only metadata");

  const sourceFile = manager.getSessionFile();
  let clonedFile;
  let releaseModelRefresh;
  let signalModelRefresh;
  const modelRefreshStarted = new Promise((resolve) => {
    signalModelRefresh = resolve;
  });
  const modelRefreshHeld = new Promise((resolve) => {
    releaseModelRefresh = resolve;
  });
  let releaseShutdown;
  let signalShutdown;
  const shutdownStarted = new Promise((resolve) => {
    signalShutdown = resolve;
  });
  const shutdownHeld = new Promise((resolve) => {
    releaseShutdown = resolve;
  });
  let finishPrompt;
  const wrapper = new AgentSessionWrapper({
    sessionId: manager.getSessionId(),
    sessionFile: sourceFile,
    sessionManager: manager,
    isStreaming: false,
    isCompacting: false,
    isBashRunning: false,
    prompt: (_message, options) =>
      new Promise((resolve) => {
        finishPrompt = resolve;
        options.preflightResult?.(true);
      }),
    modelRuntime: {
      getModel: () => undefined,
      refresh: async () => {
        signalModelRefresh();
        await modelRefreshHeld;
      },
    },
    extensionRunner: {
      emit: async () => {
        signalShutdown();
        await shutdownHeld;
        throw new Error("fixture shutdown failure");
      },
    },
    agent: { state: {} },
    dispose() {},
  });

  try {
    const modelChange = wrapper.send({ type: "set_model", provider: "test", modelId: "missing" });
    await modelRefreshStarted;
    await assert.rejects(
      wrapper.send({ type: "clone" }),
      /Cannot clone while another session command is running/,
    );
    releaseModelRefresh();
    await assert.rejects(modelChange, /Model not found/);

    await wrapper.send({ type: "prompt", message: "keep this run active" });
    await assert.rejects(
      wrapper.send({ type: "fork", entryId: manager.getLeafId() }),
      /Cannot fork while the session is running/,
    );
    assert.ok(finishPrompt);
    finishPrompt();
    await new Promise((resolve) => setImmediate(resolve));

    const firstClone = wrapper.send({ type: "clone", leafId: cloneLeafId });
    await shutdownStarted;
    await assert.rejects(
      wrapper.send({ type: "clone" }),
      /Session is being copied to a new session/,
    );
    let shutdownErrorLog = "";
    const originalConsoleError = console.error;
    console.error = (...args) => {
      shutdownErrorLog = args.join(" ");
    };
    let result;
    try {
      releaseShutdown();
      result = await firstClone;
    } finally {
      console.error = originalConsoleError;
    }
    assert.match(shutdownErrorLog, /clone succeeded, but source session shutdown failed/);

    const sessions = await SessionManager.list(root, sessionDir);
    const clonedInfo = sessions.find((session) => session.id === result.newSessionId);
    assert.ok(clonedInfo);
    clonedFile = clonedInfo.path;

    const cloned = SessionManager.open(clonedFile, sessionDir);
    assert.equal(cloned.getHeader().parentSession, sourceFile);
    assert.equal(cloned.getLeafId(), cloneLeafId);
    assert.deepEqual(cloned.buildSessionContext().messages, manager.buildSessionContext().messages);
  } finally {
    wrapper.destroy();
    if (clonedFile) await unlink(clonedFile);
    if (sourceFile) await unlink(sourceFile);
    await rmdir(sessionDir);
    await rmdir(root);
  }
});

test("cancelled session replacement releases its lock", async () => {
  const manager = SessionManager.inMemory(tmpdir());
  let autoRetryEnabled = false;
  const wrapper = new AgentSessionWrapper({
    sessionId: manager.getSessionId(),
    sessionManager: manager,
    isStreaming: false,
    isCompacting: false,
    isBashRunning: false,
    setAutoRetryEnabled: (enabled) => {
      autoRetryEnabled = enabled;
    },
    extensionRunner: {},
    agent: { state: {} },
    dispose() {},
  });

  try {
    assert.deepEqual(await wrapper.send({ type: "fork", entryId: "missing" }), { cancelled: true });
    await wrapper.send({ type: "set_auto_retry", enabled: true });
    assert.equal(autoRetryEnabled, true);
  } finally {
    wrapper.destroy();
  }
});

test("clone cancels an assistant-free branch without creating a file", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-web-clone-empty-"));
  const sessionDir = join(root, "sessions");
  await mkdir(sessionDir);
  const manager = SessionManager.create(root, sessionDir);
  manager.appendMessage({ role: "user", content: "no assistant yet", timestamp: Date.now() });
  const sourceFile = manager.getSessionFile();
  const filesBeforeClone = await readdir(sessionDir);
  const wrapper = new AgentSessionWrapper({
    sessionId: manager.getSessionId(),
    sessionFile: sourceFile,
    sessionManager: manager,
    isStreaming: false,
    isCompacting: false,
    isBashRunning: false,
    extensionRunner: { emit: async () => {} },
    agent: { state: {} },
    dispose() {},
  });

  try {
    assert.deepEqual(await wrapper.send({ type: "clone" }), { cancelled: true });
    assert.deepEqual(await readdir(sessionDir), filesBeforeClone);
  } finally {
    wrapper.destroy();
    await rm(root, { recursive: true, force: true });
  }
});

test("new-session route applies model scope during construction instead of follow-up commands", async () => {
  const source = await readFile(new URL("../app/api/agent/new/route.ts", import.meta.url), "utf8");

  assert.match(source, /initialModel: \{ provider, modelId \}/);
  assert.match(
    source,
    /requestedCommand\.thinkingLevel === undefined[\s\S]*DEFAULT_SESSION_THINKING_LEVEL/,
  );
  assert.doesNotMatch(source, /DEFAULT_SESSION_TOOL_PRESET/);
  assert.match(source, /thinkingLevel: explicitThinkingLevel/);
  assert.doesNotMatch(source, /session\.send\(\{ type: "set_model"/);
  assert.doesNotMatch(source, /session\.send\(\{ type: "set_thinking_level"/);
  assert.match(source, /model: state\.model/);
  assert.match(source, /thinkingLevel: state\.thinkingLevel/);
});

test("prompt routes mark only preflight failures as rejected", async () => {
  const existingRoute = await readFile(
    new URL("../app/api/agent/[id]/route.ts", import.meta.url),
    "utf8",
  );
  const newRoute = await readFile(
    new URL("../app/api/agent/new/route.ts", import.meta.url),
    "utf8",
  );

  for (const source of [existingRoute, newRoute]) {
    assert.match(source, /let promptAccepted = false/);
    assert.match(source, /await .*\.send\(/);
    assert.match(source, /promptAccepted = .*\.type === "prompt"/);
    assert.match(source, /commandType === "prompt" && !promptAccepted/);
  }
});

test("the wrapper reapplies an exact prompt after SDK preflight", async () => {
  const source = await readFile(
    new URL("./runtime/command-dispatcher.ts", import.meta.url),
    "utf8",
  );
  const promptSource = source.slice(
    source.indexOf('case "prompt"'),
    source.indexOf('case "abort"'),
  );

  assert.match(
    promptSource,
    /preflightResult: \(success\) => \{[\s\S]*?(?:this|host)\.applyExactSystemPrompt\(\);[\s\S]*?acceptPreflight\(\)/,
  );
  assert.doesNotMatch(promptSource, /requestedToolNames/);
});

test("RPC session startup persists explicit preferences without replaying setters", async () => {
  const source = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const startupSource = source.slice(source.indexOf("export async function startRpcSession"));

  assert.match(
    startupSource,
    /appendSessionApprovalMode\(sessionManager, DEFAULT_SESSION_APPROVAL_MODE\)/,
  );
  assert.match(startupSource, /persistExplicitStartupPreferences\(/);
  assert.match(
    startupSource,
    /modelDefaultChanged\) \{\s*getKernel\(\)\.eventBus\.emitSync\(\{ type: "models\.auth\.changed" \}\)/,
  );
});

test("custom extension UI receives the fixed headless terminal facade", async () => {
  const uiBridgeSource = await readFile(
    new URL("./runtime/extension-ui-bridge.ts", import.meta.url),
    "utf8",
  );
  const customUiSource = uiBridgeSource.slice(
    uiBridgeSource.indexOf("private requestExtensionCustomUi"),
    uiBridgeSource.indexOf("private requestExtensionUi"),
  );

  assert.match(customUiSource, /createHeadlessCustomUiTui\(/);
  assert.match(customUiSource, /width,/);
});

test("reloading a session invalidates the models cache", async () => {
  const source = await readFile(
    new URL("./runtime/command-dispatcher.ts", import.meta.url),
    "utf8",
  );
  const reloadSource = source.slice(
    source.indexOf('case "reload"'),
    source.indexOf('case "abort_compaction"'),
  );

  assert.match(reloadSource, /await (?:this|host)\.inner\.reload\(\)/);
  assert.match(
    reloadSource,
    /(?:this|host)\.applyExactSystemPrompt\(\);\s*getKernel\(\)\.eventBus\.emitSync\(\{ type: "models\.auth\.changed" \}\)/,
  );
});

test("normal sessions enforce unified tool control policy and never use legacy chat-only resource unloading", async () => {
  const source = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const policySource = await readFile(
    new URL("./policy/effective-session-policy.ts", import.meta.url),
    "utf8",
  );
  const pipelineSource = await readFile(
    new URL("./runtime/session-extension-pipeline.ts", import.meta.url),
    "utf8",
  );
  const startupSource = source.slice(source.indexOf("export async function startRpcSession"));

  assert.match(policySource, /readSessionToolSelection\(entries\)/);
  assert.match(
    policySource,
    /const selectedToolNames = subagentResources\?\.tools \?\? persistedToolNames \?\? requestedToolNames/,
  );
  assert.match(startupSource, /appendSessionToolSelection\(sessionManager, requestedToolNames\)/);
  assert.match(pipelineSource, /createToolControlExtension\(/);
  assert.match(pipelineSource, /ensureToolControlExtensionLast\(/);
  assert.match(startupSource, /resolveEffectiveSessionTools\(/);
  assert.doesNotMatch(startupSource, /withExtensionTools\(/);
  assert.doesNotMatch(startupSource, /CHAT_ONLY_RESOURCE_LOADER_OPTIONS/);
});

test("setRpcSessionTools persists tool changes and updates active tools in place even for 0 tools", async () => {
  const source = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");
  const switchSource = source.slice(
    source.indexOf("export async function setRpcSessionTools"),
    source.indexOf("export function getRunningRpcSessionIds"),
  );

  assert.match(
    switchSource,
    /appendSessionToolSelection\(existing\.inner\.sessionManager, toolNames\)/,
  );
  assert.match(switchSource, /existing\.setActiveToolSelection\(toolNames \?\? undefined\)/);
  assert.match(switchSource, /recreated: false/);
  assert.doesNotMatch(switchSource, /existing\.shutdown\(\)/);
});
