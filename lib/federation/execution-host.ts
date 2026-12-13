import { remoteFetch } from "../connection-manager";
import type { RemoteProjectLink } from "../remote-projects";
import {
  remoteSessionId,
  remoteSessionInfo,
  transformRemoteSessionReferences,
} from "../remote-resource";
import type { SessionInfo } from "../types";

export interface HostCapabilities {
  readonly canEditSandbox: boolean;
  readonly canEditPrimaryRoot: boolean;
  readonly canRevealLocalFile: boolean;
}

export const SSH_HOST_CAPABILITIES: HostCapabilities = Object.freeze({
  canEditSandbox: false,
  canEditPrimaryRoot: false,
  canRevealLocalFile: false,
});

export interface RemoteSessionListingResult {
  readonly sessions: SessionInfo[];
  readonly runningSessionIds: string[];
  readonly completionNotificationSuppressedSessionIds: string[];
}

export interface RemoteRunningSnapshot {
  readonly runningSessionIds: string[];
  readonly completionNotificationSuppressedSessionIds: string[];
}

export type RemoteFetcher = (
  connectionId: string,
  path: string,
  init?: RequestInit,
) => Promise<Response>;

export interface RemoteExecutionHost {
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
}

export function isPathWithinRemoteProject(
  rawCwd: string | null | undefined,
  primaryRoot: string,
): rawCwd is string {
  if (!rawCwd || typeof rawCwd !== "string") return false;
  return rawCwd === primaryRoot || rawCwd.startsWith(`${primaryRoot}/`);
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
  ) {}

  async listLinkedSessions(
    links: readonly RemoteProjectLink[],
    options: { force?: boolean } = {},
  ): Promise<RemoteSessionListingResult> {
    const response = await this.fetcher(
      this.hostId,
      `/api/sessions${options.force ? "?force=1" : ""}`,
    );
    if (!response.ok) {
      throw new Error(`Remote sessions returned HTTP ${response.status}`);
    }
    const data = (await response.json()) as {
      sessions?: SessionInfo[];
      runningSessionIds?: string[];
      completionNotificationSuppressedSessionIds?: string[];
    };
    const linkByRemoteProject = new Map(links.map((link) => [link.remoteProjectId, link]));
    const remoteSessions = (data.sessions ?? []).flatMap((session) => {
      const link = session.projectId ? linkByRemoteProject.get(session.projectId) : undefined;
      return link ? [remoteSessionInfo(session, this.hostId, link.id)] : [];
    });
    const visibleRemoteIds = new Set(remoteSessions.map((session) => session.id));
    const mapVisibleIds = (ids: string[] | undefined) =>
      (ids ?? [])
        .map((id) => remoteSessionId(this.hostId, id))
        .filter((id) => visibleRemoteIds.has(id));

    return {
      sessions: remoteSessions,
      runningSessionIds: mapVisibleIds(data.runningSessionIds),
      completionNotificationSuppressedSessionIds: mapVisibleIds(
        data.completionNotificationSuppressedSessionIds,
      ),
    };
  }

  async getRunningSnapshot(): Promise<RemoteRunningSnapshot> {
    const response = await this.fetcher(this.hostId, "/api/agent/running");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as {
      runningSessionIds?: string[];
      completionNotificationSuppressedSessionIds?: string[];
    };
    return {
      runningSessionIds: (data.runningSessionIds ?? []).map((id) =>
        remoteSessionId(this.hostId, id),
      ),
      completionNotificationSuppressedSessionIds: (
        data.completionNotificationSuppressedSessionIds ?? []
      ).map((id) => remoteSessionId(this.hostId, id)),
    };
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
      body: JSON.stringify({ cwd: rawCwd, ...command, projectId: link.remoteProjectId }),
    });
    const data = transformRemoteSessionReferences(await response.json(), this.hostId);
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
}
