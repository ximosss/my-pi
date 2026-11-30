#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cwd = process.cwd();

export function sanitizeBranchForDir(branch) {
  return branch.replace(/[/\\:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "");
}

export function getManagedWorktreePath(mainRepoRoot, branch) {
  const dirName = sanitizeBranchForDir(branch.trim());
  if (!dirName) throw new Error(`Invalid branch name: ${branch}`);
  return path.join(`${path.resolve(mainRepoRoot)}-worktrees`, dirName);
}

export function parseWorktreeListPorcelain(output) {
  const worktrees = [];
  let current = null;

  const flush = () => {
    if (current?.path) {
      worktrees.push({
        path: current.path,
        branch: current.branch ?? null,
        bare: Boolean(current.bare),
        prunable: Boolean(current.prunable),
        isMain: worktrees.length === 0,
      });
    }
    current = null;
  };

  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      flush();
      current = { path: line.slice("worktree ".length).trim() };
    } else if (line.startsWith("branch ") && current) {
      current.branch = line
        .slice("branch ".length)
        .trim()
        .replace(/^refs\/heads\//, "");
    } else if (line === "bare" && current) {
      current.bare = true;
    } else if (line.startsWith("prunable") && current) {
      current.prunable = true;
    } else if (line.trim() === "") {
      flush();
    }
  }
  flush();
  return worktrees;
}

function git(args, targetCwd = cwd) {
  return execFileSync("git", args, {
    cwd: targetCwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function gitInherit(args, targetCwd = cwd) {
  execFileSync("git", args, {
    cwd: targetCwd,
    stdio: "inherit",
  });
}

function getMainRepoRoot(targetCwd = cwd) {
  const commonDir = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], targetCwd);
  return path.dirname(commonDir);
}

function getDefaultBaseRef(targetCwd = cwd) {
  try {
    const originHead = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], targetCwd);
    if (originHead) return originHead;
  } catch {
    // Fall back to HEAD when origin/HEAD is unset.
  }
  return "HEAD";
}

function getPrimaryBranchName(targetCwd = cwd) {
  const baseRef = getDefaultBaseRef(targetCwd);
  if (baseRef.startsWith("origin/")) return baseRef.slice("origin/".length);
  return "main";
}

function listLocalBranches(targetCwd = cwd) {
  const out = git(
    ["for-each-ref", "--sort=refname", "--format=%(refname:strip=2)", "refs/heads/"],
    targetCwd,
  );
  return out ? out.split("\n").filter(Boolean) : [];
}

function isBranchExisting(branch, targetCwd = cwd) {
  try {
    git(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], targetCwd);
    return true;
  } catch {
    return false;
  }
}

function getDirtyCount(worktreePath) {
  if (!existsSync(worktreePath)) return null;
  try {
    const out = git(["status", "--porcelain=v1"], worktreePath);
    return out ? out.split("\n").filter(Boolean).length : 0;
  } catch {
    return null;
  }
}

function printUsage() {
  console.log(`Usage: npm run wt -- <command> [options]

Commands:
  list                                 List all worktrees and unassigned local branches
  new <branch> [base]                  Create a worktree at <repo>-worktrees/<sanitized-branch>
  rm <branch-or-path> [--force] [--delete-branch]
                                       Remove a linked worktree (and optionally delete branch)
  doctor                               Audit repository against the one-branch-per-worktree rule`);
}

function cmdList() {
  const mainRoot = getMainRepoRoot();
  const worktrees = parseWorktreeListPorcelain(git(["worktree", "list", "--porcelain"], mainRoot));
  const checkedOutBranches = new Set(worktrees.map((item) => item.branch).filter(Boolean));
  const localBranches = listLocalBranches(mainRoot);
  const unassigned = localBranches.filter((branch) => !checkedOutBranches.has(branch));

  console.log("Worktrees:");
  for (const item of worktrees) {
    const role = item.isMain ? "main" : "worktree";
    const branch = item.branch ?? "(detached)";
    const dirtyCount = getDirtyCount(item.path);
    const state = item.prunable
      ? "prunable"
      : dirtyCount === null
        ? "missing"
        : dirtyCount === 0
          ? "clean"
          : `${dirtyCount} dirty`;
    console.log(`  [${role}] ${branch.padEnd(36)} ${state.padEnd(10)} ${item.path}`);
  }

  if (unassigned.length > 0) {
    console.log("\nLocal branches without a dedicated worktree:");
    for (const branch of unassigned) {
      console.log(`  - ${branch}  (attach with: npm run wt:new -- ${branch})`);
    }
  }
}

