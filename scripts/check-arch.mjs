#!/usr/bin/env node
/**
 * Axiomatic Design Architecture Fitness Check (`npm run arch:check`)
 *
 * Enforces the lower-triangular layering invariants established in ADR-0010:
 *  1. Zero file-level circular dependencies across app/ and lib/.
 *  2. Strict Layer-0 purity (lib/kernel/* has zero internal dependencies).
 *  3. Strict Layer-1 isolation (lib/policy/* never imports runtime/IO/routes).
 *  4. Decoupled route boundaries (migrated routes use KernelEventBus / ports).
 *  5. globalThis.__* singleton ratchet (no new process singletons outside kernel).
 *  6. Bidirectional subsystem cycle ratchet (resolved cycles can never regress).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Legacy globalThis singletons scheduled for consolidation in Phase 3.
// Ratchet rule: this list may only shrink, never grow.
const LEGACY_GLOBAL_SINGLETONS = new Map([
  ["__myPiKernel", new Set(["lib/kernel/runtime.ts"])],
  ["__myPiSshConnections", new Set(["lib/connection-manager.ts"])],
  ["__piAdditionalAllowedRoots", new Set(["lib/allowed-roots.ts"])],
  ["__piAllowedRootsCache", new Set(["lib/allowed-roots.ts", "lib/file-access.ts"])],
  ["__piContextWindowCache", new Set(["lib/session-context-usage.ts"])],
  ["__piFileIndexCache", new Set(["lib/file-index-cache.ts"])],
  ["__piLoginCallbacks", new Set(["app/api/auth/login/[provider]/route.ts"])],
  ["__piModelsCacheState", new Set(["lib/models-cache.ts"])],
  ["__piModelsDevCatalogCache", new Set(["app/api/models-config/catalog/route.ts"])],
  ["__piPathToSessionIdCache", new Set(["lib/session-reader.ts"])],
  ["__piProjectCache", new Set(["lib/worktree.ts"])],
  ["__piSchedulerService", new Set(["lib/scheduler/service.ts"])],
  ["__piSessionListCache", new Set(["lib/session-reader.ts"])],
  ["__piSessionListGeneration", new Set(["lib/session-reader.ts"])],
  ["__piSessionListPromise", new Set(["lib/session-reader.ts"])],
  ["__piSessionListPromiseGeneration", new Set(["lib/session-reader.ts"])],
  ["__piSessionPathCache", new Set(["lib/session-reader.ts"])],
  ["__piSessions", new Set(["lib/rpc-manager.ts"])],
  ["__piStartLocks", new Set(["lib/rpc-manager.ts"])],
  ["__piStartingSessionCwds", new Set(["lib/rpc-manager.ts"])],
  ["__piSubagentActiveStatuses", new Set(["lib/subagents.ts"])],
  ["__piSubagentQueue", new Set(["lib/subagent-runtime.ts"])],
  ["__piSubagentRuns", new Set(["lib/subagent-runtime.ts"])],
  ["__piWebAppUpdateCache", new Set(["app/api/app-update/route.ts"])],
  ["__piWebLoginRateLimit", new Set(["lib/login-rate-limit.ts"])],
  ["__piWebPushNotifier", new Set(["lib/web-push.ts"])],
  ["__piWebScanIndex", new Set(["lib/session-list-scanner.ts"])],
  ["__piWebScanIndexLoaded", new Set(["lib/session-list-scanner.ts"])],
  ["__piWebScanIndexSaveQueued", new Set(["lib/session-list-scanner.ts"])],
  ["__piWebTerminals", new Set(["lib/terminal-manager.ts"])],
]);

// Remaining legacy bidirectional subsystem pairs (ADR-0010 Phase 3–4 backlog).
// Resolved in Phase 1–2 (permanently forbidden):
//   DP1<->DP3, DP3<->DP7, DP3<->DP4, DP1<->DP5.
const ALLOWED_LEGACY_SUBSYSTEM_CYCLES = new Set([
  "DP1<->DP2",
  "DP1<->DP6",
  "DP2<->DP3",
  "DP2<->DP5",
  "DP2<->DP6",
  "DP3<->DP6",
  "DP4<->DP5",
]);

function walkProdFiles(dir, out = []) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) return out;
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next" || entry.name === "__tests__") {
      continue;
    }
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkProdFiles(rel, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

function classifySubsystem(file) {
  if (file.startsWith("lib/kernel/")) return "DP0";
  if (file.startsWith("lib/policy/")) return "DP_POLICY";
  if (
    file === "lib/rpc-manager.ts" ||
    file.startsWith("lib/runtime/") ||
    [
      "lib/agent-event-stream.ts",
      "lib/agent-event-wire.ts",
      "lib/custom-ui-terminal.ts",
      "lib/session-liveness.ts",
      "lib/web-push.ts",
    ].includes(file) ||
    file.startsWith("app/api/agent/")
  ) {
    return "DP1";
  }
  if (
    [
      "lib/session-reader.ts",
      "lib/session-list-scanner.ts",
      "lib/session-path.ts",
      "lib/session-stats.ts",
      "lib/session-timing.ts",
      "lib/session-context-usage.ts",
      "lib/session-search.ts",
      "lib/session-title.ts",
      "lib/session-tree.ts",
      "lib/session-family.ts",
      "lib/project-tree.ts",
      "lib/normalize.ts",
    ].includes(file) ||
    file.startsWith("app/api/sessions/")
  ) {
    return "DP2";
  }
  if (
    file.startsWith("lib/sandbox/") ||
    [
      "lib/session-sandbox.ts",
      "lib/approval-guard.ts",
      "lib/approval-explanation.ts",
      "lib/session-approval.ts",
      "lib/project-trust.ts",
      "lib/project-command-env.ts",
      "lib/file-access.ts",
      "lib/allowed-roots.ts",
      "lib/path-security.ts",
      "lib/codex-documents.ts",
    ].includes(file) ||
    file.startsWith("app/api/project-trust")
  ) {
    return "DP3";
  }
  if (
    [
      "lib/tool-policy.ts",
      "lib/tool-types.ts",
      "lib/tool-names.ts",
      "lib/tool-control-extension.ts",
      "lib/tools-service.ts",
      "lib/session-tool-selection.ts",
      "lib/skill-policy.ts",
      "lib/skills-service.ts",
      "lib/skill-frontmatter.ts",
      "lib/skill-lock.ts",
      "lib/skill-updates.ts",
      "lib/plugin-updates.ts",
      "lib/powershell-settings.ts",
      "lib/codex-web-search-extension.ts",
      "lib/codex-image-generation-extension.ts",
      "lib/codex-responses-client.ts",
    ].includes(file) ||
    file.startsWith("app/api/tools") ||
    file.startsWith("app/api/skills") ||
    file.startsWith("app/api/plugins")
  ) {
    return "DP4";
  }
  if (
    file.startsWith("lib/subagent") ||
    file.startsWith("lib/workflows/") ||
    file.startsWith("app/api/subagents") ||
    [
      "lib/session-side.ts",
      "lib/session-goal.ts",
      "lib/session-handoff.ts",
      "lib/session-fork.ts",
    ].includes(file)
  ) {
    return "DP5";
  }
  if (
    [
      "lib/projects.ts",
      "lib/project-identity.ts",
      "lib/project-groups.ts",
      "lib/session-project.ts",
      "lib/worktree.ts",
      "lib/git-changes.ts",
      "lib/git-status.ts",
      "lib/git-types.ts",
      "lib/chat-workspace.ts",
      "lib/terminal-manager.ts",
      "lib/file-index-cache.ts",
      "lib/directory-browser.ts",
    ].includes(file) ||
    file.startsWith("app/api/projects") ||
    file.startsWith("app/api/worktrees") ||
    file.startsWith("app/api/files") ||
    file.startsWith("app/api/file-index") ||
    file.startsWith("app/api/git") ||
    file.startsWith("app/api/terminal") ||
    file.startsWith("app/api/cwd")
  ) {
    return "DP6";
  }
  if (
    [
      "lib/model-scope.ts",
      "lib/models-cache.ts",
      "lib/models-config-store.ts",
      "lib/model-catalog.ts",
      "lib/model-discovery.ts",
      "lib/model-discovery-auth.ts",
      "lib/provider-credential-store.ts",
      "lib/provider-listing.ts",
      "lib/provider-listing-runtime.ts",
      "lib/provider-usage.ts",
      "lib/provider-usage-cache.ts",
      "lib/startup-preferences.ts",
    ].includes(file) ||
    file.startsWith("app/api/models") ||
    file.startsWith("app/api/auth")
  ) {
    return "DP7";
  }
  if (
    [
      "lib/connection-manager.ts",
      "lib/connections.ts",
      "lib/remote-projects.ts",
      "lib/remote-resource.ts",
      "lib/ssh-config-hosts.ts",
    ].includes(file) ||
    file.startsWith("app/api/connections")
  ) {
    return "DP8";
  }
  if (file.startsWith("lib/scheduler/") || file.startsWith("app/api/schedules")) {
    return "DP9";
  }
  return null;
}

const files = [...walkProdFiles("app"), ...walkProdFiles("lib")];
const modToFile = new Map();
for (const file of files) {
  const base = file.replace(/\.(ts|tsx)$/, "");
  modToFile.set(`@/${base}`, file);
  if (base.endsWith("/index")) {
    modToFile.set(`@/${base.slice(0, -6)}`, file);
  }
}

const adj = new Map();
const violations = [];

for (const file of files) {
  const txt = fs.readFileSync(path.join(ROOT, file), "utf8");
  const targets = new Set();

  const aliasMatches = txt.matchAll(/(?:from|import\s*\(?)\s*['"](@\/[^'"]+)['"]/g);
  for (const m of aliasMatches) {
    const resolved = modToFile.get(m[1]);
    if (resolved) targets.add(resolved);
  }
  const relMatches = txt.matchAll(/(?:from|import\s*\(?)\s*['"](\.\.?\/[^'"]+)['"]/g);
  for (const m of relMatches) {
    const norm = `@/${path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1]))}`;
    const resolved = modToFile.get(norm);
    if (resolved) targets.add(resolved);
  }
  adj.set(file, targets);

  // Rule 2: Layer-0 purity (lib/kernel/* may only import sibling files inside lib/kernel/*)
  if (file.startsWith("lib/kernel/")) {
    for (const target of targets) {
      if (!target.startsWith("lib/kernel/")) {
        violations.push(`[Layer-0 Purity] ${file} must not import ${target}`);
      }
    }
  }

  // Rule 3: Layer-1 policy isolation (lib/policy/* must never import runtime/IO/routes)
  if (file.startsWith("lib/policy/")) {
    const forbidden = [
      "lib/rpc-manager.ts",
      "lib/terminal-manager.ts",
      "lib/subagent-runtime.ts",
      "lib/connection-manager.ts",
    ];
    for (const target of targets) {
      if (
        forbidden.includes(target) ||
        target.startsWith("lib/scheduler/") ||
        target.startsWith("app/")
      ) {
        violations.push(`[Layer-1 Policy Isolation] ${file} must not import ${target}`);
      }
    }
  }

  // Rule 4: Decoupled route & runtime boundaries (Phase 1–2 guarantees)
  const forbiddenBySource = {
    "lib/sandbox/request-policy.ts": ["lib/rpc-manager.ts"],
    "app/api/project-trust/route.ts": ["lib/rpc-manager.ts", "lib/models-cache.ts"],
    "app/api/projects/[id]/route.ts": [
      "lib/rpc-manager.ts",
      "lib/terminal-manager.ts",
      "lib/file-index-cache.ts",
      "lib/allowed-roots.ts",
    ],
    "app/api/projects/route.ts": ["lib/allowed-roots.ts"],
    "app/api/agent/[id]/route.ts": ["lib/terminal-manager.ts", "lib/file-index-cache.ts"],
    "app/api/subagents/route.ts": ["lib/rpc-manager.ts"],
    "app/api/subagents/[id]/route.ts": ["lib/rpc-manager.ts"],
  };
  if (file === "lib/rpc-manager.ts" || file.startsWith("lib/runtime/")) {
    for (const target of targets) {
      if (
        target.startsWith("lib/workflows/") ||
        target.startsWith("lib/subagent") ||
        target === "lib/session-goal.ts" ||
        target === "lib/session-handoff.ts" ||
        target === "lib/session-side.ts"
      ) {
        violations.push(
          `[Layer-2 Runtime Isolation] ${file} must not import Layer-3 workflow ${target}`,
        );
      }
    }
  }
  if (forbiddenBySource[file]) {
    for (const bad of forbiddenBySource[file]) {
      if (targets.has(bad)) {
        violations.push(
          `[Decoupled Boundary] ${file} must not import ${bad} (use KernelEventBus / Layer-0 port)`,
        );
      }
    }
  }

  // Rule 5: globalThis.__* singleton ratchet
  const globalMatches = new Set([
    ...[...txt.matchAll(/globalThis\.(__[A-Za-z0-9_]+)/g)].map((m) => m[1]),
    ...[...txt.matchAll(/var\s+(__[A-Za-z0-9_]+)\s*:/g)].map((m) => m[1]),
  ]);
  for (const name of globalMatches) {
    const allowedFiles = LEGACY_GLOBAL_SINGLETONS.get(name);
    if (!allowedFiles || !allowedFiles.has(file)) {
      violations.push(
        `[Singleton Ratchet] Unauthorized globalThis.${name} in ${file} (register state in MyPiKernel instead)`,
      );
    }
  }
}

// Rule 1: File-level circular dependency check (Tarjan SCC)
let index = 0;
const indices = new Map();
const lowlink = new Map();
const stack = [];
const onStack = new Set();

function strongConnect(v) {
  indices.set(v, index);
  lowlink.set(v, index);
  index += 1;
  stack.push(v);
  onStack.add(v);

  for (const w of adj.get(v) ?? []) {
    if (!indices.has(w)) {
      strongConnect(w);
      lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
    } else if (onStack.has(w)) {
      lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
    }
  }

  if (lowlink.get(v) === indices.get(v)) {
    const scc = [];
    while (true) {
      const w = stack.pop();
      onStack.delete(w);
      scc.push(w);
      if (w === v) break;
    }
    if (scc.length > 1) {
      violations.push(`[File Cycle] Circular dependency detected: ${scc.sort().join(" -> ")}`);
    }
  }
}

for (const file of files) {
  if (!indices.has(file)) strongConnect(file);
}

// Rule 6: Bidirectional subsystem cycle ratchet
const dpEdges = new Map();
for (const [srcFile, targets] of adj) {
  const srcDp = classifySubsystem(srcFile);
  if (!srcDp) continue;
  for (const dstFile of targets) {
    const dstDp = classifySubsystem(dstFile);
    if (!dstDp || dstDp === srcDp) continue;
    const key = `${srcDp}->${dstDp}`;
    dpEdges.set(key, (dpEdges.get(key) ?? 0) + 1);
  }
}

const dps = ["DP0", "DP_POLICY", "DP1", "DP2", "DP3", "DP4", "DP5", "DP6", "DP7", "DP8", "DP9"];
const activeCycles = [];
for (let i = 0; i < dps.length; i += 1) {
  for (let j = i + 1; j < dps.length; j += 1) {
    const a = dps[i];
    const b = dps[j];
    const ab = dpEdges.get(`${a}->${b}`) ?? 0;
    const ba = dpEdges.get(`${b}->${a}`) ?? 0;
    if (ab > 0 && ba > 0) {
      const pair = `${a}<->${b}`;
      activeCycles.push(`${pair} (${ab}<->${ba})`);
      if (!ALLOWED_LEGACY_SUBSYSTEM_CYCLES.has(pair)) {
        violations.push(
          `[Subsystem Cycle Regression] New or re-introduced bidirectional coupling ${pair} (${ab} <-> ${ba})`,
        );
      }
    }
  }
}

if (violations.length > 0) {
  console.error(
    `[arch:check] FAILED (${violations.length} violation${violations.length === 1 ? "" : "s"}):`,
  );
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `[arch:check] OK (${files.length} files, 0 file cycles, ${activeCycles.length} remaining legacy subsystem cycles: ${activeCycles.join(", ")})`,
);
