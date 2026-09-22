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

export function readSessionProjectMembership(
  entries: readonly Pick<SessionEntry, "type">[] | readonly Record<string, unknown>[],
): SessionProjectMembership {
  let result: SessionProjectMembership = { projectId: null, explicit: false };
  for (const entry of entries) {
    const raw = entry as Record<string, unknown>;
    if (raw.type !== "custom" || raw.customType !== PROJECT_MEMBERSHIP_TYPE) continue;
    const data = raw.data;
    if (!data || typeof data !== "object" || Array.isArray(data)) continue;
    const value = data as Record<string, unknown>;
    if (value.version !== 1 || (value.projectId !== null && !isProjectId(value.projectId))) continue;
    result = { projectId: value.projectId as string | null, explicit: true };
  }
  return result;
}

export function appendSessionProjectMembership(
  manager: SessionManagerWithCustomEntries,
  projectId: string | null,
): void {
  if (projectId !== null && !isProjectId(projectId)) throw new Error("Invalid project id");
  manager.appendCustomEntry(PROJECT_MEMBERSHIP_TYPE, { version: 1, projectId });
}
