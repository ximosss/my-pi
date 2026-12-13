import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { interopDefault: true });
const {
  SIDE_BOUNDARY_PROMPT,
  SIDE_BOUNDARY_TYPE,
  SIDE_RELATION_TYPE,
  appendSideMetadata,
  readSideRelation,
} = await jiti.import("./session-side.ts");

const sideRouteSource = await readFile(
  new URL("../app/api/sessions/[id]/side/route.ts", import.meta.url),
  "utf8",
);
const rpcManagerSource = await readFile(new URL("./rpc-manager.ts", import.meta.url), "utf8");

test("side relation parsing accepts only valid side metadata", () => {
  const entries = [
    {
      type: "custom",
      customType: SIDE_RELATION_TYPE,
      data: { version: 1, role: "side", sourceSessionId: "main", createdAt: "2026-01-01" },
    },
    {
      type: "custom",
      customType: SIDE_RELATION_TYPE,
      data: { version: 2, role: "side", sourceSessionId: "invalid", createdAt: "2026-01-02" },
    },
  ];
  assert.equal(readSideRelation(entries)?.sourceSessionId, "main");
});

test("side metadata adds a model-visible boundary after the inherited fork", () => {
  const custom = [];
  const messages = [];
  appendSideMetadata(
    {
      appendCustomEntry: (...args) => custom.push(args),
      appendCustomMessageEntry: (...args) => messages.push(args),
    },
    "main",
    "2026-01-01",
  );

  assert.deepEqual(custom, [
    [
      SIDE_RELATION_TYPE,
      {
        version: 1,
        role: "side",
        sourceSessionId: "main",
        createdAt: "2026-01-01",
      },
    ],
  ]);
  assert.equal(messages[0][0], SIDE_BOUNDARY_TYPE);
  assert.equal(messages[0][1], SIDE_BOUNDARY_PROMPT);
  assert.equal(messages[0][2], true);
  assert.deepEqual(messages[0][3], { version: 1, sourceSessionId: "main" });
});

test("side route forks without replacing the main wrapper and removes subagent tools", async () => {
  const policySource = await readFile(
    new URL("./policy/effective-session-policy.ts", import.meta.url),
    "utf8",
  );
  assert.match(sideRouteSource, /createBranchedSession\(leafId\)/);
  assert.match(sideRouteSource, /appendSideMetadata\(side, id/);
  assert.match(
    policySource,
    /subagentResources \|\| sideRelation \? \[\.\.\.SUBAGENT_CONTROL_TOOL_NAMES\] : \[\]/,
  );
  assert.match(
    rpcManagerSource,
    /effectivePolicy\.excludedTools\.length > 0\s*\?\s*\{\s*excludeTools:\s*\[\.\.\.effectivePolicy\.excludedTools\],?\s*\}/,
  );
  assert.doesNotMatch(sideRouteSource, /shutdownAfterSessionReplacement/);
  assert.match(sideRouteSource, /rpc\.send\(\{ type: "abort" \}\)/);
  assert.match(sideRouteSource, /unlinkSync\(sidePath\)/);
});
