import { describe, expect, test } from "vitest";
import type { PlanFlag, RemovedProject, RoadmapLink, RoadmapProject, RoadmapView } from "../api/roadmap";
import { roadmapProject, roadmapView } from "../test/roadmapView";
import { jiraWindow } from "./jiraBars";
import {
  activeFilterCount,
  allProjects,
  arrowSpecsForLinks,
  conflictsByProject,
  conflictsByRow,
  countFlags,
  datesOf,
  displayRows,
  driftBandOf,
  flagEntries,
  flagTotals,
  knownFilters,
  knownPoolIds,
  knownPick,
  neighbourOf,
  ownerOptions,
  pairKey,
  pickAmong,
  programOptions,
  rolledUpLinks,
  visibleProjects,
  visibleRemoved,
  workStreamOptions,
  type RolledUpLinks,
  type RoadmapFilters,
} from "./roadmapRows";

const NONE: RoadmapFilters = { workStreamId: null, teamId: null, ownerPersonId: null, flaggedOnly: false, severity: null, unrankedOnly: false, poolId: null };

const flag = (kind: PlanFlag["kind"], severity: PlanFlag["severity"], over: Partial<PlanFlag> = {}): PlanFlag => ({ kind, severity, days: 3, ...over });

const project = (id: number, name: string, over: Partial<RoadmapProject> = {}): RoadmapProject => roadmapProject({ id, name, ...over });

const A = project(1, "Alpha", { teamIds: [7], flags: [flag("DRIFT_END_EARLY", "INFO"), flag("DRIFT_END_LATE", "WARNING")] });
const B = project(2, "Beta", { poolId: 2, programId: 11, programName: "Compliance", workStreamId: 2, workStreamName: "Ops", ownerPersonId: 6, ownerName: "Tania Tax", teamIds: [7, 8] });
const C = project(3, "Gamma", { flags: [flag("RANK_INVERSION", "WARNING", { teamId: 7, otherProjectId: 1 })] });
const D = project(4, "Delta", { poolId: 2, programId: 11, programName: "Compliance", workStreamId: 2, workStreamName: "Ops", ownerPersonId: 6, ownerName: "Tania Tax" });

const view = (over: Partial<RoadmapView> = {}): RoadmapView =>
  roadmapView({
    teams: [
      { id: 7, name: "Payments" },
      { id: 8, name: "Web" },
    ],
    ranked: [
      { position: 1, project: A },
      { position: 2, project: B },
      { position: 4, project: C },
    ],
    unranked: [D],
    ...over,
  });

describe("visibleProjects", () => {
  test("no filter and no pick keeps every row and the server's positions (a gap stays a gap)", () => {
    const visible = visibleProjects(view(), NONE, null);
    expect(visible.ranked.map((e) => [e.position, e.project.id])).toEqual([[1, 1], [2, 2], [4, 3]]);
    expect(visible.unranked.map((p) => p.id)).toEqual([4]);
  });

  test.each([
    ["work stream", { ...NONE, workStreamId: 2 }, [2], [4]],
    ["team (a project with milestones on it)", { ...NONE, teamId: 7 }, [1, 2], []],
    ["owner", { ...NONE, ownerPersonId: 6 }, [2], [4]],
    ["flagged only", { ...NONE, flaggedOnly: true }, [1, 3], []],
    ["two filters AND together", { ...NONE, workStreamId: 1, flaggedOnly: true }, [1, 3], []],
    ["warning severity (a project with a warning among its flags)", { ...NONE, severity: "WARNING" as const }, [1, 3], []],
    ["info severity (a project with an info, the other severity alone does not count)", { ...NONE, severity: "INFO" as const }, [1], []],
    ["unranked only", { ...NONE, unrankedOnly: true }, [], [4]],
    ["pool (the project's own pool: only Beta and Delta are in pool 2)", { ...NONE, poolId: 2 }, [2], [4]],
    ["pool that no project has", { ...NONE, poolId: 9 }, [], []],
    ["pool AND team", { ...NONE, poolId: 2, teamId: 8 }, [2], []],
    ["unranked only with a work stream that has none", { ...NONE, unrankedOnly: true, workStreamId: 1 }, [], []],
  ])("the %s filter", (_name, filters, ranked, unranked) => {
    const visible = visibleProjects(view(), filters, null);
    expect(visible.ranked.map((e) => e.project.id)).toEqual(ranked);
    expect(visible.unranked.map((p) => p.id)).toEqual(unranked);
  });

  test("a severity and unranked only combine with the other filters, and a Jira flag counts like any other", () => {
    const jiraFlagged = project(5, "Epsilon", { flags: [flag("JIRA_DEVIATION", "INFO")] });
    const plain = project(6, "Zeta");
    const withUnranked = view({ unranked: [D, jiraFlagged, plain] });
    const ids = (filters: RoadmapFilters, pick: ReadonlySet<number> | null = null) => visibleProjects(withUnranked, filters, pick).unranked.map((p) => p.id);
    expect(ids({ ...NONE, unrankedOnly: true })).toEqual([4, 5, 6]);
    expect(ids({ ...NONE, unrankedOnly: true, severity: "INFO" })).toEqual([5]);
    expect(ids({ ...NONE, unrankedOnly: true, severity: "WARNING" })).toEqual([]);
    expect(ids({ ...NONE, unrankedOnly: true, flaggedOnly: true })).toEqual([5]);
    expect(ids({ ...NONE, unrankedOnly: true }, new Set([11]))).toEqual([4]);
    expect(visibleProjects(withUnranked, { ...NONE, unrankedOnly: true }, null).ranked).toEqual([]);
  });

  test("the program pick keeps only the picked programs, with the filters", () => {
    expect(visibleProjects(view(), NONE, new Set([11])).ranked.map((e) => e.project.id)).toEqual([2]);
    expect(visibleProjects(view(), { ...NONE, teamId: 8 }, new Set([10])).ranked).toEqual([]);
  });
});

