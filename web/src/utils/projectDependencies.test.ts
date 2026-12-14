import { describe, expect, test } from "vitest";
import type { DependencyEndpoint, ProjectDependency } from "../api/dependencies";
import type { ProjectView, UpstreamEntity } from "../api/milestones";
import type { TeamChainMember, TeamCriticalChain } from "../api/teams";
import { ghostRowId } from "./dependencyArrows";
import {
  arrowSpecs,
  chainEntries,
  conflictCount,
  conflictsByBar,
  ghostRows,
  linksOfMilestone,
  projectRowId,
  summaryCritical,
  summaryRowNeeded,
  upstreamIndex,
  upstreamOf,
} from "./projectDependencies";

const PROJECT_ID = 7;

const endpoint = (over: Partial<DependencyEndpoint> = {}): DependencyEndpoint => ({
  kind: "MILESTONE",
  id: 1,
  name: "Design",
  projectId: PROJECT_ID,
  projectName: "Invoices",
  teamId: 3,
  teamName: "Backend",
  startDate: "2027-02-01",
  endDate: "2027-02-05",
  ...over,
});

const ownProject = endpoint({ kind: "PROJECT", id: PROJECT_ID, name: "Invoices", teamId: null, teamName: null });
const foreign = (id: number, over: Partial<DependencyEndpoint> = {}) => endpoint({ id, name: `Other ${id}`, projectId: 99, projectName: "Elsewhere", ...over });

const link = (id: number, predecessor: DependencyEndpoint, successor: DependencyEndpoint, over: Partial<ProjectDependency> = {}): ProjectDependency => ({
  id,
  predecessor,
  successor,
  type: "FS",
  lagDays: 0,
  check: { status: "OK", shortfallDays: null, slackDays: 0, requiredDate: "2027-02-08", actualDate: "2027-02-08" },
  critical: false,
  can: { edit: true, delete: true },
  ...over,
});

const violated = { status: "VIOLATED", shortfallDays: 3, slackDays: -3, requiredDate: "2027-02-08", actualDate: "2027-02-03" } as const;

const NO_CHAIN: TeamCriticalChain = { members: [], links: [], truncated: false };

const viewWith = (dependencies: ProjectDependency[], upstream: UpstreamEntity[] = [], criticalChain: TeamCriticalChain = NO_CHAIN) =>
  ({ project: { id: PROJECT_ID }, dependencies, criticalPath: { upstream, upstreamTruncated: false }, criticalChain }) as ProjectView;

const entry = (kind: UpstreamEntity["kind"], id: number, over: Partial<UpstreamEntity> = {}): UpstreamEntity => ({
  kind,
  id,
  name: `Entity ${id}`,
  projectId: 99,
  projectName: "Elsewhere",
  startDate: "2027-01-04",
  endDate: "2027-01-08",
  slackDays: 0,
  critical: true,
  hops: 1,
  ...over,
});

describe("ghostRows off: the direct neighbours", () => {
  test("keeps the distinct external ends that have dates, sorted by start, end, name", () => {
    const late = foreign(2, { startDate: "2027-03-01", endDate: "2027-03-05" });
    const early = foreign(3, { name: "alpha", startDate: "2027-01-04", endDate: "2027-01-08" });
    const sameDayLongerFirst = foreign(5, { startDate: "2027-01-04", endDate: "2027-01-06", name: "zulu" });
    const unscheduled = foreign(4, { startDate: null, endDate: null });
    const otherProject = endpoint({ kind: "PROJECT", id: 55, name: "Other project", projectId: 55, projectName: "Other project", teamId: null, teamName: null });
    const view = viewWith([
      link(1, late, endpoint({ id: 10 })),
      link(2, early, endpoint({ id: 10 })),
      link(3, late, endpoint({ id: 11 })),
      link(4, unscheduled, endpoint({ id: 11 })),
      link(5, endpoint({ id: 11 }), otherProject),
      link(6, sameDayLongerFirst, endpoint({ id: 11 })),
    ]);
    // Jan 4-6, Jan 4-8, the other project's Feb span, then March; the unscheduled end and the repeats are gone.
    expect(ghostRows(view, false).endpoints.map((e) => ghostRowId(e))).toEqual(["ghost:m:5", "ghost:m:3", "ghost:p:55", "ghost:m:2"]);
  });

  test("an own milestone or the own project is never a ghost", () => {
    expect(ghostRows(viewWith([link(1, endpoint({ id: 1 }), ownProject)]), false).endpoints).toEqual([]);
  });
});

