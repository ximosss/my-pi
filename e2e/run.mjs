// Adapted from @Nuctori's script-style CI/E2E fixtures in PR #617 (issue #599).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { checkExtensionDialogs, extensionSource } from "./extension-dialog.mjs";
import { checkChatAppearance } from "./chat-appearance.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const mode = process.env.E2E_SERVER_MODE || "dev";
assert.ok(mode === "dev" || mode === "start", "E2E_SERVER_MODE must be dev or start");
assert.ok(
  mode !== "dev" || !existsSync(join(root, ".next/dev/lock")),
  "Use a checkout without an active dev server",
);
const artifacts = join(root, "test-results/e2e");
mkdirSync(artifacts, { recursive: true });
const agentDir = mkdtempSync(join(tmpdir(), "pi-web-e2e-"));
const project = join(agentDir, "project");
const sessionDir = join(agentDir, "sessions", "e2e");
mkdirSync(project);
mkdirSync(sessionDir, { recursive: true });
const timestamp = "2026-08-23T00:00:00.000Z";
const LONG = "e2e-long-session";
const BRANCH = "e2e-branch-session";
const RICH = "e2e-rich-session";
const COMPACTED = "e2e-compacted-session";
const HANDOFF = "e2e-handoff-source";
const SIDE_SOURCE = "e2e-side-source";
const SIDE = "e2e-side-conversation";
const text = (i) => `E2E message ${String(i).padStart(4, "0")}`;
const ids = (start, end) => Array.from({ length: end - start }, (_, i) => `e${start + i}`);