describe("options and stored values", () => {
  test("the options are the distinct work streams, owners and programs of the view, by name", () => {
    expect(workStreamOptions(view())).toEqual([{ id: 2, name: "Ops" }, { id: 1, name: "Platform" }]);
    expect(ownerOptions(view())).toEqual([{ id: 5, name: "Ola Owner" }, { id: 6, name: "Tania Tax" }]);
    expect(programOptions(view()).map((p) => [p.id, p.name, p.workStreamName])).toEqual([[10, "Billing", "Platform"], [11, "Compliance", "Ops"]]);
    expect(allProjects(view()).map((p) => p.id)).toEqual([1, 2, 3, 4]);
  });

  test("a stored filter id the view no longer offers filters nothing", () => {
    expect(knownFilters(view(), { ...NONE, workStreamId: 99, teamId: 8, ownerPersonId: 98, flaggedOnly: true, severity: "INFO" })).toEqual({
      ...NONE,
      teamId: 8,
      flaggedOnly: true,
      severity: "INFO",
    });
  });

  test("the pool filter is known by the registry: kept while it is unread, dropped once read and gone, or while the registry holds a single pool", () => {
    const pooled = { ...NONE, poolId: 2 };
    const registry = (ids: number[], over: Partial<Parameters<typeof knownPoolIds>[0]> = {}) => ({
      settled: true,
      failed: false,
      multiple: ids.length >= 2,
      byId: new Map(ids.map((id) => [id, {}])),
      ...over,
    });
    expect(knownFilters(view(), pooled)).toEqual(pooled);
    expect(knownFilters(view(), pooled, knownPoolIds(registry([], { settled: false })))).toEqual(pooled);
    expect(knownFilters(view(), pooled, knownPoolIds(registry([1, 2])))).toEqual(pooled);
    expect(knownFilters(view(), pooled, knownPoolIds(registry([1, 3])))).toEqual(NONE);
    expect(knownFilters(view(), pooled, knownPoolIds(registry([2])))).toEqual(NONE);
    expect(knownFilters(view(), pooled, knownPoolIds(registry([], { settled: false, failed: true })))).toEqual(NONE);
  });

  test("a stored pick keeps the programs that exist; none left = no pick", () => {
    expect([...(knownPick(view(), [11, 99]) ?? [])]).toEqual([11]);
    expect(knownPick(view(), [99])).toBeNull();
    expect(knownPick(view(), [])).toBeNull();
  });

  test("pickAmong is the same rule over any list of programs - the programs page passes the ones ITS view holds, empty programs included", () => {
    const programs = [{ id: 10 }, { id: 12 }];
    expect([...(pickAmong(programs, [12, 11]) ?? [])]).toEqual([12]);
    expect(pickAmong(programs, [11])).toBeNull();
  });

  test("the filter badge counts each field in force plus the pick", () => {
    expect(activeFilterCount(NONE, null)).toBe(0);
    expect(activeFilterCount({ ...NONE, workStreamId: 1, teamId: 7, flaggedOnly: true }, new Set([10]))).toBe(4);
    expect(activeFilterCount({ ...NONE, severity: "WARNING" }, null)).toBe(1);
    expect(activeFilterCount({ ...NONE, unrankedOnly: true }, null)).toBe(1);
    expect(activeFilterCount({ ...NONE, poolId: 2 }, null)).toBe(1);
    expect(activeFilterCount({ ...NONE, severity: "INFO", unrankedOnly: true, flaggedOnly: true }, new Set([10]))).toBe(4);
  });
});

