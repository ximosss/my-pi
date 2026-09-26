import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { buildBubblewrapArgs } = await jiti.import("./linux-bwrap.ts");
const { buildSeatbeltProfile, SANDBOX_ZSHRC, SeatbeltBackend } = await jiti.import("./mac-seatbelt.ts");
const { sandboxBackendForPlatform, detectSandboxCapability } = await jiti.import("./backend.ts");
const { wrapSandboxedCommand } = await jiti.import("./command.ts");
const { executeWrappedCommand } = await jiti.import("./shell.ts");
const { execFileSandboxed } = await jiti.import("./exec.ts");
const { sandboxTemporaryRoots } = await jiti.import("./policy.ts");

const policy = {
  mode: "workspace-write",
  projectRoot: "/workspace/main",
  worktreeRoot: "/workspace/tree",
  network: false,
};

test("Bubblewrap mounts only system and workspace roots and disables network", () => {
  const args = buildBubblewrapArgs("bash", ["-lc", "pwd"], policy, () => true);
  assert.ok(args.includes("--unshare-net"));
  assert.deepEqual(args.slice(-4), ["--", "bash", "-lc", "pwd"]);
  assert.ok(args.some((value, index) => value === "--bind" && args[index + 1] === policy.projectRoot));
  assert.ok(args.some((value, index) => value === "--bind" && args[index + 1] === policy.worktreeRoot));
  assert.ok(args.some((value, index) => value === "--ro-bind" && args[index + 1] === "/usr"));
  const temporaryRoots = [...sandboxTemporaryRoots(policy)];
  for (const temporaryRoot of temporaryRoots) {
    assert.ok(args.some((value, index) => value === "--bind" && args[index + 1] === temporaryRoot));
  }
  const expectedTmp = temporaryRoots.includes("/tmp") ? "/tmp" : temporaryRoots[0] ?? "/tmp";
  assert.ok(args.some((value, index) => value === "--setenv" && args[index + 1] === "TMPDIR" && args[index + 2] === expectedTmp));
  assert.equal(args.includes(process.env.HOME ?? "__missing_home__"), false);
  assert.ok(args.some((value, index) => value === "--ro-bind" && args[index + 1] === `${policy.projectRoot}/.git/config`));
});

test("Bubblewrap read-only mode never creates writable workspace binds", () => {
  const args = buildBubblewrapArgs("git", ["status"], { ...policy, mode: "read-only", network: true }, () => true);
  assert.equal(args.includes("--unshare-net"), false);
  assert.ok(args.some((value, index) => value === "--ro-bind" && args[index + 1] === policy.projectRoot));
  assert.equal(args.some((value, index) => value === "--bind" && args[index + 1] === policy.projectRoot), false);
});

test("Seatbelt profile escapes paths and grants network only when configured", () => {
  const profile = buildSeatbeltProfile({
    mode: "read-only",
    projectRoot: "/Users/me/a \"quoted\" project",
    network: false,
  }, "/private/tmp/sandbox");
  assert.match(profile, /^\(version 1\)/);
  assert.match(profile, /allow file-read\*/);
  assert.match(profile, /\(allow file-read\* \(literal "\/"\)\)/);
  assert.match(profile, /\(allow file-read\* \(subpath "\/opt"\)\)/);
  assert.doesNotMatch(profile, /allow file-write\*.*quoted/);
  assert.doesNotMatch(profile, /allow network/);
  assert.match(profile, /a \\\"quoted\\\" project/);
  assert.match(profile, /\(allow file-ioctl[\s\S]*?\(literal "\/dev\/tty"\)[\s\S]*?\(literal "\/dev\/ptmx"\)[\s\S]*?\(regex #"\^\/dev\/ttys\[0-9\]\+\$"\)/);
  assert.doesNotMatch(profile, /^\(allow file-ioctl\)$/m);
  assert.doesNotMatch(profile, /\(allow pseudo-tty\)/);

  const online = buildSeatbeltProfile({ ...policy, network: true }, "/private/tmp/sandbox");
  assert.match(online, /\(allow network\*\)/);
  assert.match(online, /deny file-write\*.*\.pi/);
  assert.match(online, /deny file-write\*.*\.mcp\.json/);
});

test("Seatbelt creates a private minimal zsh completion config", { skip: process.platform !== "darwin" }, async () => {
  const projectRoot = await mkdtemp(join(tmpdir(), "pi-web-seatbelt-zshrc-"));
  let wrapped;
  try {
    wrapped = await new SeatbeltBackend().wrapCommand("/usr/bin/true", [], {
      mode: "workspace-write",
      projectRoot,
      network: false,
    }, projectRoot);
    const home = wrapped.env?.HOME;
    assert.equal(typeof home, "string");
    assert.equal(await readFile(join(home, ".zshrc"), "utf8"), SANDBOX_ZSHRC);
    assert.equal((await stat(join(home, ".zshrc"))).mode & 0o777, 0o600);
    assert.match(SANDBOX_ZSHRC, /autoload -Uz compinit/);
    assert.doesNotMatch(SANDBOX_ZSHRC, /source|\. \/|\. \~/);
  } finally {
    await wrapped?.cleanup?.();
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("unsupported platforms report unavailable and never silently wrap", async () => {
  assert.equal(sandboxBackendForPlatform("win32"), null);
  const capability = await detectSandboxCapability("win32");
  assert.equal(capability.available, false);
  assert.match(capability.reason, /not supported/);
});

test("wrapped command execution streams output, merges environment patches, and cleans up", async () => {
  let output = "";
  let cleaned = false;
  const result = await executeWrappedCommand({
    command: process.execPath,
    args: ["-e", "process.stdout.write(process.env.SANDBOX_TEST || '')"],
    env: { SANDBOX_TEST: "ready" },
    cleanup: () => { cleaned = true; },
  }, {
    cwd: process.cwd(),
    env: {},
    onData: (chunk) => { output += chunk.toString(); },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(output, "ready");
  assert.equal(cleaned, true);
});

test("argv command runner preserves output and environment in off mode", async () => {
  const result = await execFileSandboxed(process.execPath, ["-e", "process.stdout.write(process.env.EXEC_TEST || '')"], {
    cwd: process.cwd(),
    policy: { mode: "off", projectRoot: process.cwd(), network: false },
    env: { ...process.env, EXEC_TEST: "argv-ok" },
  });
  assert.equal(result.stdout, "argv-ok");
  assert.equal(result.stderr, "");
});

test("off mode is the explicit host-execution path", async () => {
  const wrapped = await wrapSandboxedCommand("echo", ["ok"], {
    mode: "off",
    projectRoot: "/does/not/need/to/exist",
    network: false,
  });
  assert.deepEqual(wrapped, { command: "echo", args: ["ok"] });
});
