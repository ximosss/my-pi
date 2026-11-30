// Run against an existing dev server: node e2e/settings-ui.mjs
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const base = process.env.E2E_BASE_URL || "http://127.0.0.1:30141";
const artifacts = fileURLToPath(new URL("../test-results/settings-ui/", import.meta.url));
await mkdir(artifacts, { recursive: true });

const browser = await chromium.launch();

try {
  for (const viewport of [
    { name: "desktop", width: 1440, height: 900 },
    { name: "mobile", width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      locale: "en-US",
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.route(/\/api\/sessions(?:\?.*)?$/, (route) => route.fulfill({ json: { sessions: [] } }));
    await page.route("**/api/schedules", (route) => route.fulfill({ json: { tasks: [], runs: [] } }));
    await page.goto(base);
    await page.getByText("No sessions found", { exact: true }).waitFor({ state: "attached" });

    if (viewport.width <= 640) {
      const showSidebar = page.getByRole("button", { name: "Show sidebar", exact: true });
      await showSidebar.waitFor();
      if (await showSidebar.isVisible()) await showSidebar.click();
    }
    await page.getByRole("button", { name: "Settings", exact: true }).click();

    const dialog = page.locator(".settings-dialog-surface");
    await dialog.waitFor();

    // Verify design tokens are resolved on :root.
    const tokens = await page.locator("html").evaluate((root) => {
      const style = getComputedStyle(root);
      return {
        radiusMd: style.getPropertyValue("--ui-radius-md").trim(),
        controlHeightMd: style.getPropertyValue("--control-height-md").trim(),
        statusDanger: style.getPropertyValue("--status-danger").trim(),
        statusSuccess: style.getPropertyValue("--status-success").trim(),
        statusWarning: style.getPropertyValue("--status-warning").trim(),
      };
    });
    assert.equal(tokens.radiusMd, "8px");
    assert.equal(tokens.controlHeightMd, "32px");
    assert.ok(tokens.statusDanger.length > 0);
    assert.ok(tokens.statusSuccess.length > 0);
    assert.ok(tokens.statusWarning.length > 0);

    // Verify dialog fits viewport and has no horizontal overflow.
    const box = await dialog.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width, `${viewport.name}: dialog must fit viewport width`);
    assert.equal(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
      `${viewport.name}: dialog must not horizontally overflow`,
    );

    // Verify Theme swatch cards & Language cards render with consistent geometry.
    const swatchCount = await page.locator(".settings-theme-swatch").count();
    assert.equal(swatchCount, 6, `${viewport.name}: expected 6 theme preview swatches`);
    const themeHeight = await page.locator(".settings-theme-option").first().evaluate((el) => Math.round(el.getBoundingClientRect().height));
    const langHeight = await page.locator(".settings-language-option").first().evaluate((el) => Math.round(el.getBoundingClientRect().height));
    assert.ok(themeHeight >= 60, `${viewport.name}: theme swatch card height (${themeHeight}px) should be >= 60px`);
    assert.equal(langHeight, 40, `${viewport.name}: language option height should be 40px`);

    const slider = page.getByRole("slider", { name: "Chat font size" });
    const fontSize = await slider.inputValue();
    assert.ok((await slider.boundingBox())?.height >= 24, `${viewport.name}: slider hit area should be at least 24px tall`);
    await slider.press("ArrowRight");
    assert.equal(Number(await slider.inputValue()), Number(fontSize) + 1);
    await slider.press("ArrowLeft");
    assert.equal(await slider.inputValue(), fontSize);
    await slider.blur();

    await page.screenshot({ path: `${artifacts}/general-light-${viewport.name}.png`, animations: "disabled" });

    // Switch to dark theme and capture General + Models + Connections on desktop.
    if (viewport.name === "desktop") {
      await page.getByRole("radio", { name: "Dark", exact: true }).locator("..").click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
      await page.screenshot({ path: `${artifacts}/general-dark-desktop.png`, animations: "disabled" });

      for (const tabName of ["Models", "Connections", "Scheduled"]) {
        const tab = page.locator(".settings-section-tab", { hasText: tabName });
        await tab.click();
        assert.equal(await tab.getAttribute("aria-current"), "page");
        assert.equal(await tab.evaluate((el) => getComputedStyle(el, "::before").top), "8px");
        await page.waitForTimeout(150);
        assert.equal(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
          true,
          `desktop ${tabName}: dialog must not horizontally overflow`,
        );
        const visibleHost = page.locator(".settings-section-host:not([hidden])");
        assert.equal(await visibleHost.locator(".config-sidebar-header .config-sidebar-icon-button").count() >= 1, true, `desktop ${tabName}: must expose top-right add action in ConfigSidebarHeader`);
        assert.equal(await visibleHost.locator(".config-list-action").count(), 0, `desktop ${tabName}: must not render legacy bottom ConfigListAction`);
        assert.equal(await visibleHost.locator(".config-save-bar").count(), 0, `desktop ${tabName}: must not render empty save bar when not dirty`);
        await page.screenshot({ path: `${artifacts}/${tabName.toLowerCase()}-dark-desktop.png`, animations: "disabled" });
        if (tabName === "Scheduled") {
          await visibleHost.locator(".config-sidebar-header").getByRole("button", { name: "Create", exact: true }).click();
          const taskName = visibleHost.getByPlaceholder("Task name");
          await taskName.fill("Draft task");
          const saveBar = visibleHost.locator(".config-save-bar");
          assert.equal(await saveBar.getByRole("button", { name: "Save", exact: true }).isVisible(), true);
          await saveBar.getByRole("button", { name: "Cancel", exact: true }).click();
          await saveBar.waitFor({ state: "hidden" });
          assert.equal(await taskName.count(), 0);
        }
      }
    }

    // Escape closes Settings dialog cleanly.
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(pageErrors, [], `${viewport.name}: unexpected page errors`);
    await context.close();
  }
  console.log("settings-ui e2e passed!");
} finally {
  await browser.close();
}