describe("neighbourOf", () => {
  const rows = [{ id: 4 }, { id: 5 }, { id: 6 }];
  test("the next row, else the previous one; nothing for a lone row or an unknown id", () => {
    expect(neighbourOf(rows, 4)).toBe(5);
    expect(neighbourOf(rows, 5)).toBe(6);
    expect(neighbourOf(rows, 6)).toBe(5);
    expect(neighbourOf([{ id: 4 }], 4)).toBeUndefined();
    expect(neighbourOf(rows, 99)).toBeUndefined();
  });
});

describe("displayRows", () => {
  test("ranked rows, the divider while something is unranked, unranked rows", () => {
    const rows = displayRows(visibleProjects(view(), NONE, null));
    expect(rows.map((r) => (r.kind === "divider" ? "—" : `${r.position ?? "u"}:${r.project.id}`))).toEqual(["1:1", "2:2", "4:3", "—", "u:4"]);
  });

  test("no divider without an unranked row; the divider leads when nothing is ranked", () => {
    expect(displayRows(visibleProjects(view({ unranked: [] }), NONE, null)).some((r) => r.kind === "divider")).toBe(false);
    expect(displayRows(visibleProjects(view({ ranked: [] }), NONE, null)).map((r) => r.kind)).toEqual(["divider", "project"]);
  });
});

describe("flags", () => {
  test("counts split warnings from infos, and the totals cover the visible rows only", () => {
    expect(countFlags(A.flags)).toEqual({ warnings: 1, infos: 1 });
    expect(flagTotals(visibleProjects(view(), NONE, null))).toEqual({ warnings: 2, infos: 1 });
    expect(flagTotals(visibleProjects(view(), { ...NONE, ownerPersonId: 6 }, null))).toEqual({ warnings: 0, infos: 0 });
  });

  test("the panel lists warnings first, then by rank position, a project's own flags in the server's order", () => {
    const entries = flagEntries(visibleProjects(view(), NONE, null));
    expect(entries.map((e) => [e.project.id, e.flag.kind])).toEqual([
      [1, "DRIFT_END_LATE"],
      [3, "RANK_INVERSION"],
      [1, "DRIFT_END_EARLY"],
    ]);
    expect(entries[1].position).toBe(4);
  });
});

describe("visibleRemoved (1.10)", () => {
  const gone = (projectId: number, programId: number, workStreamId: number): RemovedProject => ({ projectId, name: `P${projectId}`, programId, programName: "", workStreamId, workStreamName: "", span: { start: "2027-01-04", end: "2027-01-29" } });
  const withRemoved = view({ baseline: { id: 5, name: "Q1", planRevision: 3, removedProjects: [gone(1, 10, 1), gone(2, 11, 2), gone(3, 99, 9)] } });
  const ids = (rows: RemovedProject[]) => rows.map((row) => row.projectId);

  test("no baseline or no filter: every removed project; the pick and the work stream compare the frozen ids", () => {
    expect(ids(visibleRemoved(view(), NONE, null))).toEqual([]);
    expect(ids(visibleRemoved(withRemoved, NONE, null))).toEqual([1, 2, 3]);
    expect(ids(visibleRemoved(withRemoved, { ...NONE, workStreamId: 2 }, null))).toEqual([2]);
    expect(ids(visibleRemoved(withRemoved, NONE, new Set([10, 99])))).toEqual([1, 3]);
    expect(ids(visibleRemoved(withRemoved, { ...NONE, workStreamId: 1 }, new Set([11])))).toEqual([]);
  });

  test("a team, owner, flagged-only, severity or unranked-only filter hides them all: a deleted project's teams, owner, flags and live rank are not known", () => {
    for (const filter of [{ teamId: 7 }, { ownerPersonId: 5 }, { flaggedOnly: true }, { severity: "WARNING" as const }, { unrankedOnly: true }, { poolId: 2 }]) expect(visibleRemoved(withRemoved, { ...NONE, ...filter }, null)).toEqual([]);
  });

  test("datesOf covers their frozen spans", () => {
    expect(datesOf(withRemoved).sort()).toEqual(["2027-01-04", "2027-01-04", "2027-01-04", "2027-01-29", "2027-01-29", "2027-01-29"]);
  });
});