function cmdNew(args) {
  const branch = args[0]?.trim();
  if (!branch) {
    console.error("[wt] Branch name is required.\nUsage: npm run wt:new -- <branch> [base]");
    process.exit(1);
  }

  const mainRoot = getMainRepoRoot();
  const worktrees = parseWorktreeListPorcelain(git(["worktree", "list", "--porcelain"], mainRoot));
  const existingWt = worktrees.find((item) => item.branch === branch && !item.prunable);
  if (existingWt) {
    console.error(`[wt] Branch "${branch}" already has a worktree at: ${existingWt.path}`);
    process.exit(1);
  }

  const targetPath = getManagedWorktreePath(mainRoot, branch);
  if (existsSync(targetPath)) {
    console.error(`[wt] Target directory already exists: ${targetPath}`);
    process.exit(1);
  }

  mkdirSync(path.dirname(targetPath), { recursive: true });
  const exists = isBranchExisting(branch, mainRoot);
  if (exists) {
    gitInherit(["worktree", "add", targetPath, branch], mainRoot);
  } else {
    const base = args[1]?.trim() || getDefaultBaseRef(mainRoot);
    gitInherit(["worktree", "add", "-b", branch, targetPath, base], mainRoot);
  }

  const suggestedPort = 30141 + worktrees.length;
  console.log(`\n[wt] Created worktree for "${branch}" at:\n  ${targetPath}`);
  console.log(
    `\nNext steps:\n  cd "${targetPath}"\n  npm run setup\n  PORT=${suggestedPort} npm run dev`,
  );
}

function cmdRm(args) {
  const flags = new Set(args.filter((arg) => arg.startsWith("--")));
  const target = args.find((arg) => !arg.startsWith("--"))?.trim();
  if (!target) {
    console.error(
      "[wt] Branch or path is required.\nUsage: npm run wt:rm -- <branch-or-path> [--force] [--delete-branch]",
    );
    process.exit(1);
  }

  const mainRoot = getMainRepoRoot();
  const worktrees = parseWorktreeListPorcelain(git(["worktree", "list", "--porcelain"], mainRoot));
  const resolvedTarget = path.resolve(target);
  const match = worktrees.find(
    (item) => item.branch === target || path.resolve(item.path) === resolvedTarget,
  );
  if (!match) {
    console.error(`[wt] No worktree found matching "${target}".`);
    process.exit(1);
  }
  if (match.isMain) {
    console.error(`[wt] Refusing to remove the main checkout: ${match.path}`);
    process.exit(1);
  }

  const removeArgs = ["worktree", "remove"];
  if (flags.has("--force")) removeArgs.push("--force");
  removeArgs.push(match.path);
  gitInherit(removeArgs, mainRoot);
  gitInherit(["worktree", "prune"], mainRoot);

  if (flags.has("--delete-branch") && match.branch) {
    gitInherit(["branch", flags.has("--force") ? "-D" : "-d", match.branch], mainRoot);
  }
  console.log(`[wt] Removed worktree: ${match.path}`);
}

function cmdDoctor() {
  const mainRoot = getMainRepoRoot();
  const primaryBranch = getPrimaryBranchName(mainRoot);
  const worktrees = parseWorktreeListPorcelain(git(["worktree", "list", "--porcelain"], mainRoot));
  const mainWorktree = worktrees.find((item) => item.isMain);
  const checkedOutBranches = new Set(worktrees.map((item) => item.branch).filter(Boolean));
  const localBranches = listLocalBranches(mainRoot);
  const unassigned = localBranches.filter((branch) => !checkedOutBranches.has(branch));
  const prunable = worktrees.filter((item) => item.prunable || !existsSync(item.path));

  const findings = [];
  if (mainWorktree && mainWorktree.branch !== primaryBranch) {
    findings.push(
      `Main checkout (${mainWorktree.path}) is on "${mainWorktree.branch ?? "(detached)"}" instead of primary branch "${primaryBranch}".`,
    );
  }
  if (unassigned.length > 0) {
    findings.push(
      `Local branches without a dedicated worktree (${unassigned.length}): ${unassigned.join(", ")}`,
    );
  }
  if (prunable.length > 0) {
    findings.push(`Prunable/missing worktrees (${prunable.length}): run \`git worktree prune\`.`);
  }

  try {
    const hooksPath = git(["config", "--get", "core.hooksPath"], mainRoot);
    if (hooksPath !== ".githooks") {
      findings.push(
        `Git hooks path is "${hooksPath}" instead of ".githooks" (run \`npm run setup\`).`,
      );
    }
  } catch {
    findings.push("Git hooks path is unset (run `npm run setup` to enable `.githooks`).");
  }

  if (findings.length === 0) {
    console.log(
      `[wt doctor] OK — primary branch "${primaryBranch}", ${worktrees.length} worktree(s), hooks enabled.`,
    );
    return;
  }

  console.log("[wt doctor] Findings:");
  for (const finding of findings) {
    console.log(`  - ${finding}`);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "-h" || command === "--help" || command === "help") {
    printUsage();
    process.exit(0);
  }
  if (command === "list" || command === "ls") {
    cmdList();
  } else if (command === "new" || command === "add") {
    cmdNew(rest);
  } else if (command === "rm" || command === "remove") {
    cmdRm(rest);
  } else if (command === "doctor") {
    cmdDoctor();
  } else {
    console.error(`[wt] Unknown command: ${command}`);
    printUsage();
    process.exit(1);
  }
}
