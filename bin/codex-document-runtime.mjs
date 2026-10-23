#!/usr/bin/env node
/** my-pi host adapter. Copied next to installation.json by the explicit importer. */
import { readFile, mkdir, mkdtemp, writeFile, rm, lstat, readlink, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function runtimeInfo(root = path.dirname(fileURLToPath(import.meta.url))) {
  const installation = JSON.parse(await readFile(path.join(root, "installation.json"), "utf8"));
  if (installation.schemaVersion !== 1) throw new Error("Unsupported Codex document installation");
  const runtime = JSON.parse(await readFile(path.join(installation.runtimeRoot, "runtime.json"), "utf8"));
  if (runtime.bundleVersion !== installation.version || runtime.targetPlatform !== process.platform || runtime.targetArch !== process.arch) {
    throw new Error("Codex runtime changed or does not match this host; reimport the matching plugins before continuing");
  }
  return { ...installation, root };
}

async function ensureLink(target, link) {
  const existing = await lstat(link).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (existing) {
    if (existing.isSymbolicLink() && path.resolve(path.dirname(link), await readlink(link)) === target) return;
    throw new Error(`Refusing to replace existing path: ${link}`);
  }
  await symlink(target, link, process.platform === "win32" ? "junction" : "dir");
}

export async function prepareWorkspace(installation, directory, kind) {
  if (!["pdf", "documents", "spreadsheets"].includes(kind)) throw new Error("Expected pdf, documents or spreadsheets");
  const work = path.resolve(directory);
  await mkdir(work, { recursive: true });
  await ensureLink(installation.nodeModules, path.join(work, "node_modules"));
  await ensureLink(path.join(installation.root, "plugins", kind, "skills", kind, "container_tools"), path.join(work, "container_tools"));
  return { directory: work, kind, node: installation.node, python: installation.python };
}

/** macOS's relocated Fontconfig rules can substitute Helvetica with a blank
 * CJK face. Use an ephemeral host config, not edits to managed runtime files.
 * tmpdir() honors the OS sandbox's writable TMPDIR, including read-only Chats.
 */
export async function createMacFontConfig(installation, temporaryRoot = tmpdir()) {
  if (process.platform !== "darwin") return null;
  const fonts = path.join(installation.runtimeRoot, "dependencies/native/poppler/poppler/fonts");
  if (!await lstat(fonts).then((value) => value.isDirectory()).catch(() => false)) return null;
  const directory = await mkdtemp(path.join(temporaryRoot, "my-pi-codex-fonts-"));
  const escape = (value) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const file = path.join(directory, "fonts.conf");
  try {
    await writeFile(file, `<?xml version="1.0"?>\n<fontconfig>\n  <dir>/System/Library/Fonts</dir>\n  <dir>/Library/Fonts</dir>\n  <dir>${escape(fonts)}</dir>\n  <cachedir>${escape(path.join(directory, "cache"))}</cachedir>\n  <alias><family>sans-serif</family><prefer><family>Arial</family><family>DejaVu Sans</family></prefer></alias>\n  <alias><family>serif</family><prefer><family>Times New Roman</family></prefer></alias>\n  <alias><family>monospace</family><prefer><family>Courier New</family><family>Inconsolata</family></prefer></alias>\n</fontconfig>\n`, { mode: 0o600 });
    return { directory, environment: { FONTCONFIG_FILE: file, FONTCONFIG_PATH: directory } };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function main(argv = process.argv.slice(2)) {
  const installation = await runtimeInfo();
  const [command, ...args] = argv;
  if (command === "info") {
    console.log(JSON.stringify(installation, null, 2));
    return;
  }
  if (command === "prepare") {
    if (args.length !== 2) throw new Error("Usage: runtime.mjs prepare <pdf|documents|spreadsheets> <task-directory>");
    console.log(JSON.stringify(await prepareWorkspace(installation, args[1], args[0]), null, 2));
    return;
  }
  const executables = { node: installation.node, python: installation.python };
  let executable = executables[command];
  let childArgs = args;
  if (command === "tool") {
    if (!["pdftoppm", "pdfinfo", "soffice"].includes(args[0])) throw new Error("Unsupported document tool");
    executable = path.join(installation.toolBin, args[0]);
    childArgs = args.slice(1);
  }
  if (!executable) throw new Error("Usage: runtime.mjs <info|prepare|node|python|tool> ...");
  const fontConfig = path.join(installation.runtimeRoot, "dependencies/native/poppler/poppler/etc/fonts/fonts.conf");
  const hasFontConfig = await lstat(fontConfig).then((file) => file.isFile()).catch(() => false);
  const macFontConfig = await createMacFontConfig(installation);
  const environment = {
    ...process.env,
    ...(hasFontConfig ? { FONTCONFIG_FILE: fontConfig, FONTCONFIG_PATH: path.dirname(fontConfig) } : {}),
    ...macFontConfig?.environment,
    XDG_CACHE_HOME: path.join(process.cwd(), ".cache"),
    PATH: [installation.toolBin, path.dirname(installation.node), path.dirname(installation.python), process.env.PATH].filter(Boolean).join(path.delimiter),
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONNOUSERSITE: "1",
    MPLCONFIGDIR: path.join(process.cwd(), ".cache", "matplotlib"),
  };
  const child = spawn(executable, childArgs, { stdio: "inherit", env: environment });
  const forward = (signal) => child.kill(signal);
  const interrupt = () => forward("SIGINT");
  const terminate = () => forward("SIGTERM");
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", terminate);
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      process.exitCode = code ?? (signal ? 1 : 0);
      resolve();
    });
  }).finally(async () => {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", terminate);
    if (macFontConfig) await rm(macFontConfig.directory, { recursive: true, force: true });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
