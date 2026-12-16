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

// Single kernel container rule: ONLY `__myPiKernel` in `lib/kernel/runtime.ts`
// is allowed as a process-wide globalThis singleton. Zero legacy singletons remain.
const LEGACY_GLOBAL_SINGLETONS = new Map([["__myPiKernel", new Set(["lib/kernel/runtime.ts"])]]);

// Strictly lower-triangular subsystem ordering (Axiomatic Design Independence Axiom).
// Every subsystem may ONLY depend on subsystems with a strictly lower rank.
// Zero bidirectional or multi-hop cycles are permitted.
const LOWER_TRIANGULAR_ORDER = [
  "DP0",
  "DP8",
  "DP3",
  "DP7",
  "DP6",
  "DP4",
  "DP_POLICY",
  "DP1",
  "DP5",
  "DP2",
  "DP9",
];
const DP_RANK = new Map(LOWER_TRIANGULAR_ORDER.map((dp, idx) => [dp, idx]));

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
  if (file.startsWith("lib/storage/")) return "DP0";
  if (file.startsWith("lib/pi-sdk/")) return "DP0";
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
      "lib/session-file-references.ts",
      "lib/session-file-references-core.ts",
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
    file.startsWith("lib/federation/") ||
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
const valueAdj = new Map();
const violations = [];

