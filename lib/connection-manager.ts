import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { getKernel } from "./kernel";
import { getConnection, listConnections, type SshConnection } from "./connections";

export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

export interface ConnectionStatus {
  id: string;
  state: ConnectionState;
  localPort?: number;
  localUrl?: string;
  error?: string;
  connectedAt?: string;
  handshake?: RemoteHandshake;
}

export type PublicConnectionStatus = Omit<ConnectionStatus, "localPort" | "localUrl">;

export function publicConnectionStatus(status: ConnectionStatus): PublicConnectionStatus {
  const safe: ConnectionStatus = { ...status };
  delete safe.localPort;
  delete safe.localUrl;
  return safe;
}

export interface RemoteHandshake {
  protocolVersion?: number;
  appVersion?: string;
  serverId?: string;
  platform?: string;
  hostname?: string;
  capabilities?: Record<string, unknown>;
  legacy?: boolean;
}

interface ManagedConnection {
  process?: ChildProcess;
  status: ConnectionStatus;
  startPromise?: Promise<ConnectionStatus>;
  stderr: string;
  intentionalStop: boolean;
}

const SSH_CONNECTIONS_STATE_KEY = "ssh-connections";

function registry(): Map<string, ManagedConnection> {
  return getKernel().getState<Map<string, ManagedConnection>>(
    SSH_CONNECTIONS_STATE_KEY,
    () => new Map(),
    (map) => {
      for (const managed of map.values()) {
        managed.intentionalStop = true;
        try {
          managed.process?.kill("SIGTERM");
        } catch {
          // Best-effort process cleanup on kernel disposal.
        }
      }
      map.clear();
    },
  );
}

async function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not allocate a tunnel port")));
        return;
      }
      const port = address.port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function sshTarget(connection: SshConnection): string {
  return connection.user ? `${connection.user}@${connection.host}` : connection.host;
}

function sshConnectionArgs(connection: SshConnection): string[] {
  return [
    "-T",
    "-o",
    "ExitOnForwardFailure=no",
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=10",
    ...(connection.port === 22 ? [] : ["-p", String(connection.port)]),
    ...(connection.identityFile ? ["-i", connection.identityFile] : []),
  ];
}

export function buildSshArgs(connection: SshConnection, localPort: number): string[] {
  return [
    "-N",
    ...sshConnectionArgs(connection),
    "-L",
    `127.0.0.1:${localPort}:127.0.0.1:${connection.remotePort}`,
    // Some SSH config aliases contain unrelated LocalForward entries. They may
    // already be owned by another SSH master; do not let those prevent this
    // dedicated My-Pi forward. Readiness probing still fails closed if our
    // requested loopback forward was not created.
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=3",
    sshTarget(connection),
  ];
}

export async function discoverRemoteMyPiPort(connection: SshConnection): Promise<number | null> {
  const command =
    "for p in 30141 30142 30143 30144 30145 30146 30147 30148 30149 30150; do if curl -fsS --max-time 1 http://127.0.0.1:$p/api/projects >/dev/null 2>&1; then printf '%s\\n' $p; exit 0; fi; done; exit 1";
  return await new Promise((resolve) => {
    const child = spawn(
      "/usr/bin/ssh",
      [...sshConnectionArgs(connection), sshTarget(connection), command],
      {
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    let output = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), 15_000);
    child.stdout.on("data", (chunk: Buffer) => {
      if (output.length < 32) output += chunk.toString("utf8");
    });
    child.once("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      const port = Number(output.trim().split(/\s+/)[0]);
      resolve(code === 0 && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null);
    });
  });
}

async function fetchHandshake(localPort: number, signal: AbortSignal): Promise<RemoteHandshake> {
  const base = `http://127.0.0.1:${localPort}`;
  try {
    const response = await fetch(`${base}/api/remote/handshake`, { cache: "no-store", signal });
    if (response.ok) return (await response.json()) as RemoteHandshake;
    if (response.status !== 404)
      throw new Error(`Remote handshake returned HTTP ${response.status}`);
  } catch (error) {
    if (signal.aborted) throw error;
    // Older My-Pi versions do not expose the handshake endpoint. Probe a
    // stable API before accepting the connection as legacy-compatible.
  }
  const capability = await fetch(`${base}/api/sandbox/capability`, { cache: "no-store", signal });
  if (capability.ok) {
    const data = (await capability.json()) as Record<string, unknown>;
    return { legacy: true, capabilities: { projects: true, sessions: true, sandbox: data } };
  }
  // Pre-Sandbox My-Pi builds still expose Projects and Sessions. This is a
  // deliberately narrow compatibility probe rather than accepting any HTTP
  // service that happens to answer on the configured port.
  const projects = await fetch(`${base}/api/projects`, { cache: "no-store", signal });
  if (!projects.ok || !(projects.headers.get("content-type") ?? "").includes("application/json")) {
    throw new Error(`Remote My-Pi compatibility probe returned HTTP ${projects.status}`);
  }
  const data = (await projects.json()) as { projects?: unknown };
  if (!Array.isArray(data.projects))
    throw new Error("Remote service is not a compatible My-Pi backend");
  return { legacy: true, capabilities: { projects: true, sessions: true, sandbox: false } };
}

