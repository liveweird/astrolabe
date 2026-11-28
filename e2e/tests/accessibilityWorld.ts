// The accessibility spec's API-seeded worlds: the fixture world (a team, the plan below it, the critical chain and its other team's ghost milestone, the open-proposal
// pair) and the open-proposal world on its own. Every delete path goes to the caller's `track` the moment its row exists, so a failing seed still leaves the
// caller something to clean up; names are unique `e2e-axe-*` ones and every row is created and deleted through the API.
import type { APIRequestContext } from "@playwright/test";
import { expect, uniqueText } from "./helpers";

/** What the fixture describe's scans read. */
export interface FixtureWorld {
  teamId: number;
  teamName: string;
  programName: string;
  otherProgramName: string;
  projectId: number;
  projectName: string;
  linkedProjectId: number;
  linkedProjectName: string;
  fixtureProgramId: number;
  /** The other team's milestone on the fixture team's critical chain (`seedChain`). */
  ghostName: string;
  /** The open-proposal world (`seedProposalWorld`), for the hovered-row scan. */
  proposalTeamId: number;
  proposalTeamName: string;
}

/** POST a row; `tear` is its collection path when the row needs its own delete (a milestone, capacity period or link goes with its parent). */
async function createRow(api: APIRequestContext, track: (deletePath: string) => void, path: string, data: object, tear?: string): Promise<number> {
  const created = await api.post(path, { data });
  expect(created.status(), await created.text()).toBe(201);
  const id = ((await created.json()) as { id: number }).id;
  if (tear !== undefined) track(`${tear}/${id}`);
  return id;
}

/** The fixture world: the team, the plan below it, the chain and the proposal pair (see the spec's header for what each holds). */
export async function seedFixtureWorld(api: APIRequestContext, track: (deletePath: string) => void): Promise<FixtureWorld> {
  const create = (path: string, data: object, tear?: string) => createRow(api, track, path, data, tear);

  const teamName = uniqueText("e2e-axe-team");
  const teamId = await create("/api/v1/teams", { name: teamName }, "/api/v1/teams");
  // A capacity period with a WIP limit of 1 (and a capacity far below the load): the team page's strip then carries both warnings
  // wherever the fixture milestones overlap (the team's two milestones below sit on the same days in March), and the team's
  // delete takes the period with it.
  await create(`/api/v1/teams/${teamId}/capacity`, { effectiveFrom: "2026-02-02", mdPerWeek: 0.5, wipLimit: 1 });
  // One of each plan level so the Plan page renders a work stream, a program and a project row.
  const programName = uniqueText("e2e-axe-program");
  const personId = await create("/api/v1/people", { name: uniqueText("e2e-axe-owner") }, "/api/v1/people");
  const streamId = await create("/api/v1/work-streams", { name: uniqueText("e2e-axe-stream"), ownerPersonId: personId, startDate: "2026-01-05" }, "/api/v1/work-streams");
  const programId = await create(`/api/v1/work-streams/${streamId}/programs`, { name: programName, ownerPersonId: personId }, "/api/v1/programs");
  // A second program, so the "Move to…" dialog has a target to offer.
  const otherProgramName = uniqueText("e2e-axe-program-other");
  await create(`/api/v1/work-streams/${streamId}/programs`, { name: otherProgramName, ownerPersonId: personId }, "/api/v1/programs");
  const projectName = uniqueText("e2e-axe-project");
  const projectId = await create(`/api/v1/programs/${programId}/projects`, {
    name: projectName,
    ownerPersonId: personId,
    targetStart: "2026-02-02",
    targetEnd: "2026-03-31",
  }, "/api/v1/projects");
  // The project view's richest state: a scheduled bar (editable for the admin) running past the target end (the orange drift) and a tray row.
  const scheduledId = await create(`/api/v1/projects/${projectId}/milestones`, { name: uniqueText("e2e-axe-milestone"), teamId, estimateMd: 3 });
  await create(`/api/v1/projects/${projectId}/milestones`, { name: uniqueText("e2e-axe-tray"), teamId, estimateMd: 0.5 });
  const view = (await (await api.get(`/api/v1/views/project/${projectId}`)).json()) as { revision: number };
  const scheduled = await api.put(`/api/v1/milestones/${scheduledId}/schedule`, {
    data: { expectedRevision: view.revision, startDate: "2026-02-09", endDate: "2026-04-10" },
  });
  expect(scheduled.status(), await scheduled.text()).toBe(200);
  // A second project whose milestone ends AFTER the fixture milestone starts, and a finish-to-start link from it: the fixture project
  // then shows the dependencies in their richest state (a violated row, the red conflicts badge, a ghost row and a red arrow).
  const linkedProjectName = uniqueText("e2e-axe-linked");
  const linkedProjectId = await create(`/api/v1/programs/${programId}/projects`, { name: linkedProjectName, ownerPersonId: personId }, "/api/v1/projects");
  const linkedId = await create(`/api/v1/projects/${linkedProjectId}/milestones`, { name: uniqueText("e2e-axe-predecessor"), teamId, estimateMd: 1 });
  const linkedView = (await (await api.get(`/api/v1/views/project/${linkedProjectId}`)).json()) as { revision: number };
  const linkedScheduled = await api.put(`/api/v1/milestones/${linkedId}/schedule`, {
    data: { expectedRevision: linkedView.revision, startDate: "2026-03-02", endDate: "2026-03-06" },
  });
  expect(linkedScheduled.status(), await linkedScheduled.text()).toBe(200);
  await create(`/api/v1/projects/${projectId}/dependencies`, {
    predecessor: { kind: "MILESTONE", id: linkedId },
    successor: { kind: "MILESTONE", id: scheduledId },
    type: "FS",
    lagDays: 0,
  });
  const ghostName = await seedChain(api, { programId, personId, teamId, projectId, scheduledId }, track);
  const proposal = await seedProposalWorld(api, track);

  return {
    teamId,
    teamName,
    programName,
    otherProgramName,
    projectId,
    projectName,
    linkedProjectId,
    linkedProjectName,
    fixtureProgramId: programId,
    ghostName,
    proposalTeamId: proposal.teamId,
    proposalTeamName: proposal.teamName,
  };
}

