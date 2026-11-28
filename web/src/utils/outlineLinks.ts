import { projectPath } from "./planLinks";

/** The ONE place a project's outline page is spelled out (`/projects/:id/outline`) — never hand-assemble the URL. */
export const outlinePath = (projectId: number) => `${projectPath(projectId)}/outline`;

/** The ONE place a frozen version's page is spelled out (`/projects/:id/outline/versions/:versionId`). */
export const outlineVersionPath = (projectId: number, versionId: number) => `${outlinePath(projectId)}/versions/${versionId}`;
