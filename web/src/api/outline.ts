// Project outline API (2.1.0) — a project's breakdown tree whose leaves are estimated and assigned to a list of milestones (`/projects/{id}/outline`). Everyone
// signed in reads; the owner chain or ADMIN edits and applies (`can`). Thin wrapper: transport (authedFetch/ApiError) in ./http, types from ./schema.

import type { QueryClient } from "@tanstack/react-query";
import { ApiError, buildQuery, jsonRequest } from "./http";
import type { components } from "./schema";
import { PROBLEM_TYPE } from "./problemTypes";

type Schemas = components["schemas"];

export type ProjectOutline = Schemas["ProjectOutline"];
export type OutlineNode = Schemas["OutlineNodeDoc"];
export type OutlineEntry = Schemas["OutlineEntry"];
export type OutlineMilestone = Schemas["OutlineMilestone"];
export type OutlineBlocker = Schemas["OutlineBlocker"];
export type OutlinePreview = Schemas["OutlinePreview"];
export type OutlineSaveRequest = Schemas["OutlineSaveRequest"];
export type OutlineApplyResponse = Schemas["OutlineApplyResponse"];
export type OutlineVersionSummary = Schemas["OutlineVersionSummary"];
export type OutlineVersionPage = Schemas["OutlineVersionPage"];
export type OutlineVersion = Schemas["OutlineVersion"];
export type OutlineAppliedEntry = Schemas["OutlineAppliedEntry"];
export type OutlineFigures = Schemas["OutlineFigures"];
export type OutlineChanges = Schemas["OutlineChanges"];
export type OutlineNodeChange = Schemas["OutlineNodeChange"];
export type OutlineEntryChange = Schemas["OutlineEntryChange"];

/** The query key of one project's outline, under the plan prefix so every plan write refreshes a mounted outline. */
export const outlineKey = (projectId: number) => ["plan", "outline", projectId] as const;

/** A project's outline: the saved draft, the list with what it points at, the milestones it does not name and the server's verdict (`preview`). */
export const getProjectOutline = (projectId: number): Promise<ProjectOutline> => jsonRequest<ProjectOutline>(`/api/v1/projects/${projectId}/outline`);

/** The outline read from the server NOW (never from the cache), and cached under `outlineKey` for the page. */
export const fetchFreshOutline = (queryClient: QueryClient, projectId: number): Promise<ProjectOutline> =>
  queryClient.fetchQuery({ queryKey: outlineKey(projectId), queryFn: () => getProjectOutline(projectId), staleTime: 0 });

/** Replaces the whole draft (`expectedRevision` = the revision the client's document was read or last saved at); answers the new revision. A 409 is a stale draft. */
export const putProjectOutline = (projectId: number, body: OutlineSaveRequest): Promise<Schemas["OutlineSaveResponse"]> =>
  jsonRequest<Schemas["OutlineSaveResponse"]>(`/api/v1/projects/${projectId}/outline`, { method: "PUT", body: JSON.stringify(body) });

/** The query key of a project's versions page, and of one frozen version and its changes: all under the plan prefix, so a plan write refreshes them. */
export const outlineVersionsKey = (projectId: number, page: number, pageSize: number) => ["plan", "outline-versions", projectId, page, pageSize] as const;
export const outlineVersionKey = (versionId: number) => ["plan", "outline-version", versionId] as const;
export const outlineChangesKey = (versionId: number) => ["plan", "outline-changes", versionId] as const;

/**
 * Applies the saved draft: `expectedRevision` is the revision the page read and `previewHash` the `preview.hash` the user confirmed. One plan write: milestones are
 * created and updated (never deleted, never rescheduled) and a version is frozen. A 409 is one of three (`outlineApplyConflict`).
 */
export const applyProjectOutline = (projectId: number, body: Schemas["OutlineApplyRequest"]): Promise<OutlineApplyResponse> =>
  jsonRequest<OutlineApplyResponse>(`/api/v1/projects/${projectId}/outline/apply`, { method: "POST", body: JSON.stringify(body) });

/** A project's versions, newest first. */
export const listOutlineVersions = (projectId: number, page: number, pageSize: number): Promise<OutlineVersionPage> =>
  jsonRequest<OutlineVersionPage>(`/api/v1/projects/${projectId}/outline/versions?${buildQuery({ page, pageSize, sort: "-number" })}`);

/** One frozen version: the list and tree as applied and what the apply did. */
export const getOutlineVersion = (versionId: number): Promise<OutlineVersion> => jsonRequest<OutlineVersion>(`/api/v1/outline-versions/${versionId}`);

/** A version against the project's current draft, by key. */
export const getOutlineVersionChanges = (versionId: number): Promise<OutlineChanges> => jsonRequest<OutlineChanges>(`/api/v1/outline-versions/${versionId}/changes`);

/** Why an apply was refused with a 409: the draft moved, the plan no longer matches the confirmed preview, or the draft has blockers. */
export type OutlineApplyConflict = "stale-revision" | "stale-preview" | "not-ready";

const CONFLICT_TYPES: Record<string, OutlineApplyConflict> = {
  [PROBLEM_TYPE.staleRevision]: "stale-revision",
  [PROBLEM_TYPE.staleOutlinePreview]: "stale-preview",
  [PROBLEM_TYPE.outlineNotReady]: "not-ready",
};

/** The kind of 409 an apply answered, or null for any other failure (including a 409 of another type). */
export function outlineApplyConflict(err: unknown): OutlineApplyConflict | null {
  return err instanceof ApiError && err.status === 409 && err.type !== undefined ? (CONFLICT_TYPES[err.type] ?? null) : null;
}
