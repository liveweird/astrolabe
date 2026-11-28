import { projectPath } from "./planLinks";

/** The ONE place a project's outline page is spelled out (`/projects/:id/outline`) — never hand-assemble the URL. */
export const outlinePath = (projectId: number) => `${projectPath(projectId)}/outline`;
