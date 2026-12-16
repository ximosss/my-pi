import { posix } from "node:path";
import { remoteFetch } from "../connection-manager";
import type { RemoteProjectLink } from "../remote-projects";
import type { SessionInfo } from "../types";
import {
  qualifyCreateSessionPayload,
  qualifyRunningSnapshotPayload,
  qualifySessionListPayload,
  type RawRemoteRunningPayload,
  type RawRemoteSessionsPayload,
} from "./dto";

export interface HostCapabilities {
  readonly canEditSandbox: boolean;
  readonly canEditPrimaryRoot: boolean;
  readonly canRevealLocalFile: boolean;
}

export const LOCAL_HOST_CAPABILITIES: HostCapabilities = Object.freeze({
  canEditSandbox: true,
  canEditPrimaryRoot: true,
  canRevealLocalFile: true,
});

export const SSH_HOST_CAPABILITIES: HostCapabilities = Object.freeze({
  canEditSandbox: false,
  canEditPrimaryRoot: false,
  canRevealLocalFile: false,
});

export interface HostSessionListingResult {
  readonly sessions: SessionInfo[];
  readonly runningSessionIds: string[];
  readonly completionNotificationSuppressedSessionIds: string[];
}

export type RemoteSessionListingResult = HostSessionListingResult;

export interface HostRunningSnapshot {
  readonly runningSessionIds: string[];
  readonly completionNotificationSuppressedSessionIds: string[];
}

export type RemoteRunningSnapshot = HostRunningSnapshot;

export type RemoteFetcher = (
  connectionId: string,
  path: string,
  init?: RequestInit,
) => Promise<Response>;

/**
 * Unified polymorphic ExecutionHost abstraction (ADR-0010 Phase 4).
 * Both `LocalExecutionHost` and `SshExecutionHost` implement this contract so
 * callers treat local and federated hosts uniformly without ad-hoc branches.
 */
export interface ExecutionHost {
  readonly hostId: string;
  readonly kind: "local" | "ssh";
  readonly capabilities: HostCapabilities;
  listSessions(options?: { force?: boolean }): Promise<HostSessionListingResult>;
  getRunningSnapshot(): Promise<HostRunningSnapshot>;
}

export interface LocalExecutionHostProviders {
  listSessions(options?: { force?: boolean }): Promise<HostSessionListingResult>;
  getRunningSnapshot(): Promise<HostRunningSnapshot> | HostRunningSnapshot;
}

/**
 * Local in-process ExecutionHost implementation backed by injected local
 * session & runtime providers (keeps DP8 strictly below DP1/DP2).
 */
export class LocalExecutionHost implements ExecutionHost {
  readonly hostId = "local" as const;
  readonly kind = "local" as const;
  readonly capabilities = LOCAL_HOST_CAPABILITIES;

  constructor(private readonly providers: LocalExecutionHostProviders) {}

  listSessions(options: { force?: boolean } = {}): Promise<HostSessionListingResult> {
    return this.providers.listSessions(options);
  }

  async getRunningSnapshot(): Promise<HostRunningSnapshot> {
    return await this.providers.getRunningSnapshot();
  }
}

export interface RemoteExecutionHost extends ExecutionHost {
  readonly hostId: string;
  readonly kind: "ssh";
  readonly capabilities: HostCapabilities;
  listLinkedSessions(
    links: readonly RemoteProjectLink[],
    options?: { force?: boolean },
  ): Promise<RemoteSessionListingResult>;
  getRunningSnapshot(): Promise<RemoteRunningSnapshot>;
  createSession(
    link: RemoteProjectLink,
    rawCwd: string | null | undefined,
    command: Record<string, unknown>,
  ): Promise<Response>;
  fetchModels(requestedCwd: string | null): Promise<Response>;
  request(path: string, init?: RequestInit): Promise<Response>;
}

const REMOTE_POLL_TIMEOUT_MS = 10_000;

