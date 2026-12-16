"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PRIVATE_DIRECTORIES = ["pi-web"];

const PRIVATE_FILES = [
  "auth.json",
  "models.json",
  "models-store.json",
  "trust.json",
  "pi-web-session-index.json",
  "my-pi-index.sqlite",
  "my-pi-index.sqlite-wal",
  "my-pi-index.sqlite-shm",
  "web-push.json",
  path.join("pi-web", "projects.json"),
];

function defaultAgentDirectory(env = process.env) {
  return env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
}

function chmodRegularFile(filePath, mode) {
  try {
    const stat = fs.lstatSync(filePath);
    if (stat.isFile() && !stat.isSymbolicLink()) fs.chmodSync(filePath, mode);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

/**
 * The parent directory being 0700 makes all session transcripts private too,
 * without changing the umask inherited by agent-run project commands.
 */
function hardenAgentDataPermissions(agentDirectory = defaultAgentDirectory()) {
  if (process.platform === "win32") return;
  try {
    const stat = fs.lstatSync(agentDirectory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return;
    fs.chmodSync(agentDirectory, 0o700);
    for (const name of PRIVATE_DIRECTORIES) {
      const directory = path.join(agentDirectory, name);
      try {
        const child = fs.lstatSync(directory);
        if (child.isDirectory() && !child.isSymbolicLink()) fs.chmodSync(directory, 0o700);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    }
    for (const name of PRIVATE_FILES) chmodRegularFile(path.join(agentDirectory, name), 0o600);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

module.exports = { defaultAgentDirectory, hardenAgentDataPermissions };