function message(id, parentId, role, content) {
  const message = { role, content };
  if (role === "assistant") {
    message.usage = {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
  }
  return { type: "message", id, parentId, timestamp, message };
}

function writeSession(id, entries) {
  const header = { type: "session", version: 3, id, timestamp, cwd: project };
  writeFileSync(
    join(sessionDir, `2026-08-23T00-00-00-000Z_${id}.jsonl`),
    [header, ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n",
  );
}

async function checkSettingsActions(page, settings, artifacts) {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await page.screenshot({ path: join(artifacts, "settings-general-dark.png") });
  const select = async (name) => {
    await settings.getByRole("button", { name, exact: true }).click();
  };
  const host = {
    id: "e2e-ssh",
    name: "e2e-ssh",
    host: "settings-host",
    port: 22,
    remotePort: 30141,
    enabled: false,
  };
  const connectionPath = "**/api/connections";
  const removePath = "**/api/connections/e2e-ssh";
  const modelsPath = "**/api/models-config";
  const authPath = "**/api/auth/providers";
  const skillsPath = /\/api\/skills(?:\?cwd=.*)?$/;
  const pluginsPath = "**/api/plugins?cwd=*";
  const pluginActionPath = "**/api/plugins";
  let connectionRemovals = 0;
  let pluginRemovals = 0;
  let modelSaves = 0;
  const totals = { extensions: 0, skills: 0, prompts: 0, themes: 0 };
  const plugin = {
    source: "npm:e2e-package",
    scope: "global",
    canCheckForUpdates: true,
    filtered: false,
    disabled: false,
    packageName: "e2e-package",
    version: "1.0.0",
    counts: { ...totals, skills: 1 },
    status: "loaded",
    installedPath: "/tmp/e2e-package",
    resources: [
      {
        kind: "skill",
        name: "e2e-skill",
        path: "/tmp/e2e-package/SKILL.md",
        relativePath: "SKILL.md",
      },
    ],
  };
  const packageData = (packages) => ({
    packages,
    standaloneExtensions: [],
    totals,
    diagnostics: [],
    projectResourcesLoaded: true,
  });
  await page.route(connectionPath, (route) =>
    route.fulfill({ json: { connections: connectionRemovals > 1 ? [] : [host], statuses: {} } }),
  );
  await page.route(removePath, (route) => {
    assert.equal(route.request().method(), "DELETE");
    connectionRemovals++;
    return connectionRemovals === 1
      ? route.fulfill({ status: 409, json: { error: "Mocked connection removal failure" } })
      : route.fulfill({ json: { success: true } });
  });
  await page.route(modelsPath, (route) => {
    if (route.request().method() === "PUT") {
      modelSaves++;
      assert.equal(
        route.request().postDataJSON().providers["custom-test"].baseUrl,
        "https://settings.example.test/v1",
      );
      return route.fulfill({ json: { success: true } });
    }
    return route.fulfill({ json: { providers: { "custom-test": {} } } });
  });
  await page.route(authPath, (route) =>
    route.fulfill({
      json: {
        oauthProviders: [],
        apiKeyProviders: [
          { id: "e2e-provider", displayName: "E2E provider", configured: true, modelCount: 0 },
        ],
      },
    }),
  );
  let projectOverride = "inherit";
  await page.route(skillsPath, (route) => {
    if (route.request().method() === "PATCH") {
      const { scope, enabled } = route.request().postDataJSON();
      assert.equal(scope, "project");
      assert.equal(enabled, false);
      projectOverride = "disabled";
      return route.fulfill({ json: { success: true, reloadRequired: true } });
    }
    return route.fulfill({
      json: {
        projectRoot: "/tmp/e2e-project",
        diagnostics: [],
        projectResourcesLoaded: true,
        skills: [
          {
            name: "e2e-policy-skill",
            description: "E2E skill policy",
            filePath: "/tmp/e2e-skill/SKILL.md",
            baseDir: "/tmp/e2e-skill",
            sourceInfo: { scope: "global" },
            disableModelInvocation: false,
            policy: {
              globalEnabled: true,
              projectOverride,
              effectiveEnabled: projectOverride === "inherit",
            },
          },
        ],
      },
    });
  });
  await page.route(pluginsPath, (route) => route.fulfill({ json: packageData([plugin]) }));
  await page.route(pluginActionPath, (route) => {
    assert.equal(route.request().postDataJSON().action, "remove");
    pluginRemovals++;
    return route.fulfill({ json: packageData([]) });
  });

  await select("Connections");
  const connections = settings.locator(".settings-section-connections");
  const removeConnection = connections.getByRole("button", { name: "Remove", exact: true });
  const saveConnection = connections.getByRole("button", { name: "Save SSH settings" });
  await removeConnection.waitFor();
  assert.equal(await saveConnection.count(), 0);
  await connections.getByRole("button", { name: "Advanced settings", exact: true }).click();
  const sshPort = connections.getByRole("textbox", { name: "SSH port", exact: true });
  await sshPort.fill("2222");
  await saveConnection.waitFor();
  assert.equal(await saveConnection.isEnabled(), true);
  await connections
    .locator(".config-save-bar")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await saveConnection.waitFor({ state: "hidden" });
  assert.equal(await sshPort.inputValue(), "22");
  await removeConnection.click();
  const confirm = page.getByRole("dialog", { name: "Remove settings-host?" });
  await confirm.waitFor();
  assert.equal(
    await confirm
      .getByRole("button", { name: "Cancel" })
      .evaluate((element) => document.activeElement === element),
    true,
  );
  await page.keyboard.press("Escape");
  await confirm.waitFor({ state: "hidden" });
  assert.equal(connectionRemovals, 0);
  await removeConnection.click();
  await page.screenshot({ path: join(artifacts, "settings-remove-connection.png") });
  await confirm.getByRole("button", { name: "Remove connection" }).click();
  await confirm
    .getByRole("alert")
    .filter({ hasText: "Mocked connection removal failure" })
    .waitFor();
  await confirm.getByRole("button", { name: "Remove connection" }).click();
  await confirm.waitFor({ state: "hidden" });
  assert.equal(connectionRemovals, 2);

  await select("Models");
  const models = settings.locator(".settings-section-models");
  await models.getByRole("button", { name: "custom-test" }).click();
  const baseUrl = models.getByPlaceholder("https://api.example.com/v1");
  await baseUrl.fill("https://settings.example.test/v1");
  await models.getByRole("button", { name: "E2E provider" }).click();
  await models.getByRole("button", { name: "Save key" }).waitFor();
  assert.equal(await models.getByRole("button", { name: "Save changes" }).count(), 0);
  await models.getByRole("status").filter({ hasText: "Unsaved model configuration" }).waitFor();
  await models.getByRole("button", { name: "custom-test" }).click();
  assert.equal(await baseUrl.inputValue(), "https://settings.example.test/v1");
  await models.getByRole("button", { name: "Save changes" }).click();
  await models.getByRole("button", { name: "Saved" }).waitFor();
  assert.equal(modelSaves, 1);

  await select("Skills");
  const skills = settings.locator(".settings-section-skills");
  await skills.getByText("Enabled by global default", { exact: true }).waitFor();
  const globalDefault = skills.getByRole("switch", { name: "Enable skill globally" });
  assert.equal(await globalDefault.getAttribute("aria-checked"), "true");
  await skills.getByRole("button", { name: "Project override" }).click();
  await skills.getByRole("option", { name: "Disabled", exact: true }).click();
  await skills.getByText("Disabled in this project", { exact: true }).waitFor();
  assert.equal(await globalDefault.getAttribute("aria-checked"), "true");
  await page.screenshot({ path: join(artifacts, "settings-skills.png") });

  await select("Sub-agents");
  const agents = settings.locator(".settings-section-agents");
  await agents.getByRole("button", { name: "New sub-agent" }).click();
  await agents.getByRole("textbox", { name: "Display name" }).fill("E2E Reviewer");
  const agentId = agents.getByRole("textbox", { name: "Sub-agent ID" });
  assert.equal(await agentId.inputValue(), "e2e-reviewer");
  await agentId.fill("custom-reviewer");
  await agents.getByRole("textbox", { name: "Display name" }).fill("E2E Reviewer edited");
  assert.equal(await agentId.inputValue(), "custom-reviewer");
  await agents.getByText("Execution settings", { exact: true }).click();
  const thinking = agents.getByRole("button", { name: "Thinking", exact: true });
  await thinking.press("ArrowDown");
  const choices = agents.getByRole("listbox", { name: "Thinking" });
  await choices.waitFor();
  const fitsViewport = await choices.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return element.matches(":popover-open") && rect.top >= 0 && rect.bottom <= innerHeight;
  });
  assert.equal(fitsViewport, true);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await choices.waitFor({ state: "hidden" });
  assert.equal(await thinking.textContent(), "max");
  assert.equal(await thinking.evaluate((element) => document.activeElement === element), true);
  await page.screenshot({ path: join(artifacts, "settings-subagents.png") });

  await select("Plugins");
  const plugins = settings.locator(".settings-section-plugins");
  await plugins.getByText("e2e-package", { exact: true }).last().waitFor();
  await plugins.getByText("e2e-skill", { exact: true }).waitFor();
  await page.screenshot({ path: join(artifacts, "settings-plugins.png") });
  const remove = plugins.getByRole("button", { name: "Remove plugin", exact: true });
  await remove.click();
  const removePlugin = page.getByRole("dialog", { name: "Remove e2e-package?" });
  await removePlugin.getByRole("button", { name: "Cancel" }).click();
  assert.equal(pluginRemovals, 0);
  await remove.click();
  await removePlugin.getByRole("button", { name: "Remove plugin" }).click();
  await removePlugin.waitFor({ state: "hidden" });
  assert.equal(pluginRemovals, 1);

  for (const pattern of [
    connectionPath,
    removePath,
    modelsPath,
    authPath,
    skillsPath,
    pluginsPath,
    pluginActionPath,
  ]) {
    await page.unroute(pattern);
  }
  await select("General");
  await page.emulateMedia({ colorScheme: "light" });
  console.log(
    "PASS: settings confirmations, scoped model saves, skill policy, sub-agent editor, and plugin resources",
  );
}