/**
 * A chain project of two milestones back to back (c0 2026-01-26..30, c1 2026-02-02..06) and finish-to-start links c0 -> c1 -> the fixture
 * milestone (which starts the next Monday): every link holds with no spare day, so the fixture project's critical path has a driving
 * neighbour (c1, a ghost row) and a member beyond it (c0, the Critical chain list) - the violated link of the fixture stays off the path.
 * Also (1.27) a milestone of ANOTHER team that drives c0 back to back, so the fixture team's critical chain has a member of another team: on the team
 * page with the critical path on it is a dimmed ghost row. Answers that milestone's name; `track` is told each delete path the moment the row exists
 * (a project's milestones and links go with it), so a failure further down still leaves the caller something to clean up.
 */
async function seedChain(
  api: APIRequestContext,
  fixture: { programId: number; personId: number; teamId: number; projectId: number; scheduledId: number },
  track: (deletePath: string) => void,
): Promise<string> {
  async function create(path: string, data: object): Promise<number> {
    const created = await api.post(path, { data });
    expect(created.status(), await created.text()).toBe(201);
    return ((await created.json()) as { id: number }).id;
  }
  const chainProjectId = await create(`/api/v1/programs/${fixture.programId}/projects`, { name: uniqueText("e2e-axe-chain"), ownerPersonId: fixture.personId });
  track(`/api/v1/projects/${chainProjectId}`);
  const chainStart = await create(`/api/v1/projects/${chainProjectId}/milestones`, { name: uniqueText("e2e-axe-chain-a"), teamId: fixture.teamId, estimateMd: 1 });
  const chainEnd = await create(`/api/v1/projects/${chainProjectId}/milestones`, { name: uniqueText("e2e-axe-chain-b"), teamId: fixture.teamId, estimateMd: 1 });
  for (const [id, startDate, endDate] of [[chainStart, "2026-01-26", "2026-01-30"], [chainEnd, "2026-02-02", "2026-02-06"]] as const) {
    const view = (await (await api.get(`/api/v1/views/project/${chainProjectId}`)).json()) as { revision: number };
    const placed = await api.put(`/api/v1/milestones/${id}/schedule`, { data: { expectedRevision: view.revision, startDate, endDate } });
    expect(placed.status(), await placed.text()).toBe(200);
  }
  await create(`/api/v1/projects/${chainProjectId}/dependencies`, { predecessor: { kind: "MILESTONE", id: chainStart }, successor: { kind: "MILESTONE", id: chainEnd }, type: "FS", lagDays: 0 });
  await create(`/api/v1/projects/${fixture.projectId}/dependencies`, { predecessor: { kind: "MILESTONE", id: chainEnd }, successor: { kind: "MILESTONE", id: fixture.scheduledId }, type: "FS", lagDays: 0 });
  // The other team's milestone g (2026-01-19..23, the Friday before c0's Monday) and its link g -> c0, no spare day: the team and its project are tracked
  // in creation order, so the delete runs the project first and the team after it.
  const ghostTeamId = await create("/api/v1/teams", { name: uniqueText("e2e-axe-ghost-team") });
  track(`/api/v1/teams/${ghostTeamId}`);
  const ghostProjectId = await create(`/api/v1/programs/${fixture.programId}/projects`, { name: uniqueText("e2e-axe-ghost-project"), ownerPersonId: fixture.personId });
  track(`/api/v1/projects/${ghostProjectId}`);
  const ghostName = uniqueText("e2e-axe-ghost");
  const ghostId = await create(`/api/v1/projects/${ghostProjectId}/milestones`, { name: ghostName, teamId: ghostTeamId, estimateMd: 1 });
  const ghostView = (await (await api.get(`/api/v1/views/project/${ghostProjectId}`)).json()) as { revision: number };
  const ghostPlaced = await api.put(`/api/v1/milestones/${ghostId}/schedule`, { data: { expectedRevision: ghostView.revision, startDate: "2026-01-19", endDate: "2026-01-23" } });
  expect(ghostPlaced.status(), await ghostPlaced.text()).toBe(200);
  await create(`/api/v1/projects/${chainProjectId}/dependencies`, { predecessor: { kind: "MILESTONE", id: ghostId }, successor: { kind: "MILESTONE", id: chainStart }, type: "FS", lagDays: 0 });
  return ghostName;
}

