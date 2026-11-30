#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runEnvCheck } from "./check-env.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function parseDevArgs(argv, env = process.env) {
  let host = env.HOST || env.PI_WEB_HOSTNAME || "127.0.0.1";
  let port = Number.parseInt(env.PORT || "30141", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) port = 30141;
  const passthrough = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--lan") {
      host = "0.0.0.0";
    } else if (arg === "-H" || arg === "--hostname") {
      host = argv[++i] ?? host;
    } else if (arg.startsWith("--hostname=")) {
      host = arg.slice("--hostname=".length) || host;
    } else if (arg === "-p" || arg === "--port") {
      const parsed = Number.parseInt(argv[++i] ?? "", 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) port = parsed;
    } else if (arg.startsWith("--port=")) {
      const parsed = Number.parseInt(arg.slice("--port=".length), 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) port = parsed;
    } else {
      passthrough.push(arg);
    }
  }

  return { host, port, passthrough };
}

function isPortListening(port, host = "127.0.0.1") {
  const probeHost = host === "0.0.0.0" ? "127.0.0.1" : host;
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host: probeHost });
    const done = (listening) => {
      socket.destroy();
      resolve(listening);
    };
    socket.setTimeout(500);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const envResult = runEnvCheck({ warnOnly: true, checkHooks: false, projectRoot: rootDir });
  if (!envResult.ok) {
    console.warn("[dev] Continuing despite environment mismatch; run `npm run setup` to sync.");
  }

  const { host, port, passthrough } = parseDevArgs(process.argv.slice(2));
  const nextBin = path.join(
    rootDir,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "next.cmd" : "next",
  );
  if (!existsSync(nextBin)) {
    console.error("[dev] Next.js is not installed. Run: npm run setup");
    process.exit(1);
  }

  const busy = await isPortListening(port, host);
  if (busy) {
    console.error(
      [
        `[dev] Port ${port} on ${host === "0.0.0.0" ? "127.0.0.1" : host} is already in use.`,
        `Inspect owner: lsof -nP -iTCP:${port} -sTCP:LISTEN`,
        `If another worktree or deployed My pi server is running on ${port}, start on another port:`,
        `  PORT=${port + 1} npm run dev`,
      ].join("\n"),
    );
    process.exit(1);
  }

  const child = spawn(nextBin, ["dev", "-H", host, "-p", String(port), ...passthrough], {
    cwd: rootDir,
    stdio: "inherit",
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      if (!child.killed) child.kill(signal);
    });
  }

  child.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 0);
  });
}