describe("driftBandOf / datesOf", () => {
  test("the band runs from the day after the window to the span's end, only for a late project", () => {
    const late = project(9, "Late", { targetStart: "2027-01-04", targetEnd: "2027-01-29", span: { start: "2027-01-04", end: "2027-02-12" }, drift: { startDays: 0, endDays: 14 } });
    expect(driftBandOf(late)).toEqual({ start: "2027-01-30", end: "2027-02-12" });
    expect(driftBandOf({ ...late, drift: { startDays: 0, endDays: 0 } })).toBeNull();
    expect(driftBandOf({ ...late, drift: { startDays: 0, endDays: -3 } })).toBeNull();
    expect(driftBandOf({ ...late, drift: null })).toBeNull();
    expect(driftBandOf({ ...late, targetEnd: null })).toBeNull();
  });

  test("the dates are every span end and window end of the whole plan", () => {
    const dated = view({ ranked: [{ position: 1, project: project(9, "X", { targetStart: "2027-01-04", targetEnd: "2027-01-29", span: { start: "2027-01-11", end: "2027-02-12" } }) }], unranked: [] });
    expect(datesOf(dated).sort()).toEqual(["2027-01-04", "2027-01-11", "2027-01-29", "2027-02-12"]);
    expect(datesOf(view())).toEqual([]);
  });

  test("the dates Jira holds join the range only with the page's window, only when both are known, and a mistyped one is cut at it", () => {
    const jira = (start: string | null, end: string | null) => ({ bindingId: 1, connectionId: 2, issueKey: "E2E-6", start, end, rollup: null });
    const dated = view({
      ranked: [
        { position: 1, project: project(9, "X", { span: { start: "2027-01-11", end: "2027-02-12" }, jira: jira("2027-01-18", "2206-03-05") }) },
        { position: 2, project: project(8, "Y", { jira: jira("2027-02-01", null) }) },
        { position: 3, project: project(7, "Z", { jira: jira("2206-03-01", "2206-03-05") }) },
      ],
      unranked: [],
    });
    const window = jiraWindow(datesOf(dated), "2030-01-01");
    expect(window).toEqual({ from: "2026-01-11", to: "2028-02-12" });
    expect(datesOf(dated).sort()).toEqual(["2027-01-11", "2027-02-12"]);
    expect(datesOf(dated, null).sort()).toEqual(["2027-01-11", "2027-02-12"]);
    // the one-date link and the wholly-outside one add nothing; the 2206 end is cut at the window
    expect(datesOf(dated, window).sort()).toEqual(["2027-01-11", "2027-01-18", "2027-02-12", "2028-02-12"]);
  });
});

const link = (pred: number, succ: number, over: Partial<RoadmapLink> = {}): RoadmapLink => ({
  predecessorProjectId: pred,
  successorProjectId: succ,
  direct: null,
  milestoneLinks: { count: 0, violated: 0, unscheduled: 0 },
  ...over,
});
const direct = (id: number, type: "FS" | "SS" | "FF" | "SF", status: "OK" | "VIOLATED" | "UNSCHEDULED") => ({
  id,
  type,
  lagDays: 0,
  check: { status, shortfallDays: status === "VIOLATED" ? 2 : null, slackDays: status === "VIOLATED" ? -2 : status === "OK" ? 0 : null, requiredDate: null, actualDate: null },
});
const LABELS = {
  direct: () => "direct",
  bundle: (l: RoadmapLink) => `bundle ${l.milestoneLinks.count}`,
  rollup: (r: RolledUpLinks) => `rollup ${r.count}/${r.violated}`,
};
const ALL = (id: number) => id;

