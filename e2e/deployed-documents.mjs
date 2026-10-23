import assert from "node:assert/strict";
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { createJiti } from "jiti";

// Opt-in live deployment acceptance. Never starts/restarts a server, edits
// credentials/preferences, or borrows an existing chat. --with-model sends one
// real user task using the configured default model; it can incur model usage.
const base = process.env.MY_PI_TEST_BASE_URL ?? "http://127.0.0.1:30141";
const deployedRoot = process.env.MY_PI_DEPLOYED_ROOT ?? path.join(homedir(), "Library/Application Support/My pi/server");
const fixtures = process.env.MY_PI_DOCUMENT_FIXTURES;
assert.ok(fixtures, "Set MY_PI_DOCUMENT_FIXTURES to a completed original-runtime smoke workspace");
const withModel = process.argv.includes("--with-model");
const artifacts = path.resolve("test-results/deployed-documents");
await mkdir(artifacts, { recursive: true });
const report = { base, deployedRoot, started: new Date().toISOString(), withModel, checks: [], errors: [] };
const save = () => writeFile(path.join(artifacts, "result.json"), JSON.stringify(report, null, 2));
const pass = async (name, details) => { report.checks.push({ name, passed: true, ...(details ? { details } : {}) }); console.log(`PASS: ${name}`); await save(); };
async function api(url, body, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(`${base}${url}`, { method, headers: { Origin: base, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(60_000) });
  const data = await response.json();
  assert.ok(response.ok, `${method} ${url}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
const jiti = createJiti(import.meta.url);
const { parseAttachmentMessage } = await jiti.import("../lib/chat-attachments.ts");
const encodePath = (file) => file.split("/").filter(Boolean).map(encodeURIComponent).join("/");
const fileUrl = (file, type, sessionId) => `${base}/api/files/${encodePath(file)}?${new URLSearchParams({ type, sessionId })}`;
let browser, page, sessionId;
try {
  const installationRoot = path.join(deployedRoot, ".local/codex-documents");
  const installation = JSON.parse(await readFile(path.join(installationRoot, "installation.json"), "utf8"));
  let count = 0;
  for (const source of installation.sources) for (const file of source.files) {
    const bytes = await readFile(path.join(installationRoot, "plugins", source.kind, file.path));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256);
    count++;
  }
  await pass("Deployed original resource integrity", { version: installation.version, files: count });
  const capability = await api("/api/sandbox/capability");
  assert.equal(capability.available, true);
  const { cwd } = await api("/api/default-cwd", {});
  report.workspace = cwd;
  const initialized = await api("/api/agent/new", { cwd, projectId: null, type: "ensure_session", toolNames: ["read", "bash", "edit", "write"] });
  sessionId = initialized.sessionId;
  report.sessionId = sessionId;
  report.model = initialized.model;
  // The SDK intentionally hides dormant, unpersisted Chats from history.
  // A harmless sandboxed shell result saves OUR Chat without model usage.
  await api(`/api/agent/${sessionId}`, { type: "bash", command: "printf 'deployment document acceptance fixture\\n'" });
  await api(`/api/sessions/${sessionId}`, { name: "部署文档验收" }, "PATCH");
  const commands = await api(`/api/agent/${sessionId}`, { type: "get_commands" });
  for (const name of ["skill:codex-pdf", "skill:codex-documents", "skill:codex-spreadsheets"]) assert.ok(commands.data.commands.some((command) => command.name === name), name);
  const policy = await api(`/api/sessions/${sessionId}/sandbox`);
  assert.equal(policy.effective.mode, "workspace-write");
  assert.equal(policy.effective.network, false);
  report.policy = policy.effective;
  await pass("Fresh deployed session loads all original skills with workspace-write/network-off Sandbox");

  // This Chat is now saved and can exercise its own override without touching
  // another Chat or a Project-level setting.
  const uploadUrl = (id, workspace = cwd) => `${base}/api/chat-attachments?${new URLSearchParams({ cwd: workspace, ...(id ? { sessionId: id } : {}) })}`;
  const deniedBody = () => { const body = new FormData(); body.append("files", new Blob(["acceptance test"]), "denied.pdf"); return body; };
  await api(`/api/agent/${sessionId}`, { type: "set_sandbox", override: "read-only" });
  assert.equal((await fetch(uploadUrl(sessionId), { method: "POST", body: deniedBody() })).status, 403);
  await api(`/api/agent/${sessionId}`, { type: "set_sandbox", override: policy.override });
  assert.equal((await fetch(uploadUrl(null), { method: "POST", body: deniedBody() })).status, 400);
  assert.equal((await fetch(uploadUrl(sessionId, homedir()), { method: "POST", body: deniedBody() })).status, 403);
  assert.equal((await fetch(uploadUrl(sessionId), { method: "POST", body: deniedBody(), headers: { Origin: "https://untrusted.example" } })).status, 403);
  await pass("Live endpoint rejects missing Chat identity, read-only uploads, outside paths and CSRF");

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 980 }, locale: "en-US" });
  page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.setDefaultNavigationTimeout(90_000);
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  // Safety rail: a broken URL restore must not upload to some existing Chat.
  await page.route("**/api/chat-attachments?**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("cwd") !== cwd || url.searchParams.get("sessionId") !== sessionId) {
      browserErrors.push(`Wrong upload context: ${url.search}`);
      return route.fulfill({ status: 409, json: { error: "Acceptance test refused to borrow another Chat" } });
    }
    return route.continue();
  });
  await page.goto(`${base}/?session=${sessionId}`, { waitUntil: "domcontentloaded" });
  const picker = page.locator("fieldset input[type=file]");
  await picker.waitFor({ state: "attached" });
  const inputs = [
    { name: "报告 [验收] #1.pdf", mimeType: "application/pdf", buffer: await readFile(path.join(fixtures, "pdf/source.pdf")) },
    { name: "文档 [验收] #2.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: await readFile(path.join(fixtures, "documents/source.docx")) },
    { name: "预算 [2026] #3.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: await readFile(path.join(fixtures, "spreadsheets/source.xlsx")) },
  ];
  const uploadedResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/chat-attachments" && response.request().method() === "POST");
  await picker.setInputFiles(inputs);
  const uploaded = await uploadedResponse;
  assert.equal(uploaded.status(), 200, await uploaded.text());
  const { attachments } = await uploaded.json();
  report.attachments = attachments;
  for (const [index, file] of attachments.entries()) {
    await page.getByRole("button", { name: `Remove ${file.name}`, exact: true }).waitFor();
    assert.ok(file.path.startsWith(cwd + path.sep), "Uploaded file belongs to the new test workspace");
    assert.deepEqual(await readFile(file.path), inputs[index].buffer);
    const download = await fetch(fileUrl(file.path, "download", sessionId));
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), inputs[index].buffer);
  }
  assert.equal(attachments.length, 3);
  const send = page.getByRole("button", { name: "Send", exact: true });
  assert.equal(await send.isEnabled(), true);
  await pass("Deployed browser uploads three valid documents with Chinese/special filenames and byte-exact downloads");

  const checkPreviews = async () => {
  for (const index of [1, 0]) {
    const file = attachments[index];
    const previewResponse = page.waitForResponse((response) => response.url().includes(encodeURIComponent(file.name)) && new URL(response.url()).searchParams.get("type") === (index === 1 ? "preview" : "read"));
    await page.locator("a").filter({ hasText: file.name }).first().click();
    const preview = await previewResponse;
    assert.equal(preview.status(), 200);
    assert.match(preview.headers()["content-type"], index === 1 ? /text\/html/ : /application\/pdf/);
    await page.locator("iframe").waitFor({ state: "visible" });
    if (index === 1) await page.frameLocator("iframe").getByText("Before editing", { exact: true }).waitFor();
    await page.screenshot({ path: path.join(artifacts, index === 1 ? "word-preview.png" : "pdf-preview.png"), clip: { x: 270, y: 0, width: 1170, height: 980 } });
    await page.getByRole("button", { name: `Close ${file.name}`, exact: true }).click();
  }
  await pass("Actual deployed Word and PDF viewers open valid uploaded files");
  };
  if (!withModel) {
    await pass("Browser-only checks complete; real model task skipped (use --with-model)");
  } else {
    const resultPath = path.join(cwd, "output/spreadsheets/部署验收.xlsx");
    report.resultPath = resultPath;
    const prompt = `这是本机部署验收，只处理本条消息的三个测试附件，不要访问其他聊天、凭证或无关目录。请使用已加载的 codex-pdf、codex-documents、codex-spreadsheets skill 及原版运行时，保留所有上传原件，不安装或下载任何东西，不改变 Sandbox 或审批策略。\n1. 读取 PDF，报告页数和第一页的一句文字。\n2. 读取 Word，报告标题和普通段落文本，不修改 Word。\n3. 用原版 @oai/artifact-tool 导入 Excel 的 Summary 表，报告修改前 D5。只把 B2 从 2 改为 4，保留其他值、公式及格式，重算，并导出到 ${JSON.stringify(resultPath)}。再次验证修改后 B2 为 4、D5 为 100、D5 公式为 =SUM(D2:D3)，原件的 D5 仍为 80。渲染 A1:D5 并检查可读性。不得使用 openpyxl/xlsxwriter/pandas 写 Excel。\n这是很小的回归用例，不需要重新设计表格。最终简要报告这三项实际结果，并用普通 Markdown 本机链接交付已验证的 Excel（不要输出 Codex 专有文件指令）。`;
    await page.locator("fieldset textarea").fill(prompt);
    const acceptedResponse = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/agent/${sessionId}` && response.request().postDataJSON()?.type === "prompt", { timeout: 90_000 });
    await send.click();
    const accepted = await acceptedResponse;
    assert.equal(accepted.status(), 200, await accepted.text());
    await pass("Real deployed composer sent and server accepted one document acceptance task", report.model);
    const deadline = Date.now() + 8 * 60_000;
    let detail, lastProgress = "";
    while (Date.now() < deadline) {
      const state = await api(`/api/agent/${sessionId}`);
      detail = await api(`/api/sessions/${sessionId}?tail=1000`);
      const messages = detail.context.messages;
      const assistant = messages.filter((message) => message.role === "assistant");
      const last = assistant.at(-1);
      const lastText = last?.content?.filter((block) => block.type === "text").map((block) => block.text).join("\n") ?? "";
      const active = state.state?.isStreaming || state.state?.isPromptRunning || state.state?.isBashRunning || state.state?.isCompacting;
      const progress = `${messages.length} messages, active=${Boolean(active)}`;
      if (progress !== lastProgress) { console.log(`MODEL: ${progress}`); lastProgress = progress; }
      if (!active && last && !last.content?.some((block) => block.type === "toolCall")) {
        assert.ok(!last.errorMessage && last.stopReason !== "error", last.errorMessage ?? "Model error");
        assert.ok(lastText, "Model returned no final text");
        report.finalText = lastText;
        await writeFile(path.join(artifacts, "model-final.md"), lastText);
        break;
      }
      await delay(3000);
    }
    assert.ok(report.finalText, "Model task did not finish within eight minutes; inspect the test chat");
    const user = detail.context.messages.find((message) => message.role === "user");
    const text = typeof user.content === "string" ? user.content : user.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
    assert.deepEqual(parseAttachmentMessage(text).files, attachments);
    assert.ok((await stat(resultPath)).size > 0);
    for (const [index, file] of attachments.entries()) assert.deepEqual(await readFile(file.path), inputs[index].buffer);
    // Read-only independent validation; never author Excel with the verifier.
    process.env.MY_PI_CODEX_DOCUMENTS_DIR = installationRoot;
    const { execFileSandboxed } = await jiti.import(path.join(deployedRoot, "lib/sandbox/exec.ts"));
    const validation = `from openpyxl import load_workbook\nimport json\ns=load_workbook(${JSON.stringify(attachments[2].path)},data_only=True)['Summary']\ne=load_workbook(${JSON.stringify(resultPath)},data_only=True)['Summary']\nf=load_workbook(${JSON.stringify(resultPath)},data_only=False)['Summary']\nassert s['B2'].value == 2\nassert s['D5'].value == 80\nassert e['B2'].value == 4\nassert e['D5'].value == 100\nassert f['D5'].value == '=SUM(D2:D3)'\nassert f['D2'].value == '=B2*C2'\nassert f['D3'].value == '=B3*C3'\nprint(json.dumps({'before':s['D5'].value,'after':e['D5'].value,'formula':f['D5'].value}))`;
    const verified = await execFileSandboxed(process.execPath, [path.join(installationRoot, "runtime.mjs"), "python", "-c", validation], { cwd, policy: policy.effective, timeout: 30_000 });
    report.validation = JSON.parse(verified.stdout.trim());
    const toolText = detail.context.messages.filter((message) => message.role === "assistant").flatMap((message) => message.content ?? []).filter((block) => block.type === "toolCall").map((block) => JSON.stringify(block.input ?? block.arguments)).join("\n");
    assert.match(toolText, /artifact-tool/);
    await pass("Real model used artifact-tool; output values/formulas verified independently; uploaded originals unchanged", report.validation);
    await api(`/api/agent/${sessionId}`, { type: "set_sandbox", override: "read-only" });
    assert.equal((await fetch(uploadUrl(sessionId), { method: "POST", body: deniedBody() })).status, 403);
    await api(`/api/agent/${sessionId}`, { type: "set_sandbox", override: policy.override });
    await pass("Saved live Chat read-only policy rejects uploads, then restores its original policy");
    await page.reload({ waitUntil: "domcontentloaded" });
    for (const file of attachments) await page.locator("a").filter({ hasText: file.name }).first().waitFor();
    assert.equal(await page.locator("body").innerText().then((text) => text.includes("my-pi:attachments:v1:")), false);
    await pass("Refresh restores real persisted message and attachment cards without exposing the transport envelope");
    await checkPreviews();
    const tagged = await page.locator("a").evaluateAll((links, target) => {
      const link = links.find((element) => { try { return decodeURIComponent(element.getAttribute("href") ?? "").includes(target); } catch { return false; } });
      if (!link) return false;
      link.dataset.deploymentResult = "true";
      return true;
    }, resultPath);
    assert.equal(tagged, true, "Final answer contains a usable local output link");
    await page.locator('a[data-deployment-result="true"]').click();
    const outputDownload = page.locator('a[download="部署验收.xlsx"]');
    await outputDownload.waitFor({ state: "visible" });
    const downloadEvent = page.waitForEvent("download");
    await outputDownload.click();
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), "部署验收.xlsx");
    assert.deepEqual(await readFile(await download.path()), await readFile(resultPath));
    await pass("Final model output opens in the deployed UI and downloads byte-exactly");
  }
  assert.deepEqual(browserErrors, []);
  await pass("No browser JavaScript exceptions");
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.errors.push(error.stack ?? String(error));
  console.error(error);
  await page?.screenshot({ path: path.join(artifacts, "failure.png"), clip: { x: 270, y: 0, width: 1170, height: 980 } }).catch(() => {});
  if (sessionId) await api(`/api/agent/${sessionId}`, { type: "abort" }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  // Retain only this acceptance Chat and its workspace/results as evidence.
  report.finished = new Date().toISOString();
  await save();
  console.log(`REPORT: ${path.join(artifacts, "result.json")}`);
}
