import { getKernel } from "./kernel";
import { TranscriptMetaCodec } from "./storage";
import type { SessionEntry } from "./types";
import { isProjectId } from "./projects";

export const PROJECT_MEMBERSHIP_TYPE = "my-pi:project-membership";

export interface SessionProjectMembership {
  projectId: string | null;
  explicit: boolean;
}

type SessionManagerWithCustomEntries = {
  appendCustomEntry(customType: string, data?: unknown): unknown;
};

const projectMembershipCodec = new TranscriptMetaCodec<string | null>({
  customType: PROJECT_MEMBERSHIP_TYPE,
  version: 1,
  parse: (data) =>
    data.projectId === null || isProjectId(data.projectId)
      ? (data.projectId as string | null)
      : undefined,
  serialize: (projectId) => ({ version: 1, projectId }),
});

export function readSessionProjectMembership(
  entries: readonly Pick<SessionEntry, "type">[] | readonly Record<string, unknown>[],
): SessionProjectMembership {
  const projectId = projectMembershipCodec.read(entries);
  return projectId === undefined
    ? { projectId: null, explicit: false }
    : { projectId, explicit: true };
}

export function appendSessionProjectMembership(
  manager: SessionManagerWithCustomEntries,
  projectId: string | null,
): void {
  if (projectId !== null && !isProjectId(projectId)) throw new Error("Invalid project id");
  projectMembershipCodec.append(manager, projectId);
}

export function registerSessionProjectKernelPort(): void {
  getKernel().registerProjectRegistry({
    readSessionProjectMembership: (entries) =>
      readSessionProjectMembership(entries as readonly Record<string, unknown>[]),
  });
}

registerSessionProjectKernelPort();
