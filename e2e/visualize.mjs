import assert from "node:assert/strict";
import { chromium } from "playwright";

// Local-file validation only: no Pi Web server, user profile, or skill installation.
const template = new URL("../skills/visualize/templates/interactive.html", import.meta.url);
const svg = new URL("../skills/visualize/templates/static-chart.svg", import.meta.url);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
  const errors = [];
  const remoteRequests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) remoteRequests.push(request.url());
  });
  await page.goto(template.href);
  const wave = page.locator("#wave");
  const initial = await wave.getAttribute("d");
  assert.ok(initial?.startsWith("M"));
  assert.match(await page.locator("#summary").innerText(), /Amplitude 1.0 units; frequency 1.0 Hz/);

  for (const [id, value] of [["amplitude", "1.7"], ["frequency", "2.2"]]) {
    const before = await wave.getAttribute("d");
    await page.locator(`#${id}`).fill(value);
    assert.notEqual(await wave.getAttribute("d"), before, `${id} must change the wave`);
  }
  assert.match(await page.locator("#summary").innerText(), /Amplitude 1.7 units; frequency 2.2 Hz/);
  await page.locator("#frequency").focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator("#frequency").inputValue(), "2.3");
  await page.locator("#amplitude").fill("0");
  assert.match(await page.locator("#summary").innerText(), /Amplitude 0.0 units/);

  for (const width of [320, 736, 1024]) {
    await page.setViewportSize({ width, height: 760 });
    await page.waitForFunction(() => {
      const chart = document.getElementById("chart");
      return Math.abs(chart.viewBox.baseVal.width - chart.getBoundingClientRect().width) < 1;
    });
    const layout = await page.evaluate(() => ({
      fits: document.documentElement.scrollWidth <= innerWidth,
      labelsFit: [...document.querySelectorAll("svg text")].every((node) => {
        const box = node.getBoundingClientRect();
        const chart = document.getElementById("chart").getBoundingClientRect();
        return box.left >= chart.left && box.right <= chart.right && box.top >= chart.top && box.bottom <= chart.bottom;
      }),
    }));
    assert.equal(layout.fits, true, `no page overflow at ${width}px`);
    assert.equal(layout.labelsFit, true, `chart labels fit at ${width}px`);
  }
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  assert.equal(await page.locator("body").evaluate((element) => getComputedStyle(element).backgroundColor), "rgb(23, 28, 38)");

  // Verify the static SVG also loads in an <img>, not only as an SVG document.
  await page.goto(svg.href);
  assert.equal(await page.locator("parsererror").count(), 0);
  assert.equal(await page.locator("svg").count(), 1);
  const image = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  }, svg.href);
  assert.deepEqual(image, { width: 640, height: 360 });
  assert.deepEqual(remoteRequests, [], "templates must not make remote requests");
  assert.deepEqual(errors, [], "templates must have no browser errors");
  console.log("Visualize local-file checks passed: sliders, keyboard, 320/736/1024px layouts, dark mode, SVG image, no network/errors.");
} finally {
  await browser.close();
}