async function waitForRemote(
  managed: ManagedConnection,
  localPort: number,
): Promise<RemoteHandshake> {
  const deadline = Date.now() + 15_000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (!managed.process || managed.process.exitCode !== null) {
      throw new Error(
        managed.stderr.trim() || "SSH tunnel exited before the remote service became ready",
      );
    }
    try {
      return await fetchHandshake(localPort, AbortSignal.timeout(2_000));
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(
    `Remote My-Pi did not become ready: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

export async function connectSshConnection(id: string): Promise<ConnectionStatus> {
  const connection = getConnection(id);
  if (!connection) throw new Error("Connection not found");
  const existing = registry().get(id);
  if (existing?.status.state === "connected" && existing.process?.exitCode === null)
    return existing.status;
  if (existing?.startPromise) return existing.startPromise;

  const managed: ManagedConnection = existing ?? {
    status: { id, state: "disconnected" },
    stderr: "",
    intentionalStop: false,
  };
  managed.status = { id, state: "connecting" };
  managed.stderr = "";
  managed.intentionalStop = false;
  registry().set(id, managed);

  managed.startPromise = (async () => {
    const localPort = await freeLoopbackPort();
    const child = spawn("/usr/bin/ssh", buildSshArgs(connection, localPort), {
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
      windowsHide: true,
    });
    managed.process = child;
    child.stderr?.on("data", (chunk: Buffer) => {
      managed.stderr = `${managed.stderr}${chunk.toString("utf8")}`.slice(-8_192);
    });
    child.once("exit", (code, signal) => {
      managed.process = undefined;
      if (managed.intentionalStop) {
        managed.status = { id, state: "disconnected" };
      } else {
        managed.status = {
          id,
          state: "error",
          error: managed.stderr.trim() || `SSH exited (${signal ?? code ?? "unknown"})`,
        };
      }
    });
    child.once("error", (error) => {
      managed.stderr = error.message;
    });

    try {
      const handshake = await waitForRemote(managed, localPort);
      if (handshake.protocolVersion !== undefined && handshake.protocolVersion !== 1) {
        throw new Error(`Unsupported remote protocol version: ${handshake.protocolVersion}`);
      }
      managed.status = {
        id,
        state: "connected",
        localPort,
        localUrl: `http://127.0.0.1:${localPort}`,
        connectedAt: new Date().toISOString(),
        handshake,
      };
      return managed.status;
    } catch (error) {
      managed.intentionalStop = true;
      child.kill("SIGTERM");
      managed.status = {
        id,
        state: "error",
        error: error instanceof Error ? error.message : String(error),
      };
      throw error;
    }
  })();

  try {
    return await managed.startPromise;
  } finally {
    managed.startPromise = undefined;
  }
}

export async function disconnectSshConnection(id: string): Promise<ConnectionStatus> {
  const managed = registry().get(id);
  if (!managed) return { id, state: "disconnected" };
  managed.intentionalStop = true;
  managed.process?.kill("SIGTERM");
  managed.process = undefined;
  managed.status = { id, state: "disconnected" };
  return managed.status;
}

export function getSshConnectionStatus(id: string): ConnectionStatus {
  return registry().get(id)?.status ?? { id, state: "disconnected" };
}

export function listSshConnectionStatuses(): Record<string, PublicConnectionStatus> {
  return Object.fromEntries(
    listConnections().map((connection) => [
      connection.id,
      publicConnectionStatus(getSshConnectionStatus(connection.id)),
    ]),
  );
}

export function isSshConnectionAutoConnectAllowed(id: string): boolean {
  const connection = getConnection(id);
  if (!connection?.enabled) return false;
  const managed = registry().get(id);
  if (managed?.intentionalStop) return false;
  return true;
}

export async function remoteFetch(id: string, path: string, init?: RequestInit): Promise<Response> {
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Invalid remote API path");
  const connection = getConnection(id);
  if (!connection) throw new Error("Connection not found");
  if (!connection.enabled) throw new Error("SSH connection is disabled");
  const status = await connectSshConnection(id);
  if (!status.localUrl) throw new Error("SSH connection is not available");
  return fetch(`${status.localUrl}${path}`, { ...init, cache: "no-store" });
}
