import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const panel = await readFile(new URL("./AgentSessionPanel.tsx", import.meta.url), "utf8");
const dialog = await readFile(new URL("./SubagentActionDialog.tsx", import.meta.url), "utf8");
const bar = await readFile(new URL("./SubagentSessionBar.tsx", import.meta.url), "utf8");
const app = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/subagents/[id]/route.ts", import.meta.url), "utf8");

test("Agents control center exposes the status-specific action matrix", () => {
  assert.match(panel, /status === "running".*SubagentPanelAction/s);
  assert.match(panel, /canStop/);
  assert.match(panel, /canResume/);
  assert.match(panel, /relation\?\.hasResult/);
  assert.match(bar, /relation\.hasResult/);
  for (const action of ["open", "steer", "abort", "resume", "copy"]) {
    assert.match(panel, new RegExp(`runAction\\("${action}"\\)`));
  }
});

test("subagent controls use modal steer and resume instead of browser prompts", () => {
  assert.match(dialog, /action === "steer"/);
  assert.match(dialog, /action: "resume"/);
  assert.match(dialog, /runInBackground/);
  assert.doesNotMatch(dialog, /window\.prompt|window\.confirm/);
  assert.match(route, /resumeUserSubagent/);
});

test("full subagent sessions expose breadcrumbs and lifecycle controls", () => {
  assert.match(bar, /Back to main/);
  assert.match(bar, /Steer/);
  assert.match(bar, /Abort/);
  assert.match(bar, /Resume/);
  assert.match(bar, /Copy result/);
  assert.match(app, /<SubagentSessionBar/);
  assert.match(app, /onSubagentAction=\{handleSubagentActionById\}/);
});
