import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

// Read-only production smoke. No prompts, session writes, or server restarts.
// Usage: node e2e/math-rendering.mjs BASE_URL SESSION_ID
// Choose a short math reply with no formula delimiters inside code examples.
const [base, sessionId] = process.argv.slice(2);
assert.ok(base && sessionId, 'Expected BASE_URL SESSION_ID');
const out = path.resolve('test-results/math-rendering', new URL(base).port || 'default');
await mkdir(out, {recursive:true});
const response = await fetch(`${base}/api/sessions/${sessionId}`);
assert.equal(response.status, 200);
const detail = await response.json();
const texts = detail.context.messages.filter(m => m.role === 'assistant')
  .flatMap(m => m.content.filter(b => b.type === 'text').map(b => b.text));
const source = texts.join('\n');
const expectedInline = (source.match(/\\\(/g) ?? []).length;
const expectedDisplay = (source.match(/\\\[/g) ?? []).length;
assert.ok(expectedInline > 0 && expectedDisplay > 0, 'Reply must contain inline and display math');
const browser = await chromium.launch();
const report = {base, sessionId, expectedInline, expectedDisplay, checks:[]};
try {
  for (const mobile of [false, true]) {
    const context = await browser.newContext({
      viewport: mobile ? {width:390,height:844} : {width:1440,height:980},
      isMobile:mobile,
      locale:'en-US',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/?session=${sessionId}`, {waitUntil:'domcontentloaded'});
    const body = page.locator('[data-message-text] .markdown-body');
    await body.first().waitFor({timeout:30000});
    await page.waitForFunction(() => document.querySelector('[data-message-text] .markdown-body .katex'));
    assert.equal(await body.locator('.katex').count(), expectedInline + expectedDisplay);
    assert.equal(await body.locator('.katex-display').count(), expectedDisplay);
    assert.equal(await body.locator('.katex-error').count(), 0);
    assert.ok(await body.locator('a[href^="https://"]').count() > 0);
    const plainText = await body.allTextContents();
    assert.ok(plainText.every(text => !text.includes('\\(') && !text.includes('\\[')));
    // Confirm KaTeX CSS/fonts are usable, not merely that markup was generated.
    assert.equal(await page.locator('.katex .katex-mathml').first().evaluate(el => getComputedStyle(el).position), 'absolute');
    await page.evaluate(() => document.fonts.ready);
    assert.deepEqual(errors, []);
    await page.screenshot({path:path.join(out, mobile ? 'mobile.png' : 'desktop.png')});
    report.checks.push({mobile, math:expectedInline + expectedDisplay, display:expectedDisplay, browserErrors:errors});
    await context.close();
  }
  await writeFile(path.join(out,'report.json'), JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} finally {
  await browser.close();
}
