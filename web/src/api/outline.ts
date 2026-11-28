// Project outline API (2.1.0) — a project's breakdown tree whose leaves are estimated and assigned to a list of milestones (`/projects/{id}/outline`). Everyone
// signed in reads; the owner chain or ADMIN edits and applies (`can`). Thin wrapper: transport (authedFetch/ApiError) in ./http, types from ./schema.

import { jsonRequest } from "./http";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type ProjectOutline = Schemas["ProjectOutline"];
export type OutlineNode = Schemas["OutlineNodeDoc"];
export type OutlineEntry = Schemas["OutlineEntry"];
export type OutlineMilestone = Schemas["OutlineMilestone"];
export type OutlineBlocker = Schemas["OutlineBlocker"];
export type OutlinePreview = Schemas["OutlinePreview"];
export type OutlineSaveRequest = Schemas["OutlineSaveRequest"];

/** The query key of one project's outline, under the plan prefix so every plan write refreshes a mounted outline. */
export const outlineKey = (projectId: number) => ["plan", "outline", projectId] as const;

/** A project's outline: the saved draft, the list with what it points at, the milestones it does not name and the server's verdict (`preview`). */
export const getProjectOutline = (projectId: number): Promise<ProjectOutline> => jsonRequest<ProjectOutline>(`/api/v1/projects/${projectId}/outline`);

/** Replaces the whole draft (`expectedRevision` = the revision the client's document was read or last saved at); answers the new revision. A 409 is a stale draft. */
export const putProjectOutline = (projectId: number, body: OutlineSaveRequest): Promise<Schemas["OutlineSaveResponse"]> =>
  jsonRequest<Schemas["OutlineSaveResponse"]>(`/api/v1/projects/${projectId}/outline`, { method: "PUT", body: JSON.stringify(body) });
