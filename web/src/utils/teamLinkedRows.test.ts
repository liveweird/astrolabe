import { describe, expect, test } from "vitest";
import type { DependencyEndpoint, ProjectDependency } from "../api/dependencies";
import type { TeamChainMember, TeamView } from "../api/teams";
import { arrowSpecsFor, ghostRowId } from "./dependencyArrows";
import { ghostGroup, linkedDays, linkedEnds } from "./teamLinkedRows";

// The team page's "Linked work" rows (`.claude/docs/timeline-links.md` "The team page's linked rows"): the far ends of the team's drawable links, once each, in both directions,
// the chain's members left to the chain, one group in one order.

const TEAM = 1;

const own = (id: number, over: Partial<DependencyEndpoint> = {}): DependencyEndpoint => ({
  kind: "MILESTONE",
  id,
  name: `own${id}`,
  projectId: 7,
  projectName: "Invoices",
  teamId: TEAM,
  teamName: "Payments",
  startDate: "2027-03-01",
  endDate: "2027-03-05",
  ...over,
});

const other = (id: number, over: Partial<DependencyEndpoint> = {}): DependencyEndpoint => ({
  kind: "MILESTONE",
  id,
  name: `far${id}`,
  projectId: 70,
  projectName: "Alpha",
  teamId: 9,
  teamName: "Platform",
  startDate: "2027-02-01",
  endDate: "2027-02-05",
  ...over,
});

const whole = (id: number, over: Partial<DependencyEndpoint> = {}): DependencyEndpoint => ({
  kind: "PROJECT",
  id,
  name: `Whole${id}`,
  projectId: id,
  projectName: `Whole${id}`,
  teamId: null,
  teamName: null,
  startDate: "2027-01-04",
  endDate: "2027-01-08",
  ...over,
});

let nextId = 100;
const link = (predecessor: DependencyEndpoint, successor: DependencyEndpoint, over: Partial<ProjectDependency> = {}): ProjectDependency => ({
  id: nextId++,
  predecessor,
  successor,
  type: "FS",
  lagDays: 0,
  check: { status: "OK", shortfallDays: null, slackDays: 0, requiredDate: "2027-03-01", actualDate: "2027-03-01" },
  critical: false,
  can: { edit: false, delete: false },
  ...over,
});

const viewOf = (dependencies: ProjectDependency[], scheduledIds = [1, 2]): Pick<TeamView, "team" | "scheduled" | "dependencies"> =>
  ({ team: { id: TEAM }, scheduled: scheduledIds.map((id) => ({ id })), dependencies }) as unknown as Pick<TeamView, "team" | "scheduled" | "dependencies">;

const rowIds = (view: ReturnType<typeof viewOf>, chain?: { members: TeamChainMember[] }) => linkedEnds(view, chain).ends.map((end) => end.rowId);

describe("linkedEnds", () => {
  test("both directions: the far end of a predecessor-of and of a successor-of link are rows, a milestone and a whole project alike", () => {
    const view = viewOf([link(other(11), own(1)), link(own(2), other(12)), link(whole(30), own(1)), link(own(1), whole(31))]);
    expect(rowIds(view).sort()).toEqual(["ghost:m:11", "ghost:m:12", "ghost:p:30", "ghost:p:31"]);
  });

  test("a row carries what the ghost row needs: name, project, team (none for a whole project) and the dates now", () => {
    const [milestone, project] = linkedEnds(viewOf([link(other(11), own(1)), link(whole(30), own(1))]), undefined).ends;
    expect(milestone).toEqual({ rowId: "ghost:m:11", kind: "MILESTONE", id: 11, name: "far11", projectId: 70, projectName: "Alpha", teamId: 9, teamName: "Platform", current: { start: "2027-02-01", end: "2027-02-05" } });
    expect(project).toMatchObject({ rowId: "ghost:p:30", kind: "PROJECT", teamId: null, teamName: null, current: { start: "2027-01-04", end: "2027-01-08" } });
  });

  test("one row per kind + id however many links name it (and in whichever direction); a milestone and a project of one id are two rows", () => {
    const view = viewOf([link(other(11), own(1)), link(own(2), other(11), { type: "SS" }), link(other(11), own(2)), link(whole(11), own(1))]);
    expect(rowIds(view).sort()).toEqual(["ghost:m:11", "ghost:p:11"]);
  });

  test("a link between two milestones of this team adds nothing: both are rows already", () => {
    expect(rowIds(viewOf([link(own(1), own(2))]))).toEqual([]);
  });

  test("an UNSCHEDULED link, a far end without dates and a link whose own end has no row (a tray milestone) are not drawable: no row", () => {
    const unscheduled = link(other(11), own(1), { check: { status: "UNSCHEDULED", shortfallDays: null, slackDays: null, requiredDate: null, actualDate: null } });
    const undated = link(other(12, { startDate: null, endDate: null }), own(2));
    const tray = link(other(13), own(3));
    const half = link(whole(31, { endDate: null }), own(1));
    expect(rowIds(viewOf([unscheduled, undated, tray, half]))).toEqual([]);
  });

  test("a violated link is kept (the arrow is the red one); a far end the critical chain draws is left to the chain's row", () => {
    const violated = link(other(11), own(1), { check: { status: "VIOLATED", shortfallDays: 2, slackDays: -2, requiredDate: "2027-03-08", actualDate: "2027-03-01" } });
    const view = viewOf([violated, link(other(12), own(2)), link(whole(30), own(1))]);
    const chainMember = { kind: "MILESTONE", id: 12 } as TeamChainMember;
    const { ends, any } = linkedEnds(view, { members: [chainMember] });
    expect(ends.map((end) => end.rowId).sort()).toEqual(["ghost:m:11", "ghost:p:30"]);
    // `any` counts the far ends the chain draws too: the page's note is for a team with NONE
    expect(any).toBe(true);
  });

  test("nothing linked: no ends, and `any` is false only then", () => {
    expect(linkedEnds(viewOf([]), undefined)).toEqual({ ends: [], any: false });
    expect(linkedEnds(viewOf([link(own(1), own(2))]), undefined).any).toBe(false);
  });

  test("the arrows are the page's own: arrowSpecsFor ends them on the ghost ids, violated stays red, the skipped links draw nothing", () => {
    const violated = link(other(11), own(1), { check: { status: "VIOLATED", shortfallDays: 2, slackDays: -2, requiredDate: "2027-03-08", actualDate: "2027-03-01" } });
    const ok = link(own(2), whole(30), { type: "SS" });
    const dependencies = [violated, ok, link(other(13), own(3))];
    const view = viewOf(dependencies);
    const ids = new Set<string | number>([1, 2, ...linkedEnds(view, undefined).ends.map((end) => end.rowId)]);
    const rowOf = (end: { kind: string; id: number }) => {
      if (end.kind === "MILESTONE" && ids.has(end.id) && end.id <= 2) return end.id;
      return ids.has(ghostRowId(end)) ? ghostRowId(end) : null;
    };
    expect(arrowSpecsFor(dependencies, rowOf).map((spec) => [spec.from.row, spec.to.row, spec.violated])).toEqual([
      ["ghost:m:11", 1, true],
      [2, "ghost:p:30", false],
    ]);
  });

  test("many links stay one pass: 400 links over 100 far ends make 100 rows", () => {
    const dependencies = Array.from({ length: 400 }, (_, index) => link(other(1000 + (index % 100)), own(1 + (index % 2))));
    expect(linkedEnds(viewOf(dependencies), undefined).ends).toHaveLength(100);
  });
});