export function isPathWithinRemoteProject(
  rawCwd: string | null | undefined,
  primaryRoot: string,
): rawCwd is string {
  if (!rawCwd || typeof rawCwd !== "string") return false;
  if (!rawCwd.startsWith("/") || !primaryRoot.startsWith("/")) return false;
  const normalizedRoot = posix.resolve(primaryRoot);
  const normalizedCwd = posix.resolve(rawCwd);
  const rel = posix.relative(normalizedRoot, normalizedCwd);
  return rel === "" || (rel !== ".." && !rel.startsWith("../") && !posix.isAbsolute(rel));
}

/**
 * Layer-4 SSH ExecutionHost adapter.
 *
 * Encapsulates transport forwarding, remote workspace boundary checks, and
 * origin-qualified session ID translation behind a single explicit port so
 * API route handlers never scatter `remoteFetch` / `remote-resource` logic.
 */
export class SshExecutionHost implements RemoteExecutionHost {
  readonly kind = "ssh" as const;
  readonly capabilities = SSH_HOST_CAPABILITIES;

  constructor(
    readonly hostId: string,
    private readonly fetcher: RemoteFetcher = remoteFetch,
    private readonly linkedProjects: readonly RemoteProjectLink[] = [],
  ) {}

  listSessions(options: { force?: boolean } = {}): Promise<RemoteSessionListingResult> {
    return this.listLinkedSessions(this.linkedProjects, options);
  }

  async listLinkedSessions(
    links: readonly RemoteProjectLink[],
    options: { force?: boolean } = {},
  ): Promise<RemoteSessionListingResult> {
    const response = await this.fetcher(
      this.hostId,
      `/api/sessions${options.force ? "?force=1" : ""}`,
      { signal: AbortSignal.timeout(REMOTE_POLL_TIMEOUT_MS) },
    );
    if (!response.ok) {
      throw new Error(`Remote sessions returned HTTP ${response.status}`);
    }
    const data = (await response.json()) as RawRemoteSessionsPayload;
    return qualifySessionListPayload(data, this.hostId, links);
  }

  async getRunningSnapshot(): Promise<RemoteRunningSnapshot> {
    const response = await this.fetcher(this.hostId, "/api/agent/running", {
      signal: AbortSignal.timeout(REMOTE_POLL_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as RawRemoteRunningPayload;
    return qualifyRunningSnapshotPayload(data, this.hostId);
  }

  async createSession(
    link: RemoteProjectLink,
    rawCwd: string | null | undefined,
    command: Record<string, unknown>,
  ): Promise<Response> {
    if (!isPathWithinRemoteProject(rawCwd, link.primaryRoot)) {
      return Response.json(
        { error: "Session directory is outside the selected remote Project" },
        { status: 400 },
      );
    }
    const response = await this.fetcher(this.hostId, "/api/agent/new", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...command, cwd: rawCwd, projectId: link.remoteProjectId }),
    });
    const rawText = await response.text();
    let parsed: unknown;
    try {
      parsed = rawText ? JSON.parse(rawText) : {};
    } catch {
      parsed = { error: rawText.trim() || `Remote host returned HTTP ${response.status}` };
    }
    const data = qualifyCreateSessionPayload(parsed, this.hostId);
    return Response.json(data, {
      status: response.status,
      headers: { "Cache-Control": "no-store" },
    });
  }

  async fetchModels(requestedCwd: string | null): Promise<Response> {
    const params = new URLSearchParams();
    if (requestedCwd) params.set("cwd", requestedCwd);
    const response = await this.fetcher(
      this.hostId,
      `/api/models${params.size > 0 ? `?${params}` : ""}`,
    );
    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type": response.headers.get("content-type") ?? "application/json",
        "Cache-Control": "no-store",
      },
    });
  }

  request(path: string, init?: RequestInit): Promise<Response> {
    return this.fetcher(this.hostId, path, init);
  }
}