/** The open-proposal world (below): both teams, the plan and the links; every delete path is handed to `track` the moment its row exists. */
export async function seedProposalWorld(api: APIRequestContext, track: (deletePath: string) => void): Promise<{ teamId: number; teamName: string; programId: number }> {
  const create = (path: string, data: object, tear?: string) => createRow(api, track, path, data, tear);

  async function schedule(milestoneId: number, ofTeamId: number, startDate: string, endDate: string): Promise<void> {
    const view = (await (await api.get(`/api/v1/views/team/${ofTeamId}`)).json()) as { revision: number };
    const written = await api.put(`/api/v1/milestones/${milestoneId}/schedule`, { data: { expectedRevision: view.revision, startDate, endDate } });
    expect(written.status(), await written.text()).toBe(200);
  }

  const teamName = uniqueText("e2e-axe-prop-team");
  const teamId = await create("/api/v1/teams", { name: teamName }, "/api/v1/teams");
  const otherTeamId = await create("/api/v1/teams", { name: uniqueText("e2e-axe-prop-other") }, "/api/v1/teams");
  await create(`/api/v1/teams/${teamId}/capacity`, { effectiveFrom: "2042-01-06", mdPerWeek: 10, wipLimit: 2 });
  const personId = await create("/api/v1/people", { name: uniqueText("e2e-axe-prop-owner") }, "/api/v1/people");
  const streamId = await create("/api/v1/work-streams", { name: uniqueText("e2e-axe-prop-stream"), ownerPersonId: personId, startDate: "2026-01-05" }, "/api/v1/work-streams");
  const programId = await create(`/api/v1/work-streams/${streamId}/programs`, { name: uniqueText("e2e-axe-prop-program"), ownerPersonId: personId }, "/api/v1/programs");
  const projectId = await create(`/api/v1/programs/${programId}/projects`, { name: uniqueText("e2e-axe-prop-project"), ownerPersonId: personId }, "/api/v1/projects");
  const milestone = (label: string, owningTeamId: number, estimateMd: number) =>
    create(`/api/v1/projects/${projectId}/milestones`, { name: uniqueText(`e2e-axe-prop-${label}`), teamId: owningTeamId, estimateMd });
  const p1 = await milestone("p1", teamId, 6);
  const p2 = await milestone("p2", teamId, 2);
  const w = await milestone("w", otherTeamId, 1);
  const x = await milestone("x", otherTeamId, 1);
  await schedule(p2, teamId, "2042-03-03", "2042-03-04");
  await schedule(w, otherTeamId, "2042-01-12", "2042-01-13");
  await schedule(x, otherTeamId, "2042-03-10", "2042-03-11");
  for (const [from, to] of [[p1, w], [x, p2]]) {
    await create(`/api/v1/projects/${projectId}/dependencies`, {
      predecessor: { kind: "MILESTONE", id: from },
      successor: { kind: "MILESTONE", id: to },
      type: "FS",
      lagDays: 0,
    });
  }
  return { teamId, teamName, programId };
}