describe("arrowSpecsForLinks", () => {
  test("a direct link joins the span bars at the edges of its type, red when violated", () => {
    const specs = arrowSpecsForLinks([link(1, 2, { direct: direct(31, "SF", "VIOLATED") }), link(2, 3, { direct: direct(32, "FS", "OK") })], ALL, LABELS);
    expect(specs).toEqual([
      { id: 31, from: { row: 1, bar: 1, kind: "START" }, to: { row: 2, bar: 2, kind: "END" }, violated: true, label: "direct" },
      { id: 32, from: { row: 2, bar: 2, kind: "END" }, to: { row: 3, bar: 3, kind: "START" }, violated: false, label: "direct" },
    ]);
  });

  test("an UNSCHEDULED direct link has nothing to point at", () => {
    expect(arrowSpecsForLinks([link(1, 2, { direct: direct(31, "FS", "UNSCHEDULED") })], ALL, LABELS)).toEqual([]);
  });

  test("the milestone links of an ordered pair are ONE bundle arrow, end to start, red when any is violated", () => {
    const specs = arrowSpecsForLinks(
      [link(1, 2, { milestoneLinks: { count: 3, violated: 1, unscheduled: 0 } }), link(2, 1, { milestoneLinks: { count: 2, violated: 0, unscheduled: 1 } })],
      ALL,
      LABELS,
    );
    expect(specs.map((s) => [s.id, s.from.kind, s.to.kind, s.violated, s.label])).toEqual([
      ["bundle:1-2", "END", "START", true, "bundle 3"],
      ["bundle:2-1", "END", "START", false, "bundle 2"],
    ]);
  });

  test("a pair with both a direct link and milestone links draws both; a project without a row draws neither", () => {
    const both = link(1, 2, { direct: direct(31, "FS", "OK"), milestoneLinks: { count: 1, violated: 0, unscheduled: 0 } });
    expect(arrowSpecsForLinks([both], ALL, LABELS).map((s) => s.id)).toEqual([31, "bundle:1-2"]);
    expect(arrowSpecsForLinks([both], (id) => (id === 1 ? 1 : null), LABELS)).toEqual([]);
  });
});

describe("arrowSpecsForLinks: the critical pairs (1.7)", () => {
  const both = (pred: number, succ: number) => link(pred, succ, { direct: direct(30 + pred, "FS", "OK"), milestoneLinks: { count: 2, violated: 0, unscheduled: 0 } });

  test("both arrows of a pair on the chain are critical, the other pairs' arrows carry no flag at all", () => {
    const specs = arrowSpecsForLinks([both(1, 2), both(2, 3)], ALL, LABELS, new Set([pairKey(1, 2)]));
    expect(specs.map((spec) => [spec.id, spec.critical])).toEqual([
      [31, true],
      ["bundle:1-2", true],
      [32, undefined],
      ["bundle:2-3", undefined],
    ]);
    expect(specs[2]).not.toHaveProperty("critical");
  });

  test("the pair is ordered: the reverse direction is not the chain's", () => {
    const specs = arrowSpecsForLinks([both(2, 1)], ALL, LABELS, new Set([pairKey(1, 2)]));
    expect(specs.some((spec) => spec.critical !== undefined)).toBe(false);
  });

  test("without pairs the specs are exactly the ones drawn before", () => {
    expect(arrowSpecsForLinks([both(1, 2)], ALL, LABELS, new Set())).toEqual(arrowSpecsForLinks([both(1, 2)], ALL, LABELS));
  });
});