describe("summaryRowNeeded", () => {
  test("only while the project itself is an end of some link", () => {
    expect(summaryRowNeeded(viewWith([]))).toBe(false);
    expect(summaryRowNeeded(viewWith([link(1, foreign(2), endpoint({ id: 1 }))]))).toBe(false);
    expect(summaryRowNeeded(viewWith([link(1, foreign(2), ownProject)]))).toBe(true);
    expect(summaryRowNeeded(viewWith([link(1, ownProject, foreign(2))]))).toBe(true);
    // another project's span is a ghost, not this project's summary
    expect(summaryRowNeeded(viewWith([link(1, endpoint({ kind: "PROJECT", id: 55, projectId: 55 }), endpoint({ id: 1 }))]))).toBe(false);
  });
});

describe("conflicts", () => {
  const view = viewWith([
    link(1, foreign(2), endpoint({ id: 1 }), { check: violated }),
    link(2, endpoint({ id: 1 }), endpoint({ id: 4 }), { check: violated }),
    link(3, foreign(2), ownProject, { check: violated }),
    link(4, foreign(3), endpoint({ id: 4 })),
    link(5, foreign(3), endpoint({ id: 9 }), { check: { status: "UNSCHEDULED", shortfallDays: null, slackDays: null, requiredDate: null, actualDate: null } }),
  ]);

  test("conflictCount counts the violated links only", () => {
    expect(conflictCount(view)).toBe(3);
    expect(conflictCount(viewWith([]))).toBe(0);
  });

  test("conflictsByBar counts a violated link on each of its own ends; ghosts have none", () => {
    expect(conflictsByBar(view)).toEqual(
      new Map<string | number, number>([
        [1, 2],
        [4, 1],
        [projectRowId(PROJECT_ID), 1],
      ]),
    );
  });

  test("linksOfMilestone counts every link on either end of a milestone", () => {
    expect(linksOfMilestone(view, 1)).toBe(2);
    expect(linksOfMilestone(view, 4)).toBe(2);
    expect(linksOfMilestone(view, 123)).toBe(0);
  });
});

describe("arrowSpecs", () => {
  test("joins the edges of each type: FS end→start, SS start→start, FF end→end, SF start→end", () => {
    const edges = (type: ProjectDependency["type"]) => {
      const [arrow] = arrowSpecs(viewWith([link(1, foreign(2), endpoint({ id: 1 }), { type })]));
      return [arrow.from.kind, arrow.to.kind];
    };
    expect(edges("FS")).toEqual(["END", "START"]);
    expect(edges("SS")).toEqual(["START", "START"]);
    expect(edges("FF")).toEqual(["END", "END"]);
    expect(edges("SF")).toEqual(["START", "END"]);
  });

  test("addresses rows: an own milestone by its id, a ghost and the summary by their synthetic ids; violated and label follow the link", () => {
    const [toMilestone, toProject] = arrowSpecs(
      viewWith([link(1, foreign(2), endpoint({ id: 1 }), { check: violated }), link(2, endpoint({ id: 1, name: "Design" }), ownProject, { type: "FF" })]),
    );
    expect(toMilestone).toEqual({
      id: 1,
      from: { row: "ghost:m:2", bar: "ghost:m:2", kind: "END" },
      to: { row: 1, bar: 1, kind: "START" },
      violated: true,
      label: "Other 2 → Design, FS",
    });
    expect(toProject.to).toEqual({ row: "project:7", bar: "project:7", kind: "END" });
    expect(toProject.violated).toBe(false);
  });

  test("an UNSCHEDULED link has no arrow", () => {
    const view = viewWith([link(1, foreign(2), endpoint({ id: 1 }), { check: { status: "UNSCHEDULED", shortfallDays: null, slackDays: null, requiredDate: null, actualDate: null } })]);
    expect(arrowSpecs(view)).toEqual([]);
  });
});

