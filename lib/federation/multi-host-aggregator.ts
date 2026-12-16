import {
  getSshConnectionStatus,
  isSshConnectionAutoConnectAllowed,
  publicConnectionStatus,
  type PublicConnectionStatus,
} from "../connection-manager";
import { getConnection } from "../connections";
import {
  getRemoteProject,
  listRemoteProjects,
  unlinkRemoteProject,
  updateRemoteProject,
  type RemoteProjectLink,
} from "../remote-projects";
import {
  SshExecutionHost,
  type ExecutionHost,
  type HostRunningSnapshot,
  type HostSessionListingResult,
  type RemoteExecutionHost,
  type RemoteFetcher,
  type RemoteRunningSnapshot,
  type RemoteSessionListingResult,
} from "./execution-host";

export interface RemoteProjectView extends RemoteProjectLink {
  readonly additionalRoots: string[];
  readonly sandbox: { mode: "off"; network: false };
  readonly remote: true;
  readonly connectionStatus: PublicConnectionStatus;
}

export interface MultiHostAggregatorDependencies {
  readonly listLinks?: () => RemoteProjectLink[];
  readonly getLink?: (projectId: string) => RemoteProjectLink | undefined;
  readonly hasConnection?: (connectionId: string) => boolean;
  readonly createHost?: (
    connectionId: string,
    linkedProjects?: readonly RemoteProjectLink[],
  ) => RemoteExecutionHost;
  readonly getConnectionStatus?: (connectionId: string) => PublicConnectionStatus;
  readonly shouldAutoConnect?: (connectionId: string) => boolean;
}

function defaultHostFactory(
  fetcher?: RemoteFetcher,
): (connectionId: string, linkedProjects?: readonly RemoteProjectLink[]) => RemoteExecutionHost {
  return (connectionId, linkedProjects = []) =>
    new SshExecutionHost(connectionId, fetcher, linkedProjects);
}

export function getRemoteHostForConnection(
  connectionId: string,
  deps: MultiHostAggregatorDependencies = {},
): RemoteExecutionHost | null {
  const exists = deps.hasConnection
    ? deps.hasConnection(connectionId)
    : Boolean(getConnection(connectionId));
  if (!exists) return null;
  const createHost = deps.createHost ?? defaultHostFactory();
  return createHost(connectionId);
}

export function listRemoteProjectLinksForConnection(
  connectionId: string,
  deps: MultiHostAggregatorDependencies = {},
): RemoteProjectLink[] {
  const links = (deps.listLinks ?? listRemoteProjects)();
  return links.filter((link) => link.connectionId === connectionId);
}

export function listLinkedRemoteHosts(
  deps: MultiHostAggregatorDependencies = {},
): RemoteExecutionHost[] {
  const links = (deps.listLinks ?? listRemoteProjects)();
  if (links.length === 0) return [];
  const createHost = deps.createHost ?? defaultHostFactory();
  const shouldAutoConnect =
    deps.shouldAutoConnect ??
    (deps.createHost || deps.listLinks ? () => true : isSshConnectionAutoConnectAllowed);
  const linksByConnection = Map.groupBy(links, (link) => link.connectionId);
  const hosts: RemoteExecutionHost[] = [];
  for (const [connectionId, connectionLinks] of linksByConnection) {
    if (!shouldAutoConnect(connectionId)) continue;
    hosts.push(createHost(connectionId, connectionLinks));
  }
  return hosts;
}

export function getRemoteHostForProject(
  projectId: string,
  deps: MultiHostAggregatorDependencies = {},
): { host: RemoteExecutionHost; link: RemoteProjectLink } | null {
  const link = (deps.getLink ?? getRemoteProject)(projectId);
  if (!link) return null;
  const createHost = deps.createHost ?? defaultHostFactory();
  return { host: createHost(link.connectionId), link };
}

export function listAllRemoteProjectViews(
  deps: MultiHostAggregatorDependencies = {},
): RemoteProjectView[] {
  const links = (deps.listLinks ?? listRemoteProjects)();
  const getStatus =
    deps.getConnectionStatus ??
    ((connectionId: string) => publicConnectionStatus(getSshConnectionStatus(connectionId)));

  return links.map((project) => toRemoteProjectView(project, getStatus));
}

function toRemoteProjectView(
  project: RemoteProjectLink,
  getStatus: (connectionId: string) => PublicConnectionStatus,
): RemoteProjectView {
  return {
    ...project,
    additionalRoots: [],
    sandbox: { mode: "off" as const, network: false as const },
    remote: true as const,
    connectionStatus: getStatus(project.connectionId),
  };
}