describe("arrowSpecsForLinks: rolled-up arrows (1.16)", () => {
  // Projects 1 and 2 sit in a folded program "pg:A", project 3 in an open one (its own row), project 4 in a folded work stream "ws:B".
  const ANCHORS = new Map<number, number | string>([[1, "pg:A"], [2, "pg:A"], [3, 3], [4, "ws:B"]]);
  const rowOf = (id: number) => ANCHORS.get(id) ?? null;
  const bundle = (count: number, violated = 0) => ({ count, violated, unscheduled: 0 });

  test("a project row to a node, a node to a project row and a node to a node: ONE arrow per ordered pair, end to start", () => {
    const specs = arrowSpecsForLinks([link(3, 1, { milestoneLinks: bundle(2) }), link(1, 3, { milestoneLinks: bundle(1) }), link(2, 4, { milestoneLinks: bundle(1) })], rowOf, LABELS);
    expect(specs.map((s) => [s.id, s.from, s.to, s.violated])).toEqual([
      ["rollup:3-pg:A", { row: 3, bar: 3, kind: "END" }, { row: "pg:A", bar: "pg:A", kind: "START" }, false],
      ["rollup:pg:A-3", { row: "pg:A", bar: "pg:A", kind: "END" }, { row: 3, bar: 3, kind: "START" }, false],
      ["rollup:pg:A-ws:B", { row: "pg:A", bar: "pg:A", kind: "END" }, { row: "ws:B", bar: "ws:B", kind: "START" }, false],
    ]);
  });

  test("the links between two rows are summed: the direct link counts one, the milestone links their count, the violated ones add up", () => {
    const specs = arrowSpecsForLinks(
      [link(1, 3, { direct: direct(31, "SS", "VIOLATED"), milestoneLinks: bundle(3, 1) }), link(2, 3, { milestoneLinks: bundle(2, 0) }), link(2, 3, { direct: direct(32, "FS", "UNSCHEDULED") })],
      rowOf,
      LABELS,
    );
    // The direct links are not drawn by type (a folded end has no project bar to touch); they count, red when violated.
    expect(specs).toHaveLength(1);
    expect(specs[0]).toMatchObject({ id: "rollup:pg:A-3", violated: true, label: "rollup 7/2" });
    expect(rolledUpLinks([link(1, 3, { direct: direct(31, "SS", "OK") })], rowOf)).toEqual([{ from: "pg:A", to: 3, count: 1, violated: 0, critical: false }]);
  });

  test("a link inside one row is nothing, and so is one with no row at either end", () => {
    expect(arrowSpecsForLinks([link(1, 2, { direct: direct(31, "FS", "VIOLATED"), milestoneLinks: bundle(4, 2) })], rowOf, LABELS)).toEqual([]);
    expect(arrowSpecsForLinks([link(1, 9, { milestoneLinks: bundle(1) }), link(9, 3, { milestoneLinks: bundle(1) }), link(8, 9, { milestoneLinks: bundle(1) })], rowOf, LABELS)).toEqual([]);
  });

  test("two project rows keep today's arrows (the direct link by its type, ONE bundle) and nothing is rolled up", () => {
    const both = link(3, 5, { direct: direct(31, "SF", "OK"), milestoneLinks: bundle(2, 1) });
    const flat = arrowSpecsForLinks([both], (id) => (id === 3 || id === 5 ? id : null), LABELS);
    expect(flat.map((s) => [s.id, s.from.kind, s.to.kind])).toEqual([[31, "START", "END"], ["bundle:3-5", "END", "START"]]);
    expect(rolledUpLinks([both], (id) => id)).toEqual([]);
  });

  test("the project-pair arrows come first, in the server's order, then the rolled-up ones in the order their pairs first appear", () => {
    const links = [link(1, 3, { milestoneLinks: bundle(1) }), link(3, 5, { milestoneLinks: bundle(1) }), link(3, 1, { milestoneLinks: bundle(1) })];
    const specs = arrowSpecsForLinks(links, (id) => (id === 5 ? 5 : rowOf(id)), LABELS);
    expect(specs.map((s) => s.id)).toEqual(["bundle:3-5", "rollup:pg:A-3", "rollup:3-pg:A"]);
  });

  test("critical when ANY folded pair is on the chain; no key otherwise", () => {
    const links = [link(1, 3, { milestoneLinks: bundle(1) }), link(2, 3, { milestoneLinks: bundle(1) }), link(1, 4, { milestoneLinks: bundle(1) })];
    const specs = arrowSpecsForLinks(links, rowOf, LABELS, new Set([pairKey(2, 3)]));
    expect(specs.map((s) => [s.id, s.critical])).toEqual([["rollup:pg:A-3", true], ["rollup:pg:A-ws:B", undefined]]);
    expect(specs[1]).not.toHaveProperty("critical");
    expect(arrowSpecsForLinks(links, rowOf, LABELS)).toEqual(arrowSpecsForLinks(links, rowOf, LABELS, new Set()));
  });

  test("conflictsByRow counts the violated links of the rolled-up arrows on both rows", () => {
    const rolled = rolledUpLinks([link(1, 3, { milestoneLinks: bundle(2, 2) }), link(3, 4, { direct: direct(31, "FS", "VIOLATED") }), link(2, 4, { milestoneLinks: bundle(1) })], rowOf);
    expect([...conflictsByRow(rolled)]).toEqual([["pg:A", 2], [3, 3], ["ws:B", 1]]);
  });
});

describe("conflictsByProject", () => {
  test("counts the violated direct link and the violated milestone links on both projects of a pair", () => {
    const counts = conflictsByProject([
      link(1, 2, { direct: direct(31, "FS", "VIOLATED"), milestoneLinks: { count: 3, violated: 2, unscheduled: 0 } }),
      link(2, 3, { direct: direct(32, "FS", "OK") }),
    ]);
    expect([...counts]).toEqual([[1, 3], [2, 3]]);
  });
});