describe("the critical path", () => {
  test("arrowSpecs flags the critical links only when asked; a link the server did not mark is never flagged", () => {
    const view = viewWith([link(1, foreign(2), endpoint({ id: 1 }), { critical: true }), link(2, endpoint({ id: 1 }), endpoint({ id: 4 }))]);
    expect(arrowSpecs(view).map((spec) => spec.critical)).toEqual([undefined, undefined]);
    expect(arrowSpecs(view, true).map((spec) => spec.critical)).toEqual([true, undefined]);
  });

  test("upstreamOf finds an entity by kind AND id (a milestone and a project may share an id) and answers undefined for the unconnected", () => {
    const index = upstreamIndex(viewWith([], [entry("MILESTONE", 5, { slackDays: 3, critical: false }), entry("PROJECT", 5)]));
    expect(upstreamOf(index, foreign(5))?.slackDays).toBe(3);
    expect(upstreamOf(index, endpoint({ kind: "PROJECT", id: 5, projectId: 5 }))?.critical).toBe(true);
    expect(upstreamOf(index, foreign(6))).toBeUndefined();
  });

  test("summaryCritical: a critical link ending on the project itself, and nothing else", () => {
    expect(summaryCritical(viewWith([link(1, foreign(2), ownProject, { critical: true })]))).toBe(true);
    expect(summaryCritical(viewWith([link(1, foreign(2), ownProject)]))).toBe(false);
    expect(summaryCritical(viewWith([link(1, foreign(2), endpoint({ id: 1 }), { critical: true })]))).toBe(false);
  });

  test("chainEntries drops the ghost-row ends by kind + id, never by hops, and keeps the server's order in two groups", () => {
    // Foreign milestone 2 is a ghost row; its project's other milestone (hops 1 as well: containment is free) is NOT a ghost row and stays listed.
    const view = viewWith(
      [link(1, foreign(2), endpoint({ id: 1 }), { critical: true })],
      [
        entry("MILESTONE", 2),
        entry("MILESTONE", 3, { hops: 1 }),
        entry("MILESTONE", 8, { hops: 2 }),
        entry("MILESTONE", 9, { slackDays: 2, critical: false }),
        entry("MILESTONE", 10, { slackDays: 5, critical: false, hops: 1 }),
      ],
    );
    const { onChain, withSlack } = chainEntries(view);
    expect(onChain.map((e) => e.id)).toEqual([3, 8]);
    expect(withSlack.map((e) => e.id)).toEqual([9, 10]);
  });

  test("a ghost PROJECT end hides the project entry only, not a milestone with the same id", () => {
    const otherProject = endpoint({ kind: "PROJECT", id: 55, name: "P55", projectId: 55, projectName: "P55", teamId: null, teamName: null });
    const view = viewWith([link(1, otherProject, endpoint({ id: 1 }))], [entry("PROJECT", 55), entry("MILESTONE", 55)]);
    expect(chainEntries(view).onChain.map((e) => e.kind)).toEqual(["MILESTONE"]);
  });
});

// ---- the whole critical chain as ghost rows (2.4.0) ----

const member = (kind: TeamChainMember["kind"], id: number, over: Partial<TeamChainMember> = {}): TeamChainMember => ({
  kind,
  id,
  name: `Member ${id}`,
  projectId: kind === "PROJECT" ? id : 99,
  projectName: "Elsewhere",
  teamId: kind === "PROJECT" ? null : 3,
  teamName: kind === "PROJECT" ? null : "Backend",
  startDate: "2027-01-04",
  endDate: "2027-01-08",
  hops: 1,
  chainOf: [PROJECT_ID],
  ...over,
});

const chainOf = (members: TeamChainMember[], links: TeamCriticalChain["links"] = []): TeamCriticalChain => ({ members, links, truncated: false });
const ids = (view: ProjectView, chain: boolean) => ghostRows(view, chain).endpoints.map(ghostRowId);

