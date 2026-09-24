import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { OpenAICodexUsageBadge, formatResetTime } = await jiti.import("./OpenAICodexUsageBadge.tsx");

test("uses one Usage remaining control instead of inline weekly percentages", () => {
  const html = renderToStaticMarkup(
    React.createElement(I18nProvider, null, React.createElement(OpenAICodexUsageBadge)),
  );

  assert.match(html, />Usage remaining</);
  assert.doesNotMatch(html, /Week:|5h:/);
});

test("refreshes on open and keeps reset behind an explicit confirmation dialog", () => {
  const source = readFileSync(new URL("./OpenAICodexUsageBadge.tsx", import.meta.url), "utf8");
  assert.match(source, /if \(opening\) void query\(\)/);
  assert.match(source, /role="alertdialog"/);
  assert.match(source, /setConfirmingReset\(true\)/);
  assert.match(source, /onClick=\{\(\) => void consumeReset\(\)\}/);
  assert.doesNotMatch(source, /<ToolbarTextButton[\s\S]*?providerUsage\.resetCount/);
});

test("formats provider reset timestamps and preserves missing values", () => {
  assert.equal(formatResetTime(undefined), "—");
  assert.notEqual(formatResetTime(1_700_000_000), "—");
});
