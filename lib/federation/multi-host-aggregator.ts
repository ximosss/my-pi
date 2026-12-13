import {
  getSshConnectionStatus,
  publicConnectionStatus,
  type PublicConnectionStatus,
} from "../connection-manager";
import { getRemoteProject, listRemoteProjects, type RemoteProjectLink } from "../remote-projects";
import {
  SshExecutionHost,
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
  readonly createHost?: (connectionId: string) => RemoteExecutionHost;
  readonly getConnectionStatus?: (connectionId: string) => PublicConnectionStatus;
}

function defaultHostFactory(
  fetcher?: RemoteFetcher,
): (connectionId: string) => RemoteExecutionHost {
  return (connectionId) => new SshExecutionHost(connectionId, fetcher);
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

  return links.map((project) => ({
    ...project,
    additionalRoots: [],
    sandbox: { mode: "off" as const, network: false as const },
    remote: true as const,
    connectionStatus: getStatus(project.connectionId),
  }));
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
  const createHost = deps.createHost ?? defaultHostFactory();
  const linksByConnection = Map.groupBy(links, (link) => link.connectionId);
  const settled = await Promise.allSettled(
    [...linksByConnection].map(([connectionId, connectionLinks]) =>
      createHost(connectionId).listLinkedSessions(connectionLinks, options),
    ),
  );
  const fulfilled = settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  return {
    sessions: fulfilled.flatMap((item) => item.sessions),
    runningSessionIds: fulfilled.flatMap((item) => item.runningSessionIds),
    completionNotificationSuppressedSessionIds: fulfilled.flatMap(
      (item) => item.completionNotificationSuppressedSessionIds,
    ),
  };
}

/**
 * Fault-isolated running-state polling snapshot across all linked remote SSH hosts.
 */
export async function collectRemoteRunningSnapshots(
  deps: MultiHostAggregatorDependencies = {},
): Promise<RemoteRunningSnapshot> {
  const links = (deps.listLinks ?? listRemoteProjects)();
  const connectionIds = [...new Set(links.map((project) => project.connectionId))];
  if (connectionIds.length === 0) {
    return { runningSessionIds: [], completionNotificationSuppressedSessionIds: [] };
  }
  const createHost = deps.createHost ?? defaultHostFactory();
  const settled = await Promise.allSettled(
    connectionIds.map((connectionId) => createHost(connectionId).getRunningSnapshot()),
  );
  const fulfilled = settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  return {
    runningSessionIds: fulfilled.flatMap((item) => item.runningSessionIds),
    completionNotificationSuppressedSessionIds: fulfilled.flatMap(
      (item) => item.completionNotificationSuppressedSessionIds,
    ),
  };
}