describe("ghostRows", () => {
  const near = link(1, foreign(2, { startDate: "2027-02-01", endDate: "2027-02-05" }), endpoint({ id: 1 }));

  test("off: exactly the direct neighbours, whatever the view's chain holds", () => {
    const view = viewWith([near], [], chainOf([member("MILESTONE", 8)]));
    expect(ids(view, false)).toEqual(["ghost:m:2"]);
    expect(ghostRows(view, false).rowOf(member("MILESTONE", 8))).toBeNull();
    expect(arrowSpecs(view)).toHaveLength(1);
  });

  test("on: the neighbours plus every member in ONE group by start, end, name; a member that is a neighbour keeps one row", () => {
    const view = viewWith(
      [near],
      [],
      chainOf([member("MILESTONE", 2, { startDate: "2027-02-01", endDate: "2027-02-05" }), member("MILESTONE", 8, { name: "later", startDate: "2027-03-01", endDate: "2027-03-05" }), member("MILESTONE", 9, { name: "Zeta" }), member("MILESTONE", 7, { name: "alpha" })]),
    );
    expect(ids(view, true)).toEqual(["ghost:m:7", "ghost:m:9", "ghost:m:2", "ghost:m:8"]);
  });

  test("a member of the page's own project (a milestone of it, or the project itself) is never a ghost row, and resolves to none", () => {
    const view = viewWith([near], [], chainOf([member("MILESTONE", 8, { projectId: PROJECT_ID }), member("PROJECT", PROJECT_ID), member("MILESTONE", 9)]));
    const rows = ghostRows(view, true);
    expect(rows.endpoints.map(ghostRowId)).toEqual(["ghost:m:9", "ghost:m:2"]);
    expect(rows.rowOf({ kind: "MILESTONE", id: 8 })).toBeNull();
    expect(rows.rowOf({ kind: "PROJECT", id: PROJECT_ID })).toBeNull();
  });

  test("a project a link names and the milestone that spans the same days are ONE row: the project's, and a link on either lands on it", () => {
    const view = viewWith([], [], chainOf([member("MILESTONE", 5, { projectId: 60, startDate: "2027-01-04", endDate: "2027-01-08" }), member("PROJECT", 60, { startDate: "2027-01-04", endDate: "2027-01-08" })]));
    const rows = ghostRows(view, true);
    expect(rows.endpoints.map(ghostRowId)).toEqual(["ghost:p:60"]);
    expect(rows.rowOf({ kind: "MILESTONE", id: 5 })).toBe("ghost:p:60");
    expect(rows.rowOf({ kind: "PROJECT", id: 60 })).toBe("ghost:p:60");
    expect(rows.rowOf({ kind: "MILESTONE", id: 6 })).toBeNull();
  });

  test("the project's milestone on other days is a row of its own, and two milestones on the same days with no project are two rows", () => {
    const view = viewWith(
      [],
      [],
      chainOf([
        member("PROJECT", 60, { startDate: "2027-01-04", endDate: "2027-01-15" }),
        member("MILESTONE", 5, { projectId: 60, startDate: "2027-01-11", endDate: "2027-01-15" }),
        member("MILESTONE", 6, { projectId: 61 }),
        member("MILESTONE", 7, { projectId: 61 }),
      ]),
    );
    expect(ids(view, true).sort()).toEqual(["ghost:m:5", "ghost:m:6", "ghost:m:7", "ghost:p:60"]);
  });

  test("a row that exists with the toggle off never goes away: the neighbour milestone hosts the project member, the neighbour project hosts the milestones", () => {
    const neighbourMilestone = link(1, foreign(5, { projectId: 60, startDate: "2027-01-04", endDate: "2027-01-08" }), endpoint({ id: 1 }));
    const projectMember = member("PROJECT", 60);
    const withMilestone = ghostRows(viewWith([neighbourMilestone], [], chainOf([projectMember])), true);
    expect(withMilestone.endpoints.map(ghostRowId)).toEqual(["ghost:m:5"]);
    expect(withMilestone.rowOf(projectMember)).toBe("ghost:m:5");

    const neighbourProject = link(2, endpoint({ kind: "PROJECT", id: 60, name: "P60", projectId: 60, teamId: null, teamName: null, startDate: "2027-01-04", endDate: "2027-01-08" }), endpoint({ id: 1 }));
    const withProject = ghostRows(viewWith([neighbourProject], [], chainOf([member("MILESTONE", 5, { projectId: 60 })])), true);
    expect(withProject.endpoints.map(ghostRowId)).toEqual(["ghost:p:60"]);
    expect(withProject.rowOf({ kind: "MILESTONE", id: 5 })).toBe("ghost:p:60");
  });

  test("the chain's links are critical arrows between the rows (a link on the merged row is dropped), after the neighbours' arrows; off adds none", () => {
    const links: TeamCriticalChain["links"] = [
      { id: 301, predecessor: { kind: "MILESTONE", id: 8 }, successor: { kind: "MILESTONE", id: 2 }, type: "FS", lagDays: 0 },
      { id: 302, predecessor: { kind: "PROJECT", id: 60 }, successor: { kind: "MILESTONE", id: 5 }, type: "FS", lagDays: 0 },
    ];
    const view = viewWith(
      [link(1, foreign(2, { startDate: "2027-02-01", endDate: "2027-02-05" }), endpoint({ id: 1 }), { critical: true })],
      [],
      chainOf([member("MILESTONE", 2, { startDate: "2027-02-01", endDate: "2027-02-05" }), member("MILESTONE", 8), member("PROJECT", 60), member("MILESTONE", 5, { projectId: 60 })], links),
    );
    const specs = arrowSpecs(view, true);
    expect(specs.map((spec) => [spec.id, spec.from.row, spec.to.row, spec.critical])).toEqual([
      [1, "ghost:m:2", 1, true],
      [301, "ghost:m:8", "ghost:m:2", true],
    ]);
    expect(arrowSpecs(view, false).map((spec) => spec.id)).toEqual([1]);
  });

  test("chainEntries lists only the critical members the timeline does not draw (the ones past the chain's cap), and the slack list is unchanged", () => {
    const view = viewWith(
      [],
      [entry("MILESTONE", 8), entry("MILESTONE", 9), entry("PROJECT", 60), entry("MILESTONE", 5, { projectId: 60 }), entry("MILESTONE", 10, { slackDays: 3, critical: false })],
      { ...chainOf([member("MILESTONE", 8), member("PROJECT", 60), member("MILESTONE", 5, { projectId: 60 })]), truncated: true },
    );
    const { onChain, withSlack } = chainEntries(view);
    expect(onChain.map((e) => e.id)).toEqual([9]);
    expect(withSlack.map((e) => e.id)).toEqual([10]);
  });
});

