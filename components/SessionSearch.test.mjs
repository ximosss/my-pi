import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const searchSource = await readFile(new URL("./SessionSearch.tsx", import.meta.url), "utf8");
const wordmarkSource = await readFile(new URL("./AppWordmark.tsx", import.meta.url), "utf8");
const sidebarSource = await readFile(new URL("./SessionSidebar.tsx", import.meta.url), "utf8");

test("SessionSearch keeps recents and chat search without actions or footer filters", () => {
  assert.match(searchSource, /projects\.recents/);
  assert.match(searchSource, /\/api\/sessions\/search\?/);
  assert.doesNotMatch(
    searchSource,
    /search\.actions|command-palette-footer|command-palette-filters/,
  );
  assert.doesNotMatch(searchSource, /onNewChat|onAddProject|onSettings/);
});

test("AppWordmark renders text only without decorative icon badge", () => {
  assert.match(wordmarkSource, /<span>\{APP_NAME\}<\/span>/);
  assert.doesNotMatch(wordmarkSource, /app-wordmark-symbol/);
});

test("Sidebar New button keeps only the plus icon with accessible label", () => {
  const newButton = sidebarSource.slice(
    sidebarSource.indexOf("onClick={handleNewSession}"),
    sidebarSource.indexOf("onClick={onOpenSearch}"),
  );
  assert.match(newButton, /aria-label=\{t\("sidebar\.new"\)\}/);
  assert.match(newButton, /<UiIcon name="plus" size=\{15\} \/>/);
  assert.doesNotMatch(newButton, /<UiIcon name="plus" size=\{15\} \/>\s*\{t\("sidebar\.new"\)\}/);
});

test("Sidebar header places wordmark on the left and New, Search, Settings in one aligned button group", () => {
  assert.match(
    sidebarSource,
    /className="sidebar-brand"[\s\S]*?<AppWordmark \/>[\s\S]*?<\/div>[\s\S]*?className="sidebar-header-actions"[\s\S]*?onClick=\{handleNewSession\}[\s\S]*?onClick=\{onOpenSearch\}[\s\S]*?\{headerAction\}/,
  );
});