for (const file of files) {
  const txt = fs.readFileSync(path.join(ROOT, file), "utf8");
  const targets = new Set();
  const valueTargets = new Set();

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
  // Collect runtime (non-type-only) imports for transitive upward-edge detection.
  for (const line of txt.split("\n")) {
    if (/^\s*(?:import|export)\s+type\b/.test(line)) continue;
    for (const m of line.matchAll(/(?:from|import\s*\(?)\s*['"](@\/[^'"]+|\.\.?\/[^'"]+)['"]/g)) {
      const spec = m[1].startsWith("@/")
        ? m[1]
        : `@/${path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1]))}`;
      const resolved = modToFile.get(spec);
      if (resolved) valueTargets.add(resolved);
    }
  }
  adj.set(file, targets);
  valueAdj.set(file, valueTargets);

  // Rule 2: Layer-0 purity (lib/kernel/* may only import sibling files inside lib/kernel/*)
  if (file.startsWith("lib/kernel/")) {
    for (const target of targets) {
      if (!target.startsWith("lib/kernel/")) {
        violations.push(`[Layer-0 Purity] ${file} must not import ${target}`);
      }
    }
  }

  // Rule 2b: Pi SDK ACL purity (lib/pi-sdk/* may only import sibling lib/pi-sdk/* internally)
  if (file.startsWith("lib/pi-sdk/")) {
    for (const target of targets) {
      if (!target.startsWith("lib/pi-sdk/")) {
        violations.push(`[Pi SDK ACL Purity] ${file} must not import internal module ${target}`);
      }
    }
  }

  // Rule 2c: Pi SDK encapsulation (only lib/pi-sdk/* may import @earendil-works/*)
  if (!file.startsWith("lib/pi-sdk/")) {
    const sdkImport = txt.match(
      /(?:from|import\s*\(|require\s*\()\s*["'](@earendil-works\/[^"']+)["']/,
    );
    if (sdkImport) {
      violations.push(
        `[Pi SDK Boundary] ${file} must not import ${sdkImport[1]} directly (import from lib/pi-sdk/* instead)`,
      );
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

  // Rule 3b: Frontend client-core isolation (lib/client/* must never import components/ or app/)
  if (file.startsWith("lib/client/")) {
    for (const target of targets) {
      if (
        target.startsWith("components/") ||
        target.startsWith("app/") ||
        target.startsWith("hooks/")
      ) {
        violations.push(`[Client-Core Isolation] ${file} must not import ${target}`);
      }
    }
  }

  // Rule 4: Decoupled route & runtime boundaries (Phase 1–5 guarantees)
  const forbiddenBySource = {
    "lib/sandbox/request-policy.ts": ["lib/rpc-manager.ts"],
    "app/api/project-trust/route.ts": ["lib/rpc-manager.ts", "lib/models-cache.ts"],
    "app/api/projects/[id]/route.ts": [
      "lib/rpc-manager.ts",
      "lib/terminal-manager.ts",
      "lib/file-index-cache.ts",
      "lib/allowed-roots.ts",
      "lib/remote-projects.ts",
    ],
    "app/api/projects/route.ts": [
      "lib/allowed-roots.ts",
      "lib/connection-manager.ts",
      "lib/remote-projects.ts",
    ],
    "app/api/agent/[id]/route.ts": ["lib/terminal-manager.ts", "lib/file-index-cache.ts"],
    "app/api/agent/new/route.ts": [
      "lib/connection-manager.ts",
      "lib/remote-resource.ts",
      "lib/remote-projects.ts",
    ],
    "app/api/agent/running/route.ts": [
      "lib/connection-manager.ts",
      "lib/remote-resource.ts",
      "lib/remote-projects.ts",
    ],
    "app/api/sessions/route.ts": [
      "lib/connection-manager.ts",
      "lib/remote-resource.ts",
      "lib/remote-projects.ts",
    ],
    "app/api/models/route.ts": ["lib/connection-manager.ts", "lib/remote-projects.ts"],
    "app/api/subagents/route.ts": ["lib/rpc-manager.ts"],
    "app/api/subagents/[id]/route.ts": ["lib/rpc-manager.ts"],
    "app/api/terminal/route.ts": ["lib/rpc-manager.ts"],
    "app/api/projects/[id]/adopt-sessions/route.ts": ["lib/rpc-manager.ts"],
    "app/api/connections/[id]/projects/route.ts": ["lib/connection-manager.ts"],
    "app/api/connections/[id]/proxy/[...path]/route.ts": ["lib/connection-manager.ts"],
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

  // Rule 5: globalThis.__* singleton ratchet (including aliased globalThis type augmentations)
  const globalMatches = new Set([
    ...[...txt.matchAll(/globalThis\.(__[A-Za-z0-9_]+)/g)].map((m) => m[1]),
    ...[...txt.matchAll(/var\s+(__[A-Za-z0-9_]+)\s*:/g)].map((m) => m[1]),
    ...[...txt.matchAll(/typeof\s+globalThis\s*&\s*\{[\s\S]*?(__[A-Za-z0-9_]+)\s*\??\s*:/g)].map(
      (m) => m[1],
    ),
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

// Rule 2c (frontend): components/ and hooks/ must also never import @earendil-works/* directly
for (const uiFile of [...walkProdFiles("components"), ...walkProdFiles("hooks")]) {
  const txt = fs.readFileSync(path.join(ROOT, uiFile), "utf8");
  const sdkImport = txt.match(
    /(?:from|import\s*\(|require\s*\()\s*["'](@earendil-works\/[^"']+)["']/,
  );
  if (sdkImport) {
    violations.push(
      `[Pi SDK Boundary] ${uiFile} must not import ${sdkImport[1]} directly (import types from @/lib/pi-sdk/types instead)`,
    );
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

// Rule 6: Strict lower-triangular subsystem dependency enforcement (zero cycles of any length)
const dpEdges = new Map();
const dpEdgeSamples = new Map();
for (const [srcFile, targets] of adj) {
  const srcDp = classifySubsystem(srcFile);
  if (!srcDp) continue;
  for (const dstFile of targets) {
    const dstDp = classifySubsystem(dstFile);
    if (!dstDp || dstDp === srcDp) continue;
    const key = `${srcDp}->${dstDp}`;
    dpEdges.set(key, (dpEdges.get(key) ?? 0) + 1);
    if (!dpEdgeSamples.has(key)) dpEdgeSamples.set(key, `${srcFile} -> ${dstFile}`);
  }
}

for (const [edgeKey, count] of dpEdges) {
  const [srcDp, dstDp] = edgeKey.split("->");
  const srcRank = DP_RANK.get(srcDp);
  const dstRank = DP_RANK.get(dstDp);
  if (srcRank !== undefined && dstRank !== undefined && dstRank >= srcRank) {
    violations.push(
      `[Lower-Triangular Violation] Upward subsystem dependency ${srcDp}(rank ${srcRank}) -> ${dstDp}(rank ${dstRank}) (${count} edge${count === 1 ? "" : "s"}, e.g. ${dpEdgeSamples.get(edgeKey)})`,
    );
  }
}

// Rule 6b: Transitive runtime upward-edge check through unclassified helper modules.
// Prevents a helper module omitted from classifySubsystem() from smuggling an
// upward runtime dependency between classified subsystems.
const COMPOSITION_ROOTS = new Set(["lib/bootstrap.ts"]);
for (const srcFile of files) {
  const srcDp = classifySubsystem(srcFile);
  if (!srcDp) continue;
  const srcRank = DP_RANK.get(srcDp);
  const visited = new Set([srcFile]);
  const queue = [[srcFile, [srcFile]]];
  while (queue.length > 0) {
    const [cur, chain] = queue.shift();
    for (const next of valueAdj.get(cur) ?? []) {
      if (visited.has(next) || COMPOSITION_ROOTS.has(next)) continue;
      visited.add(next);
      const nextDp = classifySubsystem(next);
      if (nextDp) {
        const dstRank = DP_RANK.get(nextDp);
        if (chain.length > 1 && dstRank > srcRank) {
          violations.push(
            `[Transitive Lower-Triangular Violation] ${srcDp}(rank ${srcRank}) -> ${nextDp}(rank ${dstRank}) via unclassified module: ${[...chain, next].join(" -> ")}`,
          );
        }
      } else {
        queue.push([next, [...chain, next]]);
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
  `[arch:check] OK (${files.length} files, 0 file cycles, 0 subsystem cycles, strictly lower-triangular across ${LOWER_TRIANGULAR_ORDER.length} subsystems)`,
);
