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

/** The query key of one project's outline, under the plan prefix so every plan write refreshes a mounted outline. */
export const outlineKey = (projectId: number) => ["plan", "outline", projectId] as const;

/** A project's outline: the saved draft, the list with what it points at, the milestones it does not name and the server's verdict (`preview`). */
export const getProjectOutline = (projectId: number): Promise<ProjectOutline> => jsonRequest<ProjectOutline>(`/api/v1/projects/${projectId}/outline`);