let server;
let serverExited;
let browser;
let page;
let context;
let serverError;
const serverLog = createWriteStream(join(artifacts, "server.log"));
const interrupt = () => {
  process.exitCode = 1;
  server?.kill("SIGTERM");
  void browser?.close().catch(() => {});
};
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);

try {
  // Seed before startup so the first catalogue scan sees every fixture.
  mkdirSync(join(agentDir, "extensions"));
  writeFileSync(join(agentDir, "extensions", "e2e-dialog.js"), extensionSource);
  const longEntries = Array.from({ length: 5000 }, (_, i) =>
    message(`e${i}`, i ? `e${i - 1}` : null, i % 2 ? "assistant" : "user", text(i)),
  );
  longEntries.splice(1, 0, message("alternate", "e0", "user", "E2E alternate history branch"));
  writeSession(LONG, longEntries);
  writeSession(BRANCH, [
    message("root", null, "user", "Branch root"),
    message("old", "root", "assistant", "Inactive branch answer"),
    message("new", "root", "assistant", "Active branch answer"),
  ]);
  const toolResult = message("result", "call", "toolResult", [
    { type: "text", text: "E2E tool output" },
  ]);
  Object.assign(toolResult.message, { toolCallId: "t1", toolName: "bash", isError: false });
  const richEntries = [
    message("user", null, "user", "Render **E2E markdown**"),
    message("call", "user", "assistant", [
      { type: "thinking", thinking: "" },
      { type: "thinking", thinking: "E2E intermediate reasoning\nIntermediate thinking details." },
      { type: "text", text: "E2E process paragraph.\n\n".repeat(20) },
      { type: "toolCall", id: "t1", name: "bash", arguments: { command: "echo E2E tool output" } },
    ]),
    toolResult,
    message("answer", "result", "assistant", [
      { type: "thinking", thinking: "" },
      { type: "thinking", thinking: "E2E follow-up reasoning\nFollow-up thinking details." },
      { type: "text", text: "E2E process note" },
      { type: "thinking", thinking: "E2E final reasoning\nFinal thinking details." },
      {
        type: "text",
        text:
          "E2E final answer\n```js\nconsole.log('E2E code');\n```\n\n" +
          "E2E answer paragraph.\n\n".repeat(20) +
          "## E2E reading position\n\n" +
          "E2E answer paragraph.\n\n".repeat(20),
      },
    ]),
  ];
  Object.assign(richEntries.at(-1).message, { provider: "test", model: "E2E Model" });
  writeSession(RICH, richEntries);
  // The default 50-entry page starts at compaction, with its user prompt outside it.
  const compactedEntries = [
    message("user", null, "user", "E2E prompt outside the compacted page"),
    {
      type: "compaction",
      id: "compact",
      parentId: "user",
      timestamp,
      summary: "E2E compaction anchor",
      firstKeptEntryId: "user",
      tokensBefore: 100,
    },
  ];
  for (let i = 0; i < 24; i++) {
    compactedEntries.push(
      message(`call${i}`, compactedEntries.at(-1).id, "assistant", [
        { type: "toolCall", id: `t${i}`, name: "bash", arguments: { command: `echo step${i}` } },
      ]),
    );
    const result = message(`result${i}`, `call${i}`, "toolResult", [
      { type: "text", text: `step${i}` },
    ]);
    Object.assign(result.message, { toolCallId: `t${i}`, toolName: "bash", isError: false });
    compactedEntries.push(result);
  }
  compactedEntries.push(
    message("answer", "result23", "assistant", [
      {
        type: "text",
        text:
          "E2E compacted answer paragraph.\n\n".repeat(20) +
          "## E2E compacted heading\n\n" +
          "E2E compacted answer paragraph.\n\n".repeat(20),
      },
    ]),
  );
  writeSession(COMPACTED, compactedEntries);
  writeSession(HANDOFF, [
    message("handoff-user", null, "user", "Handoff source task"),
    message("handoff-answer", "handoff-user", "assistant", "Handoff source answer"),
  ]);
  writeSession(SIDE_SOURCE, [
    message("side-source-user", null, "user", "Side source task"),
    message("side-source-answer", "side-source-user", "assistant", "Side source answer"),
  ]);
  writeSession(SIDE, [
    {
      type: "custom",
      id: "side-relation",
      parentId: null,
      timestamp,
      customType: "my-pi:side-relation",
      data: { version: 1, role: "side", sourceSessionId: SIDE_SOURCE, createdAt: timestamp },
    },
    {
      type: "custom_message",
      id: "side-boundary",
      parentId: "side-relation",
      timestamp,
      customType: "my-pi:side-boundary",
      content: "Side boundary",
      display: false,
      details: { version: 1, sourceSessionId: SIDE_SOURCE },
    },
    message("side-user", "side-boundary", "user", "Side question sentinel"),
    message("side-answer", "side-user", "assistant", "Side answer sentinel"),
  ]);

  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve, reject) =>
    probe.close((error) => (error ? reject(error) : resolve())),
  );
  const base = `http://127.0.0.1:${port}`;
  server = spawn(
    process.execPath,
    [join(root, "node_modules/next/dist/bin/next"), mode, "-H", "127.0.0.1", "-p", String(port)],
    {
      cwd: root,
      env: {
        ...process.env,
        PI_CODING_AGENT_DIR: agentDir,
        PI_WEB_PASSWORD: "",
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  server.once("error", (error) => {
    serverError = error;
  });
  serverExited = once(server, "exit");
  server.stdout.pipe(serverLog, { end: false });
  server.stderr.pipe(serverLog, { end: false });

  async function api(path, status = 200) {
    const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(30_000) });
    assert.equal(response.status, status, path);
    return response.json();
  }

  const deadline = Date.now() + 120_000;
  while (true) {
    if (serverError) throw serverError;
    assert.equal(server.exitCode, null, "Server exited before readiness; see server.log");
    const response = await fetch(`${base}/api/sessions`, {
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    if (response?.ok) {
      const { sessions } = await response.json();
      assert.deepEqual(
        sessions.map((session) => session.id).sort(),
        [LONG, BRANCH, RICH, COMPACTED, HANDOFF, SIDE_SOURCE, SIDE].sort(),
      );
      break;
    }
    assert.ok(Date.now() < deadline, "Server readiness timed out; see server.log");
    await delay(250);
  }

  const detail = await api(`/api/sessions/${LONG}?deferThinking=1&deferMedia=1`);
  assert.deepEqual(detail.context.entryIds, ids(4950, 5000));
  assert.equal(detail.context.messages.length, 50);
  assert.equal(detail.context.hasMore, true);
  assert.ok(JSON.stringify(detail).length < 100_000, "Detail transferred unbounded history");
  const tail = await api(`/api/sessions/${LONG}/context?tail=50`);
  assert.deepEqual(tail.context.entryIds, ids(4950, 5000));
  assert.equal(tail.context.messages.length, 50);
  const selectedBranch = await api(`/api/sessions/${BRANCH}/context?leafId=old`);
  assert.deepEqual(selectedBranch.context.entryIds, ["root", "old"]);
  const rootPage = await api(`/api/sessions/${BRANCH}/context?before=old&tail=1`);
  assert.deepEqual(rootPage.context.entryIds, ["root"]);
  assert.equal(rootPage.context.hasMore, false);
  const beforeRoot = await api(`/api/sessions/${BRANCH}/context?before=root`);
  assert.deepEqual(beforeRoot.context.entryIds, []);
  assert.equal(beforeRoot.context.hasMore, false);
  await api("/api/sessions/e2e-does-not-exist", 404);
  await api("/api/files/..%2F..%2Fetc%2Fpasswd?type=read", 403);
  const compacted = await api(`/api/sessions/${COMPACTED}`);
  assert.equal(compacted.context.entryIds[0], "compact");
  assert.equal(
    compacted.context.messages.some((entry) => entry.role === "user"),
    false,
  );
  console.log("PASS: bounded history, branch context, pagination root, and API errors");

  browser = await chromium.launch();
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    context = await browser.newContext({ viewport, locale: "en-US" });
    await context.tracing.start({ screenshots: true, snapshots: true });
    page = await context.newPage();
    page.setDefaultTimeout(30_000);
    const errors = [];
    const olderResponses = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (event) => {
      if (event.type() !== "error") return;
      if (event.location().url.endsWith("/api/connections/e2e-ssh") && event.text().includes("409"))
        return;
      errors.push(event.text());
    });
    page.on("response", (response) => {
      if (response.url().startsWith(base) && response.status() >= 500)
        errors.push(`${response.status()} ${response.url()}`);
      const url = new URL(response.url());
      if (url.pathname === `/api/sessions/${LONG}/context` && url.searchParams.has("before"))
        olderResponses.push(response);
    });
    const stateReady = page.waitForResponse(
      (response) => new URL(response.url()).pathname === `/api/sessions/${LONG}/state`,
    );
    await page.goto(`${base}/?session=${LONG}`, { waitUntil: "domcontentloaded" });
    assert.equal((await stateReady).status(), 200);
    await page.getByText(text(4999), { exact: true }).waitFor();
    const sessionActions = page.getByRole("button", { name: "Session actions", exact: true });
    await page.getByRole("heading", { name: text(0), exact: true }).waitFor();
    await sessionActions.click();
    const actionsMenu = page.getByRole("group", { name: "Session actions" });
    await actionsMenu.getByRole("button", { name: "Full history" }).waitFor();
    const actionsBounds = await actionsMenu.boundingBox();
    assert.ok(
      actionsBounds &&
        actionsBounds.x >= 0 &&
        actionsBounds.x + actionsBounds.width <= viewport.width,
    );
    await page.screenshot({ path: join(artifacts, `workbench-actions-${viewport.width}.png`) });
    await page.keyboard.press("Escape");
    await actionsMenu.waitFor({ state: "hidden" });
    assert.equal(
      await sessionActions.evaluate((button) => document.activeElement === button),
      true,
    );
    const approval = page.getByRole("button", {
      name: /^(Ask for approval|Approve for me|Full access)$/,
    });
    await approval.click();
    const approvalMenu = page.getByRole("menu", { name: "Action approvals" });
    const approvalBounds = await approvalMenu.boundingBox();
    assert.ok(
      approvalBounds &&
        approvalBounds.x >= 0 &&
        approvalBounds.x + approvalBounds.width <= viewport.width,
    );
    await sessionActions.click();
    await approvalMenu.waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");

    const latestUser = await page.getByText(text(4998), { exact: true }).elementHandle();
    assert.ok(latestUser, "Latest user message must be mounted before pagination");
    const sentinel = page.getByText("Scroll up to load earlier messages", { exact: true });
    await sentinel.waitFor({ state: "attached" });
    assert.equal(await page.getByText(text(4949), { exact: true }).count(), 0);

    // Exercise the real IntersectionObserver and prepend path, twice.
    for (let turn = 0; turn < 2; turn++) {
      const responsePromise = page.waitForResponse(
        (response) => new URL(response.url()).pathname === `/api/sessions/${LONG}/context`,
      );
      await sentinel.evaluate((element) =>
        element.scrollIntoView({ block: "start", behavior: "instant" }),
      );
      const response = await responsePromise;
      const older = (await response.json()).context;
      const firstMessage = older.messages.find((message) => message.role === "user")?.content;
      assert.equal(typeof firstMessage, "string", "Older page must contain user messages");
      await page.getByText(firstMessage, { exact: true }).waitFor({ state: "attached" });
      await page
        .getByText(text(4999), { exact: true })
        .evaluate((element) => element.scrollIntoView({ block: "end", behavior: "instant" }));
    }
    assert.deepEqual(
      await latestUser.evaluate((element) => ({
        connected: element.isConnected,
        text: element.textContent,
      })),
      { connected: true, text: text(4998) },
      "Prepending history must preserve existing message nodes",
    );
    await latestUser.dispose();
    assert.ok(olderResponses.length >= 2, "Scrolling must fetch consecutive older pages");
    let oldest = Number(new URL(olderResponses[0].url()).searchParams.get("before")?.slice(1));
    assert.ok(Number.isInteger(oldest), "Older page must include a numeric before cursor");
    for (const response of olderResponses) {
      assert.equal(response.status(), 200);
      assert.equal(new URL(response.url()).searchParams.get("before"), `e${oldest}`);
      const older = (await response.json()).context;
      assert.deepEqual(older.entryIds, ids(oldest - 50, oldest));
      assert.equal(older.messages.length, 50);
      oldest -= 50;
      assert.equal(older.oldestEntryId, `e${oldest}`);
      assert.equal(older.hasMore, true);
    }
    const rendered = await page.getByText(/^E2E message \d{4}$/).allTextContents();
    // The sidebar also displays the first message as the session title.
    assert.deepEqual(
      rendered.filter((value) => value !== text(0)),
      Array.from({ length: 5000 - oldest }, (_, i) => text(oldest + i)),
      "Missing, reordered, or duplicate chat messages",
    );
    await page.screenshot({ path: join(artifacts, `history-${viewport.width}.png`) });

    if (viewport.width > 600) {
      const outline = page.getByRole("navigation", { name: "Conversation outline" });
      const previousPage = page.waitForResponse(
        (response) => new URL(response.url()).searchParams.get("before") === `e${oldest}`,
      );
      await outline.getByRole("button", { name: "Load earlier messages" }).click();
      assert.equal((await previousPage).status(), 200);
      const olderIndex = oldest - 26;
      const marker = outline.getByRole("button", { name: text(olderIndex), exact: true });
      await marker.click();
      await page.waitForFunction((index) => {
        const message = document.querySelector(`[data-entry-id="e${index}"]`);
        const scroll = message?.closest(".overflow-y-auto");
        return (
          message &&
          scroll &&
          Math.abs(
            message.getBoundingClientRect().top -
              scroll.getBoundingClientRect().top -
              scroll.clientHeight * 0.3,
          ) < 5
        );
      }, olderIndex);
      await page.screenshot({ path: join(artifacts, "history-outline.png") });
    }

    await page.keyboard.press(viewport.width > 600 ? "Meta+k" : "Control+k");
    const palette = page.getByRole("dialog", { name: "Search My-Pi" });
    const query = palette.getByRole("combobox");
    await palette.getByRole("option").first().waitFor();
    assert.equal(await query.evaluate((element) => document.activeElement === element), true);
    await page.screenshot({ path: join(artifacts, `search-${viewport.width}.png`) });
    await query.fill(text(4262));
    await palette
      .getByRole("option")
      .filter({ hasText: text(4262) })
      .waitFor();
    await query.press("Enter");
    await palette.waitFor({ state: "hidden" });
    await page.waitForFunction(() => {
      const result = document.querySelector('[data-entry-id="e4262"]');
      const scroll = result?.closest(".overflow-y-auto");
      return (
        result &&
        scroll &&
        Math.abs(result.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16) < 6
      );
    });
    const showSidebarButton = page.getByRole("button", { name: "Show sidebar", exact: true });
    if (await showSidebarButton.isVisible()) await showSidebarButton.click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("heading", { name: "Appearance" }).waitFor();
    const bands = settings.locator(".settings-general-flow > section");
    assert.deepEqual((await bands.getByRole("heading").allTextContents()).slice(0, 4), [
      "Appearance",
      "Chat",
      "Language",
      "Background push (iOS home-screen app)",
    ]);
    const bandColumns = await bands
      .first()
      .evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length);
    assert.equal(bandColumns, viewport.width > 760 ? 2 : 1);
    await page.screenshot({ path: join(artifacts, `general-${viewport.width}.png`) });
    const settingsPicker = settings.locator(".settings-mobile-section-picker");
    if (viewport.width <= 640) {
      await settingsPicker.getByRole("button").press("ArrowDown");
      const options = settingsPicker.getByRole("listbox");
      await options.waitFor();
      assert.equal(await options.evaluate((element) => element.matches(":popover-open")), true);
      await page.keyboard.press("Escape");
      await options.waitFor({ state: "hidden" });
      assert.equal(
        await settingsPicker
          .getByRole("button")
          .evaluate((element) => document.activeElement === element),
        true,
      );
    }
    if (viewport.width > 760) await checkSettingsActions(page, settings, artifacts);
    await settings.getByRole("button", { name: "Back to app", exact: true }).click();
    await settings.waitFor({ state: "hidden" });
    if (viewport.width <= 600) {
      await page
        .locator(".sidebar-overlay-backdrop")
        .click({ position: { x: viewport.width - 8, y: 80 } });
      await page.locator("#session-sidebar.sidebar-open").waitFor({ state: "detached" });
    }
    const controls = page.getByRole("button", { name: "Controls", exact: true }).first();
    await controls.click();
    assert.equal(await controls.getAttribute("aria-expanded"), "true");
    assert.equal(
      await controls.evaluate((element) => getComputedStyle(element).visibility),
      "visible",
    );
    await controls.press("Escape");
    assert.equal(await controls.getAttribute("aria-expanded"), "false");
    await controls.click();
    await controls.click();
    assert.equal(await controls.getAttribute("aria-expanded"), "false");
    console.log(`PASS: ${viewport.width}px search shortcuts, history jump, and General layout`);

    await page.goto(`${base}/?session=${BRANCH}`, { waitUntil: "domcontentloaded" });
    await page.getByText("Active branch answer", { exact: true }).waitFor();
    assert.equal(await page.getByText("Inactive branch answer", { exact: true }).count(), 0);
    const thinkingRequests = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/thinking"))
        thinkingRequests.push(request.url());
    });
    await page.goto(`${base}/?session=${RICH}`, { waitUntil: "domcontentloaded" });
    await page.locator("strong").filter({ hasText: "E2E markdown" }).waitFor();
    await page.locator("pre").filter({ hasText: "console.log('E2E code');" }).waitFor();
    await page.getByText("E2E final answer", { exact: true }).waitFor();
    const processDetails = page.getByRole("button", { name: /^Process details/ });
    const thinking = page.getByRole("button", { name: /^Thinking/ });
    assert.equal(await processDetails.count(), 1);
    assert.equal(await thinking.count(), 0, "All thinking stays inside process details");
    const finalMessage = page.locator("[data-entry-id='answer']");
    assert.equal(await finalMessage.getByRole("button", { name: /^Thinking/ }).count(), 0);
    assert.equal(await finalMessage.getByText("test/E2E Model", { exact: true }).count(), 1);
    assert.equal(thinkingRequests.length, 0);
    await processDetails.click();
    assert.equal(await thinking.count(), 3);
    assert.equal(await thinking.last().innerText(), "E2E final reasoning");
    assert.equal(thinkingRequests.length, 0);
    for (const [index, text] of [
      "Intermediate thinking details.",
      "Follow-up thinking details.",
      "Final thinking details.",
    ].entries()) {
      await thinking.nth(index).click();
      await page.getByText(text, { exact: false }).waitFor();
    }
    assert.equal(thinkingRequests.length, 3);
    const processText = await processDetails.locator("..").innerText();
    assert.ok(
      processText.indexOf("E2E intermediate reasoning") <
        processText.indexOf("echo E2E tool output"),
    );
    assert.ok(
      processText.indexOf("echo E2E tool output") < processText.indexOf("E2E follow-up reasoning"),
    );
    assert.ok(
      processText.indexOf("E2E follow-up reasoning") < processText.indexOf("E2E process note"),
    );
    assert.ok(processText.indexOf("E2E process note") < processText.indexOf("E2E final reasoning"));
    assert.equal(processText.split("E2E final reasoning").length - 1, 1);
    assert.ok(!(await finalMessage.last().innerText()).includes("E2E final reasoning"));
    await page.getByText("echo E2E tool output", { exact: true }).waitFor();
    await page.getByRole("button", { name: /bash.*echo E2E tool output/ }).click();
    await page.getByText("E2E tool output", { exact: true }).waitFor();
    await page.goto(`${base}/?session=${COMPACTED}`, { waitUntil: "domcontentloaded" });
    const heading = page.getByRole("heading", { name: "E2E compacted heading", exact: true });
    await heading.waitFor({ state: "attached" });
    if (viewport.width > 600) {
      const node = page.locator("[data-minimap-node-index='0']");
      await node.waitFor();
      const rect = await node.boundingBox();
      assert.ok(rect);
      await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
      const preview = page.locator("[data-minimap-preview-box]");
      await preview.getByRole("button", { name: "E2E compaction anchor", exact: true }).waitFor();
      await preview.getByRole("button", { name: "E2E compacted heading", exact: true }).click();
      await page.waitForFunction(() => {
        const heading = document.querySelector("[data-entry-id='answer'] h2");
        const scroll = heading?.closest(".overflow-y-auto");
        return (
          heading &&
          scroll &&
          Math.abs(
            heading.getBoundingClientRect().top -
              scroll.getBoundingClientRect().top -
              scroll.clientHeight * 0.3,
          ) < 5
        );
      });
      await page.screenshot({ path: join(artifacts, "compaction-minimap.png") });

      const selectSession = async (title, entryId) => {
        await page.locator(`[title="${title}"]`).click();
        await page
          .locator(`[data-entry-id="${entryId}"]:not([data-message-role])`)
          .waitFor({ state: "visible" });
      };
      const readingOffset = (target) =>
        target.evaluate(
          (element) =>
            element.getBoundingClientRect().top -
            element.closest(".overflow-y-auto").getBoundingClientRect().top,
        );
      const positionForReading = async (target) => {
        await target.evaluate((element) => {
          const scroll = element.closest(".overflow-y-auto");
          scroll.scrollTop +=
            element.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 120;
        });
        return readingOffset(target);
      };
      await selectSession(text(0), "e4999");
      const olderPage = page.waitForResponse((response) =>
        response.url().includes(`/api/sessions/${LONG}/context?`),
      );
      await page
        .getByText("Scroll up to load earlier messages", { exact: true })
        .evaluate((element) => element.scrollIntoView({ block: "start", behavior: "instant" }));
      await olderPage;
      const olderMessage = page.locator("[data-entry-id='e4920']");
      const olderOffset = await positionForReading(olderMessage);
      await selectSession("Render **E2E markdown**", "user");
      const process = page.getByRole("button", { name: /process details/i });
      await process.click();
      const answerHeading = page.getByRole("heading", {
        name: "E2E reading position",
        exact: true,
      });
      const answerOffset = await positionForReading(answerHeading);
      await selectSession(text(0), "e4920");
      assert.ok(
        Math.abs((await readingOffset(olderMessage)) - olderOffset) < 5,
        "Returning to older history must restore its reading offset",
      );
      await selectSession("Render **E2E markdown**", "user");
      assert.equal(await process.getAttribute("aria-expanded"), "false");
      assert.ok(
        Math.abs((await readingOffset(answerHeading)) - answerOffset) < 5,
        "Collapsing process details on remount must not displace the answer",
      );

      // Hold pagination until a different branch has loaded, exercising effect cancellation.
      let releaseHistory;
      const historyGate = new Promise((resolve) => {
        releaseHistory = resolve;
      });
      const contextRoute = `**/api/sessions/${LONG}/context?*`;
      await page.route(contextRoute, async (route) => {
        if (new URL(route.request().url()).searchParams.has("before")) await historyGate;
        await route.continue().catch(() => {});
      });
      // Context loading is real; avoid starting an agent just to persist the test branch.
      const agentRoute = `**/api/agent/${LONG}`;
      await page.route(agentRoute, (route) => route.fulfill({ json: {} }));
      try {
        const pendingHistory = page.waitForRequest(
          (request) =>
            request.url().includes(`/api/sessions/${LONG}/context?`) &&
            new URL(request.url()).searchParams.has("before"),
        );
        await page.locator(`[title="${text(0)}"]`).click();
        await pendingHistory;
        await page.getByRole("button", { name: "Branches", exact: true }).click();
        await page.getByText("E2E alternate history branch", { exact: true }).click();
        await page
          .locator("[data-entry-id='alternate']:not([data-message-role])")
          .waitFor({ state: "visible" });
        await page.screenshot({ path: join(artifacts, "scroll-restore-branch.png") });
      } finally {
        releaseHistory();
        await page.unroute(contextRoute);
        await page.unroute(agentRoute);
      }
      console.log(
        "PASS: session reading offsets, collapsed process details, and cancelled branch restoration",
      );
      await page.goto(`${base}/?session=${COMPACTED}`, { waitUntil: "domcontentloaded" });
      await heading.waitFor({ state: "visible" });
    }
    await checkExtensionDialogs(page, artifacts, viewport.width);
    if (viewport.width > 600) {
      // Top-bar panels behave like dismissable popovers: switching triggers is
      // mutual, while an outside click or Escape closes the active panel.
      await page.goto(`${base}/?session=${BRANCH}`, { waitUntil: "domcontentloaded" });
      await page.getByText("Active branch answer", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Branches", exact: true }).click();
      await page.locator('[data-top-panel-popup="branches"]').waitFor();
      await page.locator("[data-entry-id='new']:not([data-message-role])").click();
      assert.equal(await page.locator("[data-top-panel-popup]").count(), 0);
      const actions = page.getByRole("button", { name: "Session actions", exact: true });
      await actions.click();
      await page
        .getByRole("group", { name: "Session actions" })
        .getByRole("button", { name: "System prompt", exact: true })
        .click();
      await page.locator('[data-top-panel-popup="system"]').waitFor();
      await actions.click();
      await page
        .getByRole("group", { name: "Session actions" })
        .getByRole("button", { name: "Tool definitions", exact: true })
        .click();
      await page.locator('[data-top-panel-popup="tools"]').waitFor();
      assert.equal(await page.locator('[data-top-panel-popup="system"]').count(), 0);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("[data-top-panel-popup]").count(), 0);
      console.log("PASS: top-bar panels switch and dismiss on outside click or Escape");

      // A side conversation belongs only beside its source. Navigating to a
      // different main session hides it without deleting it; returning restores it.
      await page.goto(`${base}/?session=${SIDE_SOURCE}`, { waitUntil: "domcontentloaded" });
      await page.getByText("Side source answer", { exact: true }).waitFor();
      await page.getByText("Side answer sentinel", { exact: true }).waitFor();
      await page.locator('[title="Render **E2E markdown**"]').click();
      await page.getByText("E2E final answer", { exact: true }).waitFor();
      assert.equal(await page.getByText("Side answer sentinel", { exact: true }).count(), 0);
      await page.locator('[title="Side source task"]').click();
      await page.getByText("Side source answer", { exact: true }).waitFor();
      await page.getByText("Side answer sentinel", { exact: true }).waitFor();
      console.log("PASS: side conversation visibility follows its source session");

      // Exercise the complete handoff UI and persistence path. Only summary
      // generation is stubbed because E2E intentionally has no model credentials.
      await page.route(`**/api/agent/${HANDOFF}`, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const body = route.request().postDataJSON();
        if (body?.type !== "prepare_handoff") return route.continue();
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            success: true,
            data: {
              summary: "Generated handoff summary",
              visibleCommand: "/handoff verify next steps",
            },
          }),
        });
      });
      await page.goto(`${base}/?session=${HANDOFF}`, { waitUntil: "domcontentloaded" });
      await page.getByText("Handoff source answer", { exact: true }).waitFor();
      const composer = page.getByPlaceholder("Message… Type / for commands, @ for files");

      // Cancelling the preview must not create a successor or persist /handoff.
      await composer.fill("/handoff verify next steps");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      let dialog = page.getByRole("dialog", { name: "Continue in a new session" });
      await dialog.waitFor();
      assert.equal(await dialog.locator("textarea").inputValue(), "Generated handoff summary");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      const sourceAfterCancel = await api(`/api/sessions/${HANDOFF}`);
      assert.equal(
        sourceAfterCancel.context.messages.some(
          (entry) => entry.role === "user" && entry.content === "/handoff verify next steps",
        ),
        false,
      );

      // Confirming uses the edited summary, keeps the source selected, and
      // creates a navigable successor with a source link.
      await composer.fill("/handoff verify next steps");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      dialog = page.getByRole("dialog", { name: "Continue in a new session" });
      await dialog.waitFor();
      await dialog.locator("textarea").fill("Edited E2E handoff summary");

      // A creation race/failure keeps the dialog and the user's edits so the
      // operation can be retried safely.
      const handoffRoute = `**/api/sessions/${HANDOFF}/handoff`;
      await page.route(handoffRoute, (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ error: "Source became busy" }),
        }),
      );
      await dialog.getByRole("button", { name: "Create session", exact: true }).click();
      await dialog.getByRole("alert").getByText("Source became busy", { exact: true }).waitFor();
      assert.equal(await dialog.locator("textarea").inputValue(), "Edited E2E handoff summary");
      await page.unroute(handoffRoute);

      const createdResponse = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === `/api/sessions/${HANDOFF}/handoff` &&
          response.request().method() === "POST",
      );
      await dialog.getByRole("button", { name: "Create session", exact: true }).click();
      const created = await createdResponse;
      assert.equal(created.status(), 200);
      const createdBody = await created.json();
      assert.equal(typeof createdBody.newSessionId, "string");
      await dialog.waitFor({ state: "detached" });
      assert.equal(new URL(page.url()).searchParams.get("session"), HANDOFF);
      const successor = await api(`/api/sessions/${createdBody.newSessionId}`);
      assert.deepEqual(successor.info.relation, { kind: "handoff", sourceSessionId: HANDOFF });
      assert.ok(JSON.stringify(successor.context.messages).includes("Edited E2E handoff summary"));
      const sourceAfterCreate = await api(`/api/sessions/${HANDOFF}`);
      assert.equal(
        sourceAfterCreate.context.messages.some(
          (entry) => entry.role === "user" && entry.content === "/handoff verify next steps",
        ),
        true,
      );

      await page.goto(`${base}/?session=${createdBody.newSessionId}`, {
        waitUntil: "domcontentloaded",
      });
      await page.getByText("Handoff context", { exact: true }).waitFor();
      await page.getByText("Edited E2E handoff summary", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Open source chat", exact: true }).click();
      await page.waitForURL((url) => url.searchParams.get("session") === HANDOFF);
      console.log(
        "PASS: handoff preview cancellation, creation, persistence, and source navigation",
      );

      await page.goto(`${base}/?session=${RICH}`, { waitUntil: "domcontentloaded" });
      await page.locator(".markdown-code-block pre").waitFor();
      await checkChatAppearance(page);
    }
    assert.deepEqual(errors, [], `Browser errors at width ${viewport.width}`);
    console.log(
      `PASS: ${viewport.width}px browser pagination, branch, markdown, code, tool call, and compaction navigation`,
    );
    await context.tracing.stop();
    await context.close();
    context = undefined;
    page = undefined;
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  if (page) await page.screenshot({ path: join(artifacts, "failure.png") }).catch(() => {});
  if (context) await context.tracing.stop({ path: join(artifacts, "trace.zip") }).catch(() => {});
} finally {
  await browser?.close().catch(() => {});
  if (server && server.exitCode === null && server.signalCode === null) {
    server.kill("SIGTERM");
    const forceKill = setTimeout(() => server.kill("SIGKILL"), 10_000);
    await serverExited;
    clearTimeout(forceKill);
  }
  serverLog.end();
  rmSync(agentDir, { recursive: true, force: true });
  process.off("SIGINT", interrupt);
  process.off("SIGTERM", interrupt);
}
