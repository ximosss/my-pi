import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("./AppShell.tsx", import.meta.url), "utf8");
const side = (id, parent) => ({
  id,
  modified: "2026-01-01",
  relation: { kind: "side", sourceSessionId: parent },
});
const tab = (id, parent) => ({ id: `side:${id}`, kind: "side", session: side(id, parent) });

function harness(parent, tabs = []) {
  const state = {
    selectedSession: { id: parent },
    sideTabs: tabs,
    sessionCatalog: [],
    dismissedSideSessionIdsRef: { current: new Set() },
    activeSessionIdRef: { current: parent },
    isMobile: false,
    translate: () => "Side",
    setSideTabs: (update) => {
      state.sideTabs = typeof update === "function" ? update(state.sideTabs) : update;
    },
    setActiveFileTabId: (id) => {
      state.activeTab = id;
    },
    setRightPanelOpen: () => {},
    setRefreshKey: () => {},
    useEffect: (callback) => callback(),
    useCallback: (callback) => callback,
    fetch: async (url, options) => {
      state.requests.push({ url, options });
      return {
        ok: true,
        json: async () =>
          options?.method === "POST" ? { newSessionId: "new" } : { info: side("new", parent) },
      };
    },
    requests: [],
  };
  const context = vm.createContext(state);
  const run = (code) =>
    vm.runInContext(
      ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
      context,
    );
  return {
    state,
    restore: () => {
      const start = source.search(
        /  useEffect\(\(\) => \{\s+if \(\s*!selectedSession \|\|\s*sideTabs/,
      );
      return run(source.slice(start, source.indexOf("  const visibleSideTabs")));
    },
    create: () =>
      run(
        source.slice(
          source.indexOf("  const handleSideConversationRequested ="),
          source.indexOf("  const handleAskInNewChat ="),
        ) + '\nhandleSideConversationRequested("question", null);',
      ),
  };
}

test("restoring B preserves A's side and does not restore B twice", () => {
  const h = harness("b", [tab("a-side", "a")]);
  h.state.sessionCatalog = [side("b-side", "b")];
  h.restore();
  assert.deepEqual(
    Array.from(h.state.sideTabs, (tab) => tab.id),
    ["side:a-side", "side:b-side"],
  );
  h.restore();
  assert.equal(h.state.sideTabs.length, 2);
  assert.equal(h.state.activeTab, "side:b-side");
});

test("B can create a side while A already has one", async () => {
  const h = harness("b", [tab("a-side", "a")]);
  await h.create();
  assert.deepEqual(
    Array.from(h.state.sideTabs, (tab) => tab.id),
    ["side:a-side", "side:new"],
  );
  assert.equal(h.state.requests[0].url, "/api/sessions/b/side");
  assert.equal(h.state.activeTab, "side:new");
});

test("a second side for the same main session focuses the existing side without a POST", async () => {
  const h = harness("a", [tab("a-side", "a"), tab("b-side", "b")]);
  await assert.rejects(h.create(), /already open/);
  assert.equal(h.state.activeTab, "side:a-side");
  assert.equal(h.state.requests.length, 0);
});

test("a delayed creation does not steal focus after switching main sessions", async () => {
  const h = harness("a");
  h.state.activeSessionIdRef.current = "b";
  await h.create();
  assert.equal(h.state.sideTabs.length, 1);
  assert.equal(h.state.activeTab, undefined);
});

test("switching filters by source and closing removes only the selected side", () => {
  assert.match(
    source,
    /const visibleSideTabs = useMemo\([\s\S]*?sourceSessionId === selectedSession\?\.id/,
  );
  assert.match(
    source,
    /const matchingSide = sideTabs\.find\([\s\S]*?sourceSessionId === sourceSessionId/,
  );
  assert.match(source, /setSideTabs\(\(tabs\) => tabs\.filter\(\(tab\) => tab\.id !== tabId\)\)/);
});

test("hides the outer right-panel toggle button while the right panel is open", () => {
  assert.match(
    source,
    /const renderMainFileToggle = \(mobile: boolean\) => \{\s*if \(rightPanelOpen\) return null;/,
  );
});
