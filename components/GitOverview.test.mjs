import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("../hooks/useI18n.tsx");
const { GitOverview } = await jiti.import("./GitOverview.tsx");

const props = {
  branches: ["my-pi", "ui/toolbar-skills-settings"],
  currentBranch: "ui/toolbar-skills-settings",
  currentWorktreePath: "/repo",
  worktrees: [{ path: "/repo", branch: "ui/toolbar-skills-settings", isMain: true }],
};
const render = (overrides = {}) => renderToStaticMarkup(
  React.createElement(I18nProvider, null, React.createElement(GitOverview, { ...props, ...overrides })),
);

test("separates local branches from worktrees, showing the current branch first", () => {
  const html = render();
  assert.match(html, /Local branches · 2/);
  assert.match(html, /Worktrees · 1/);
  assert.ok(html.indexOf('title="ui/toolbar-skills-settings"') < html.indexOf('title="my-pi"'));
  assert.match(html, /Main worktree/);
  assert.match(html, /title="\/repo"/);
  assert.equal((html.match(/>Current</g) ?? []).length, 1);
  assert.equal((html.match(/>ui\/toolbar-skills-settings</g) ?? []).length, 1);
  assert.doesNotMatch(html, />\/repo</);
  assert.equal((html.match(/<ul\b/g) ?? []).length, 1, "one checkout needs only a compact footer");
  assert.doesNotMatch(html, /<button|<input|<a\s|Switch|Create|Remove/);
});

test("labels detached HEAD and linked checkouts without marking another branch current", () => {
  const html = render({
    currentBranch: null,
    currentWorktreePath: "/linked",
    worktrees: [...props.worktrees, { path: "/linked", branch: null, isMain: false }],
  });
  assert.match(html, /Detached HEAD/);
  assert.match(html, />linked</);
  assert.match(html, /title="\/linked"/);
  assert.doesNotMatch(html, />\/linked</);
  assert.match(html, /Worktrees · 2/);
  assert.equal((html.match(/>Current</g) ?? []).length, 1);
});

test("an empty branch list remains a read-only overview", () => {
  const html = render({ branches: [], currentBranch: null });
  assert.match(html, /Local branches · 0/);
  assert.doesNotMatch(html, /<button|<input/);
});

test("multiple worktrees show their names and branch mapping, with paths only in tooltips", () => {
  const html = render({
    branches: [...props.branches, "fix/login"],
    worktrees: [...props.worktrees, { path: "/repo-worktrees/login", branch: "fix/login", isMain: false }],
  });
  assert.match(html, /Worktrees · 2/);
  assert.match(html, />login</);
  assert.match(html, /title="\/repo-worktrees\/login"/);
  assert.doesNotMatch(html, />\/repo-worktrees\/login</);
  assert.equal((html.match(/>fix\/login</g) ?? []).length, 2, "branch mapping is useful for multiple checkouts");
  assert.equal((html.match(/>Current</g) ?? []).length, 2);
});

test("a single linked worktree is compact too, including Windows paths", () => {
  const html = render({ worktrees: [{ path: "C:\\worktrees\\login", branch: "fix/login", isMain: false }] });
  assert.match(html, />login</);
  assert.match(html, /title="C:\\worktrees\\login"/);
  assert.doesNotMatch(html, />fix\/login</);
  assert.equal((html.match(/<ul\b/g) ?? []).length, 1);
});

test("no worktrees renders a zero count without a placeholder checkout", () => {
  const html = render({ worktrees: [] });
  assert.match(html, /Worktrees · 0/);
  assert.doesNotMatch(html, /Main worktree/);
});

test("shortens generated worktree labels while keeping the original path available", () => {
  const hash = "a".repeat(64);
  const path = `/repo-worktrees/automated-task-${hash}`;
  const html = render({
    worktrees: [...props.worktrees, { path, branch: "feat/automated-task", isMain: false }],
  });
  assert.match(html, />automated-task</);
  assert.ok(html.includes(`title="${path}"`));
  assert.equal(html.includes(`>automated-task-${hash}<`), false);
});
