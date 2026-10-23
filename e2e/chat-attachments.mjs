import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdtemp, mkdir, writeFile, appendFile, readFile, rm, access } from "node:fs/promises";
import { createWriteStream, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { createJiti } from "jiti";

// Isolated profile and separate checkout server; never touches the user's running app/profile.
const root = dirname(dirname(fileURLToPath(import.meta.url)));
assert.equal(existsSync(join(root, ".next/dev/lock")), false, "This checkout already has a dev server");
const jiti = createJiti(import.meta.url);
const { buildAttachmentMessage, parseAttachmentMessage } = await jiti.import("../lib/chat-attachments.ts");
const agentDir = await mkdtemp(join(tmpdir(), "my-pi-attachment-e2e-"));
const project = join(agentDir, "project");
const sessions = join(agentDir, "sessions", "fixture");
const artifacts = join(root, "test-results/chat-attachments");
await mkdir(project); await mkdir(sessions, { recursive: true }); await mkdir(artifacts, { recursive: true });
// A fake, non-networked model permits ensure_session/get_commands without a paid prompt.
await writeFile(join(agentDir, "models.json"), JSON.stringify({ providers: {
  "attachment-e2e": { baseUrl: "http://127.0.0.1:9", apiKey: "fixture-not-a-real-key", api: "openai-responses", models: [{ id: "fixture", name: "Attachment fixture", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 1024 }] },
} }));
await writeFile(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "attachment-e2e", defaultModel: "fixture" }));
const sessionId = randomUUID();
const readonlyId = randomUUID();
const otherId = randomUUID();
const now = new Date().toISOString();
const sessionFile = (id) => join(sessions, `${now.replaceAll(":", "-")}_${id}.jsonl`);
for (const [id, mode] of [[sessionId, "workspace-write"], [readonlyId, "read-only"], [otherId, "workspace-write"]]) {
  await writeFile(sessionFile(id), [
    { type: "session", version: 3, id, cwd: project, timestamp: now },
    { type: "custom", customType: "pi-web:sandbox", id: "policy", parentId: null, timestamp: now, data: { version: 1, override: mode, effective: { mode, projectRoot: project, network: false } } },
    { type: "message", id: "question", parentId: "policy", timestamp: now, message: { role: "user", content: `Fixture ${id}` } },
  ].map(JSON.stringify).join("\n") + "\n");
}
const probe = createServer(); probe.listen(0, "127.0.0.1"); await once(probe, "listening");
const port = probe.address().port; await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${port}`;
const log = createWriteStream(join(artifacts, "server.log"));
const server = spawn(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "dev", "-H", "127.0.0.1", "-p", String(port)], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_WEB_PASSWORD: "", NEXT_TELEMETRY_DISABLED: "1" },
});
server.stdout.pipe(log); server.stderr.pipe(log);
const exited = once(server, "exit");
let browser;
let page;
try {
  const deadline = Date.now() + 120_000;
  while (true) {
    assert.equal(server.exitCode, null, "Source dev server exited; see server.log");
    const response = await fetch(`${base}/api/sessions`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (response?.ok) break;
    assert.ok(Date.now() < deadline, "Dev server did not become ready");
    await delay(250);
  }
  const initialize = await fetch(`${base}/api/agent/new`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cwd: project, type: "ensure_session", toolNames: ["read", "bash", "edit", "write"] }) });
  const initialized = await initialize.json();
  assert.equal(initialize.status, 200, JSON.stringify(initialized));
  const commandsResponse = await fetch(`${base}/api/agent/${initialized.sessionId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "get_commands" }) });
  const commands = await commandsResponse.json();
  for (const name of ["skill:codex-pdf", "skill:codex-documents", "skill:codex-spreadsheets"]) assert.ok(commands.data.commands.some((command) => command.name === name), `Runtime exposes ${name}`);
  const freshUpload = new FormData(); freshUpload.append("files", new Blob(["first upload"]), "first.txt");
  const freshResponse = await fetch(`${base}/api/chat-attachments?${new URLSearchParams({ cwd: project, sessionId: initialized.sessionId })}`, { method: "POST", body: freshUpload });
  assert.equal(freshResponse.status, 200, await freshResponse.text());
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 850 }, locale: "en-US" });
  page.setDefaultTimeout(60_000);
  page.setDefaultNavigationTimeout(120_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/?session=${sessionId}`, { waitUntil: "domcontentloaded" });
  const picker = page.locator("fieldset input[type=file]");
  await picker.waitFor({ state: "attached" });
  const files = [
    { name: "report.pdf", mimeType: "application/pdf", buffer: Buffer.from("PDF transport fixture") },
    { name: "文档.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("DOCX transport fixture") },
    { name: "预算 [2026] #1.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("XLSX transport fixture") },
  ];
  const uploadResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/chat-attachments");
  await picker.setInputFiles(files);
  const response = await uploadResponse;
  assert.equal(response.status(), 200, await response.text());
  const { attachments } = await response.json();
  assert.equal(attachments.length, 3);
  for (const [index, file] of attachments.entries()) {
    await page.getByRole("button", { name: `Remove ${file.name}`, exact: true }).waitFor();
    assert.deepEqual(await readFile(file.path), files[index].buffer);
  }
  assert.equal(await page.getByRole("button", { name: "Send", exact: true }).isEnabled(), true, "Attachment-only messages can be sent");
  const composer = page.locator("fieldset textarea");
  await composer.fill("Analyze my documents");
  // Preserve the existing tab/draft, then switch back without reloading the app.
  await page.getByText(`Fixture ${otherId}`, { exact: true }).first().click();
  await page.getByText(`Fixture ${sessionId}`, { exact: true }).first().click();
  await page.getByRole("button", { name: "Remove report.pdf", exact: true }).waitFor();
  assert.equal(await composer.inputValue(), "Analyze my documents");
  await page.getByRole("button", { name: "Remove 文档.docx", exact: true }).click();
  assert.equal(await page.getByRole("button", { name: "Remove 文档.docx", exact: true }).count(), 0);
  await access(attachments[1].path); // Removing a draft card never deletes a shared original.

  const form = new FormData(); form.append("files", new Blob(["forbidden"]), "forbidden.pdf");
  const missingSession = await fetch(`${base}/api/chat-attachments?${new URLSearchParams({ cwd: project })}`, { method: "POST", body: new FormData() });
  assert.equal(missingSession.status, 400, "Uploads require the actual Chat identity");
  const query = new URLSearchParams({ cwd: project, sessionId: readonlyId });
  const denied = await fetch(`${base}/api/chat-attachments?${query}`, { method: "POST", body: form });
  assert.equal(denied.status, 403);
  const outside = new URLSearchParams({ cwd: agentDir, sessionId });
  assert.equal((await fetch(`${base}/api/chat-attachments?${outside}`, { method: "POST", body: form })).status, 403);
  const csrf = await fetch(`${base}/api/chat-attachments?${new URLSearchParams({ cwd: project, sessionId })}`, { method: "POST", body: form, headers: { Origin: "https://untrusted.example" } });
  assert.equal(csrf.status, 403);

  // Seed the same canonical transport a real accepted prompt persists; no paid model run.
  await appendFile(sessionFile(sessionId), JSON.stringify({ type: "message", id: "attachment-message", parentId: "question", timestamp: now,
    message: { role: "user", content: buildAttachmentMessage("Persisted attachment question", attachments) } }) + "\n");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("Persisted attachment question", { exact: true }).waitFor();
  const history = page.locator('[data-entry-id="attachment-message"]').first();
  await history.getByRole("link", { name: "report.pdf", exact: false }).waitFor();
  assert.equal(await history.innerText().then((text) => text.includes("my-pi:attachments")), false);
  const download = page.waitForEvent("download");
  void download.catch(() => {}); // Keep a failed click from orphaning the dev server during teardown.
  await history.getByRole("link", { name: "Download file", exact: true }).first().click();
  const saved = await download;
  assert.equal(saved.suggestedFilename(), "report.pdf");
  assert.deepEqual(await readFile(await saved.path()), files[0].buffer);
  await page.screenshot({ path: join(artifacts, "attachments.png") });
  const spreadsheetReads = [];
  const spreadsheet = attachments[2];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (decodeURIComponent(url.pathname).includes(spreadsheet.name) && url.searchParams.get("type") === "read") spreadsheetReads.push(url.pathname);
  });
  await history.getByRole("link", { name: new RegExp("预算") }).click();
  await page.getByTestId("spreadsheet-download-view").waitFor({ state: "visible" });
  assert.deepEqual(spreadsheetReads, [], "Binary spreadsheets never request a UTF-8 source preview");
  const sheetDownload = page.waitForEvent("download");
  void sheetDownload.catch(() => {});
  await page.getByTestId("spreadsheet-download-view").getByRole("link", { name: "Download file", exact: true }).click();
  assert.deepEqual(await readFile(await (await sheetDownload).path()), files[2].buffer);
  await page.screenshot({ path: join(artifacts, "spreadsheet-download.png") });
  await page.getByRole("button", { name: `Close ${spreadsheet.name}`, exact: true }).click();
  // Click Send for an attachment-only message, but intercept the actual prompt
  // command. This verifies the composer transport without invoking a model.
  let capturePrompt;
  const promptReceived = new Promise((resolve) => { capturePrompt = resolve; });
  await page.route(`**/api/agent/${sessionId}`, async (route) => {
    const request = route.request();
    const body = request.method() === "POST" ? request.postDataJSON() : null;
    if (body?.type !== "prompt") return route.continue();
    capturePrompt(body);
    await route.fulfill({ json: { success: true, command: "prompt" } });
  });
  const sendUpload = page.waitForResponse((result) => new URL(result.url()).pathname === "/api/chat-attachments");
  await picker.setInputFiles([files[0]]);
  const sendFiles = (await (await sendUpload).json()).attachments;
  await page.getByRole("button", { name: "Remove report.pdf", exact: true }).waitFor();
  await composer.fill("");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const prompt = await Promise.race([promptReceived, delay(30_000, undefined, { ref: false }).then(() => { throw new Error("Attachment-only prompt not sent"); })]);
  assert.deepEqual(parseAttachmentMessage(prompt.message), { text: "", files: sendFiles });
  assert.deepEqual(errors, []);
  console.log("PASS: skill registration, dormant-session/real uploads, Unicode filenames, attachment-only prompt transport, drafts, read-only/CSRF/workspace boundaries, persisted history and byte-exact download. No model calls.");
} catch (error) {
  await page?.screenshot({ path: join(artifacts, "failure.png") }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    server.kill("SIGTERM");
    const force = setTimeout(() => server.kill("SIGKILL"), 10_000);
    await exited;
    clearTimeout(force);
  }
  log.end();
  // Some Next versions leave a metadata file after releasing the actual lock.
  // Remove only this test's dead server marker, never another server's lock.
  try {
    const lockPath = join(root, ".next/dev/lock");
    const lock = JSON.parse(await readFile(lockPath, "utf8"));
    if (lock.port === port && Number.isInteger(lock.pid) && lock.pid > 0) {
      let alive = true;
      try { process.kill(lock.pid, 0); } catch (error) { if (error.code === "ESRCH") alive = false; }
      if (!alive) await rm(lockPath, { force: true });
    }
  } catch { /* Best-effort cleanup; leave any unrecognized marker untouched. */ }
  await rm(agentDir, { recursive: true, force: true });
}
