import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

// Resume only the UI checks of an existing acceptance report. No inference,
// preference edits, new Chats or server lifecycle operations.
const directory = path.resolve("test-results/deployed-documents");
const reportPath = path.join(directory, "result.json");
const report = JSON.parse(await readFile(reportPath, "utf8"));
const base = process.env.MY_PI_TEST_BASE_URL ?? report.base;
const artifacts = process.env.MY_PI_UI_ARTIFACTS ?? directory;
await mkdir(artifacts, { recursive: true });
const expectSpreadsheetView = process.argv.includes("--expect-spreadsheet-view");
assert.deepEqual(report.validation, { before: 80, after: 100, formula: "=SUM(D2:D3)" });
const result = { base, sessionId: report.sessionId, started: new Date().toISOString(), checks: [], errors: [] };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 980 }, locale: "en-US" });
page.setDefaultTimeout(45_000);
page.setDefaultNavigationTimeout(90_000);
page.on("pageerror", (error) => result.errors.push(error.message));
const pass = (name) => { result.checks.push({ name, passed: true }); console.log(`PASS: ${name}`); };
try {
  await page.goto(`${base}/?session=${report.sessionId}`, { waitUntil: "domcontentloaded" });
  for (const index of [1, 0]) {
    const file = report.attachments[index];
    const previewResponse = page.waitForResponse((response) => response.url().includes(encodeURIComponent(file.name)) && new URL(response.url()).searchParams.get("type") === (index === 1 ? "preview" : "read"));
    await page.locator("a").filter({ hasText: file.name }).first().click();
    const preview = await previewResponse;
    assert.equal(preview.status(), 200);
    assert.match(preview.headers()["content-type"], index === 1 ? /text\/html/ : /application\/pdf/);
    await page.locator("iframe").waitFor({ state: "visible" });
    if (index === 1) await page.frameLocator("iframe").getByText("Before editing", { exact: true }).waitFor();
    await page.screenshot({ path: path.join(artifacts, index === 1 ? "word-preview.png" : "pdf-preview.png"), clip: { x: 270, y: 0, width: 1170, height: 980 } });
    await page.getByRole("button", { name: `Close ${file.name}`, exact: true }).click();
    pass(index === 1 ? "Deployed DOCX viewer displays expected body text" : "Deployed PDF viewer opens the uploaded PDF");
  }
  const tagged = await page.locator("a").evaluateAll((links, target) => {
    const link = links.find((element) => { try { return decodeURIComponent(element.getAttribute("href") ?? "").includes(target); } catch { return false; } });
    if (!link) return false;
    link.dataset.deploymentResult = "true";
    return true;
  }, report.resultPath);
  assert.equal(tagged, true, "Final answer has a usable local output link");
  const binaryReads = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (decodeURIComponent(url.pathname).includes("部署验收.xlsx") && url.searchParams.get("type") === "read") binaryReads.push(url.pathname);
  });
  await page.locator('a[data-deployment-result="true"]').click();
  if (expectSpreadsheetView) {
    await page.getByTestId("spreadsheet-download-view").waitFor({ state: "visible" });
    assert.deepEqual(binaryReads, [], "Binary XLSX must never be decoded as UTF-8 text");
    pass("Production XLSX uses the download-only view, not binary text");
  }
  const downloadLink = page.locator('a[download="部署验收.xlsx"]');
  await downloadLink.waitFor({ state: "visible" });
  const downloaded = page.waitForEvent("download");
  await downloadLink.click();
  const download = await downloaded;
  assert.equal(download.suggestedFilename(), "部署验收.xlsx");
  assert.deepEqual(await readFile(await download.path()), await readFile(report.resultPath));
  pass("Final real-model XLSX opens and downloads byte-exactly");
  await page.screenshot({ path: path.join(artifacts, "xlsx-download.png"), clip: { x: 270, y: 0, width: 1170, height: 980 } });
  assert.deepEqual(result.errors, []);
  pass("No browser JavaScript exceptions");
  result.passed = true;
} catch (error) {
  result.passed = false;
  result.errors.push(error.stack ?? String(error));
  await page.screenshot({ path: path.join(artifacts, "ui-failure.png"), clip: { x: 270, y: 0, width: 1170, height: 980 } }).catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  result.finished = new Date().toISOString();
  await writeFile(path.join(artifacts, "ui-result.json"), JSON.stringify(result, null, 2));
  if (result.passed && base === report.base && !process.env.MY_PI_UI_ARTIFACTS) {
    report.harnessRetries = [...(report.harnessRetries ?? []), ...report.errors];
    report.errors = [];
    report.checks.push(...result.checks);
    report.passed = true;
    report.finished = result.finished;
    await writeFile(reportPath, JSON.stringify(report, null, 2));
  }
}