export function updateRemoteProjectView(
  id: string,
  changes: { name?: unknown; pinned?: unknown },
  deps: MultiHostAggregatorDependencies = {},
): RemoteProjectView | null {
  const updated = updateRemoteProject(id, changes);
  if (!updated) return null;
  const getStatus =
    deps.getConnectionStatus ??
    ((connectionId: string) => publicConnectionStatus(getSshConnectionStatus(connectionId)));
  return toRemoteProjectView(updated, getStatus);
}

export function unlinkRemoteProjectLink(id: string): RemoteProjectLink | null {
  return unlinkRemoteProject(id);
}

/**
 * Unified scatter-gather across heterogeneous ExecutionHost instances
 * (`LocalExecutionHost` + `SshExecutionHost[]`). Local host errors propagate;
 * remote host errors are fault-isolated so unreachable tunnels never break local data.
 */
export async function aggregateHostSessions(
  hosts: readonly ExecutionHost[],
  options: { force?: boolean } = {},
): Promise<HostSessionListingResult> {
  const settled = await Promise.allSettled(
    hosts.map(async (host) => ({ host, result: await host.listSessions(options) })),
  );
  const fulfilled: HostSessionListingResult[] = [];
  for (let i = 0; i < settled.length; i += 1) {
    const entry = settled[i];
    if (entry.status === "fulfilled") {
      fulfilled.push(entry.value.result);
    } else if (hosts[i]?.kind === "local") {
      throw entry.reason;
    }
  }
  return {
    sessions: fulfilled.flatMap((item) => item.sessions),
    runningSessionIds: fulfilled.flatMap((item) => item.runningSessionIds),
    completionNotificationSuppressedSessionIds: fulfilled.flatMap(
      (item) => item.completionNotificationSuppressedSessionIds,
    ),
  };
}

export async function aggregateHostRunningSnapshots(
  hosts: readonly ExecutionHost[],
): Promise<HostRunningSnapshot> {
  const settled = await Promise.allSettled(hosts.map((host) => host.getRunningSnapshot()));
  const fulfilled: HostRunningSnapshot[] = [];
  for (let i = 0; i < settled.length; i += 1) {
    const entry = settled[i];
    if (entry.status === "fulfilled") {
      fulfilled.push(entry.value);
    } else if (hosts[i]?.kind === "local") {
      throw entry.reason;
    }
  }
  return {
    runningSessionIds: fulfilled.flatMap((item) => item.runningSessionIds),
    completionNotificationSuppressedSessionIds: fulfilled.flatMap(
      (item) => item.completionNotificationSuppressedSessionIds,
    ),
  };
}

/**
 * Fault-isolated scatter-gather across all linked remote SSH hosts.
 * An unreachable or failing remote host is skipped cleanly without blocking
 * local listings or other healthy remote hosts.
 */
export async function collectRemoteSessions(
  options: { force?: boolean } = {},
  deps: MultiHostAggregatorDependencies = {},
): Promise<RemoteSessionListingResult> {
  const links = (deps.listLinks ?? listRemoteProjects)();
  if (links.length === 0) {
    return {
      sessions: [],
      runningSessionIds: [],
      completionNotificationSuppressedSessionIds: [],
    };
  }
  if (!deps.createHost) {
    return aggregateHostSessions(listLinkedRemoteHosts(deps), options);
  }
  const linksByConnection = Map.groupBy(links, (link) => link.connectionId);
  const hosts: ExecutionHost[] = [...linksByConnection].map(([connectionId, connectionLinks]) => {
    const host = deps.createHost!(connectionId, connectionLinks);
    return {
      hostId: host.hostId,
      kind: host.kind,
      capabilities: host.capabilities,
      listSessions: (opts) => host.listLinkedSessions(connectionLinks, opts),
      getRunningSnapshot: () => host.getRunningSnapshot(),
    };
  });
  return aggregateHostSessions(hosts, options);
}

/**
 * Fault-isolated running-state polling snapshot across all linked remote SSH hosts.
 */
export async function collectRemoteRunningSnapshots(
  deps: MultiHostAggregatorDependencies = {},
): Promise<RemoteRunningSnapshot> {
  const hosts = listLinkedRemoteHosts(deps);
  if (hosts.length === 0) {
    return { runningSessionIds: [], completionNotificationSuppressedSessionIds: [] };
  }
  return aggregateHostRunningSnapshots(hosts);
}
