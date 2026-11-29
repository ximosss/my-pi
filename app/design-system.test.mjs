import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const globalsCss = await readFile(new URL("./globals.css", import.meta.url), "utf8");
const settingsCss = await readFile(new URL("./settings.css", import.meta.url), "utf8");
const designDoc = await readFile(new URL("../docs/design-system.md", import.meta.url), "utf8");
const tabBarSource = await readFile(new URL("../components/TabBar.tsx", import.meta.url), "utf8");

function relativeLuminance(hex) {
  const digits = hex.length === 4
    ? [...hex.slice(1)].map((digit) => digit + digit).join("")
    : hex.slice(1);
  const [r, g, b] = digits.match(/../g).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

function contrastRatio(hexA, hexB) {
  const [bright, dark] = [relativeLuminance(hexA), relativeLuminance(hexB)].sort((a, b) => b - a);
  return (bright + 0.05) / (dark + 0.05);
}

function extractThemeTokens(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `Missing theme block for ${selector}`);
  const tokens = {};
  for (const [, name, value] of match[1].matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    tokens[name] = value.trim();
  }
  return tokens;
}

test("defines the complete semantic design token scale in app/globals.css", () => {
  const rootTokens = extractThemeTokens(globalsCss, '[data-theme="light"]');
  const requiredTokens = [
    "border-subtle",
    "border-strong",
    "accent-subtle",
    "status-success",
    "status-warning",
    "status-danger",
    "status-info",
    "status-danger-bg",
    "status-danger-border",
    "status-warning-bg",
    "status-success-bg",
    "ui-radius-xs",
    "ui-radius-sm",
    "ui-radius-md",
    "ui-radius-lg",
    "ui-radius-xl",
    "ui-radius-pill",
    "ui-space-1",
    "ui-space-2",
    "ui-space-3",
    "ui-space-4",
    "ui-space-5",
    "ui-space-6",
    "control-height-sm",
    "control-height-md",
    "control-height-lg",
    "ui-text-2xs",
    "ui-text-xs",
    "ui-text-sm",
    "ui-text-base",
    "ui-text-lg",
    "ui-text-xl",
    "ui-shadow-sm",
    "ui-shadow-md",
    "ui-shadow-lg",
    "backdrop",
    "focus-ring",
    "transition-fast",
    "transition-base",
  ];
  for (const token of requiredTokens) {
    assert.ok(rootTokens[token], `Missing root design token --${token}`);
  }
});

test("meets WCAG AA contrast for semantic status tokens across all five themes", () => {
  const themes = [
    { name: "light", selector: '[data-theme="light"]' },
    { name: "dark", selector: '[data-theme="dark"]' },
    { name: "mist", selector: '[data-theme="mist"]' },
    { name: "rose", selector: '[data-theme="rose"]' },
    { name: "pine", selector: '[data-theme="pine"]' },
  ];
  for (const { name, selector } of themes) {
    const tokens = extractThemeTokens(globalsCss, selector);
    for (const fg of ["status-success", "status-warning", "status-danger", "status-info"]) {
      assert.match(tokens[fg] ?? "", /^#[0-9a-fA-F]{6}$/, `${name}: --${fg} must be a hex color`);
      for (const bg of ["bg", "bg-panel", "bg-hover", "bg-selected"]) {
        const ratio = contrastRatio(tokens[fg], tokens[bg]);
        assert.ok(
          ratio >= 4.5,
          `${name}: --${fg} (${tokens[fg]}) on --${bg} (${tokens[bg]}) contrast ${ratio.toFixed(2)} < 4.5`,
        );
      }
    }
  }
});

test("keeps app/settings.css free of hardcoded hex or rgb/rgba colors", () => {
  assert.doesNotMatch(settingsCss, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
});

test("documents the frontend design system specification", () => {
  for (const heading of [
    "## 1. Design Principles",
    "## 2. Design Tokens",
    "## 3. Settings UI Architecture & Grammar",
    "## 4. Verification Requirements",
  ]) {
    assert.ok(designDoc.includes(heading), `docs/design-system.md should include "${heading}"`);
  }
});

test("uses stylesheet-driven presentation for TabBar without JS hover handlers", () => {
  assert.match(tabBarSource, /className="tab-bar"/);
  assert.match(tabBarSource, /className="tab-bar-item"/);
  assert.match(tabBarSource, /className="tab-bar-close"/);
  assert.doesNotMatch(tabBarSource, /onMouseEnter|onMouseLeave|hoveredClose/);
  assert.match(globalsCss, /\.tab-bar-item\[aria-selected="true"\]::after/);
});