// ---- the way toward a driven project's end (2.9.0) ----

describe("ghostRows and arrowSpecs with the driven chain", () => {
  // The project's milestone 1 drives the end of Eta (project 31). The first step, foreign milestone 2, is a direct neighbour through the dependencies[] row 1, which lies on the way
  // (dependencyIds) although its own `critical` is false; the next steps, milestone 8 and the project Eta itself, are named by no dependencies[] row.
  const first = foreign(2, { startDate: "2027-02-01", endDate: "2027-02-05" });
  const toFirst = link(1, endpoint({ id: 1 }), first);
  const step = member("MILESTONE", 8, { startDate: "2027-02-08", endDate: "2027-02-12", chainOf: [31] });
  const eta = member("PROJECT", 31, { startDate: "2027-02-15", endDate: "2027-02-19", chainOf: [31] });
  const firstMember = member("MILESTONE", 2, { startDate: "2027-02-01", endDate: "2027-02-05", chainOf: [31] });
  const ways = (over: Partial<NonNullable<TeamCriticalChain["drivenChain"]>> = {}): TeamCriticalChain => ({
    ...chainOf([]),
    drivenProjects: [{ projectId: 31, projectName: "Eta", milestoneIds: [1] }],
    drivenChain: {
      members: [firstMember, step, eta],
      links: [
        { id: 401, predecessor: { kind: "MILESTONE", id: 2 }, successor: { kind: "MILESTONE", id: 8 }, type: "FS", lagDays: 0 },
        { id: 402, predecessor: { kind: "MILESTONE", id: 8 }, successor: { kind: "PROJECT", id: 31 }, type: "FS", lagDays: 0 },
      ],
      dependencyIds: [1],
      truncated: false,
      ...over,
    },
  });

  test("on: the later steps become rows after the neighbour, one per kind + id (the neighbour is not doubled); off, the rows are the neighbours' alone", () => {
    const view = viewWith([toFirst], [], ways());
    expect(ids(view, true)).toEqual(["ghost:m:2", "ghost:m:8", "ghost:p:31"]);
    expect(ids(view, false)).toEqual(["ghost:m:2"]);
  });

  test("every link of the way is a critical arrow, the dependencies[] row named in dependencyIds too; a row not named stays gray, and off flags none", () => {
    const view = viewWith([toFirst], [], ways());
    expect(arrowSpecs(view, true).map((spec) => [spec.id, spec.critical])).toEqual([
      [1, true],
      [401, true],
      [402, true],
    ]);
    expect(arrowSpecs(viewWith([toFirst], [], ways({ dependencyIds: [] })), true).map((spec) => [spec.id, spec.critical])).toEqual([
      [1, undefined],
      [401, true],
      [402, true],
    ]);
    expect(arrowSpecs(view, false).map((spec) => spec.critical)).toEqual([undefined]);
  });

  test("a member that is also on the chain block is one row and one arrow", () => {
    const both: TeamCriticalChain = { ...ways(), members: [step], links: [{ id: 402, predecessor: { kind: "MILESTONE", id: 8 }, successor: { kind: "PROJECT", id: 31 }, type: "FS", lagDays: 0 }] };
    const view = viewWith([toFirst], [], both);
    expect(ids(view, true)).toEqual(["ghost:m:2", "ghost:m:8", "ghost:p:31"]);
    expect(arrowSpecs(view, true).filter((spec) => spec.id === 402)).toHaveLength(1);
  });

  test("chainEntries counts the way's rows as drawn: the upstream entries they stand for are not listed twice", () => {
    const view = viewWith([toFirst], [entry("MILESTONE", 8, { slackDays: 2, critical: false }), entry("MILESTONE", 10, { slackDays: 3, critical: false })], ways());
    expect(chainEntries(view).withSlack.map((e) => e.id)).toEqual([10]);
  });
});