describe("linkedDays", () => {
  test("every row's two days, for the page's range", () => {
    expect(linkedDays(linkedEnds(viewOf([link(other(11), own(1))]), undefined).ends)).toEqual(["2027-02-01", "2027-02-05"]);
    expect(linkedDays([])).toEqual([]);
  });
});

describe("ghostGroup", () => {
  const member = (kind: "MILESTONE" | "PROJECT", id: number, over: Partial<TeamChainMember> = {}): TeamChainMember => ({
    kind,
    id,
    name: `m${id}`,
    projectId: 70,
    projectName: "Alpha",
    teamId: kind === "PROJECT" ? null : 9,
    teamName: kind === "PROJECT" ? null : "Platform",
    startDate: "2027-02-01",
    endDate: "2027-02-05",
    hops: 1,
    chainOf: [7],
    ...over,
  });
  const label = (entries: ReturnType<typeof ghostGroup>) => entries.map((entry) => `${entry.source === "chain" ? "c" : "l"}:${ghostRowId(entry.source === "chain" ? entry.member : entry.end)}`);

  test("chain members and linked ends are ONE group by start, end, name (case-insensitive), kind, id - not the server's nearest-first order - and the inputs are left alone", () => {
    const late = member("MILESTONE", 1, { startDate: "2027-03-01", endDate: "2027-03-05" });
    const early = member("MILESTONE", 2, { startDate: "2027-02-01", endDate: "2027-02-12" });
    const earlyEnds = member("MILESTONE", 3);
    const upper = member("MILESTONE", 4, { name: "Beta" });
    const lower = member("MILESTONE", 5, { name: "alpha" });
    const project = member("PROJECT", 6, { name: "alpha" });
    const members = [late, early, earlyEnds, upper, lower, project];
    const linked = linkedEnds(
      viewOf([link(other(21, { name: "alpha", startDate: "2027-02-01", endDate: "2027-02-05" }), own(1)), link(whole(22, { name: "Early", startDate: "2027-01-04", endDate: "2027-01-08" }), own(1)), link(own(2), other(23, { startDate: "2027-03-01", endDate: "2027-03-02" }))]),
      undefined,
    ).ends;
    const group = ghostGroup({ members }, linked);
    expect(label(group)).toEqual([
      "l:ghost:p:22",
      "c:ghost:m:5",
      "l:ghost:m:21",
      "c:ghost:p:6",
      "c:ghost:m:4",
      "c:ghost:m:3",
      "c:ghost:m:2",
      "l:ghost:m:23",
      "c:ghost:m:1",
    ]);
    expect(members.map((m) => m.id)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test("without a chain it is the linked ends alone, and nothing for neither", () => {
    expect(label(ghostGroup(undefined, linkedEnds(viewOf([link(other(11), own(1))]), undefined).ends))).toEqual(["l:ghost:m:11"]);
    expect(ghostGroup(undefined, [])).toEqual([]);
  });
});
