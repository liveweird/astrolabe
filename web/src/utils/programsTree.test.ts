import { describe, expect, test } from "vitest";
import type { ProgramsProgram, ProgramsView, ProgramsWorkStream } from "../api/programs";
import type { RoadmapProject } from "../api/roadmap";
import { roadmapProject } from "../test/roadmapView";
import { jiraWindow } from "./jiraBars";
import type { RemovedProjectRow } from "./baselineOverlay";
import { allOpen, arrowAnchors, defaultOpen, inWorkStream, programChoices, runTeamIds, shownProjects, toggled, treeDates, treeFacts, treeRows } from "./programsTree";

const project = (id: number, name: string, over: Partial<RoadmapProject> = {}): RoadmapProject => roadmapProject({ id, name, ...over });

const program = (id: number, name: string, projects: RoadmapProject[], over: Partial<ProgramsProgram> = {}): ProgramsProgram => ({
  id,
  name,
  ownerPersonId: 1, ownerName: "Pat",
  span: null,
  flags: { warnings: 0, infos: 0 },
  projects,
  ...over,
});

const stream = (id: number, name: string, programs: ProgramsProgram[], over: Partial<ProgramsWorkStream> = {}): ProgramsWorkStream => ({
  id,
  name,
  ownerPersonId: 1, ownerName: "Sam",
  startDate: "2026-01-05",
  endDate: null,
  span: null,
  flags: { warnings: 0, infos: 0 },
  programs,
  ...over,
});

// Platform: Billing (two projects, a span, 2 warnings + 1 info) and Reports (one project, 1 info); Archive (closed): Legacy (no projects); Empty: no programs.
const BILLING = program(10, "Billing", [project(1, "Invoices", { span: { start: "2026-03-02", end: "2026-04-10" }, targetStart: "2026-02-01", targetEnd: "2026-03-31" }), project(2, "Taxes", { span: { start: "2026-05-04", end: "2026-06-05" } })], {
  span: { start: "2026-03-02", end: "2026-06-05" },
  flags: { warnings: 2, infos: 1 },
});
const REPORTS = program(11, "Reports", [project(3, "Dashboards", { span: { start: "2026-08-03", end: "2026-09-04" } })], { span: { start: "2026-08-03", end: "2026-09-04" }, flags: { warnings: 0, infos: 1 } });
const LEGACY = program(12, "Legacy", []);

const viewOf = (): ProgramsView => ({
  jiraSites: [],
  revision: 3,
  teams: [],
  links: [],
  workStreams: [
    stream(1, "Platform", [BILLING, REPORTS], { span: { start: "2026-03-02", end: "2026-09-04" }, flags: { warnings: 2, infos: 2 } }),
    stream(2, "Archive", [LEGACY], { endDate: "2026-06-30" }),
    stream(3, "Empty", []),
  ],
});

const shape = (rows: ReturnType<typeof treeRows>) =>
  rows.map((row) => {
    if (row.kind === "project") return `project:${row.project.name}`;
    return row.kind === "removedProject" ? `removed:${row.removed.name}` : `${row.kind}:${row.name}${row.expanded ? "+" : ""}`;
  });

const removedRow = (projectId: number, name: string, programId: number): RemovedProjectRow => ({
  id: `baseline-removed-project:${projectId}`,
  projectId,
  name,
  programId,
  programName: "",
  workStreamId: 1,
  workStreamName: "Platform",
  bar: { id: `baseline:${projectId}`, start: "2026-02-02", end: "2026-02-27", label: name, describe: name, editable: false, tone: "baseline" },
});

describe("treeRows", () => {
  test("the default opens every work stream and no program: stream rows with their programs, in the server's order", () => {
    const view = viewOf();
    expect(shape(treeRows(view, null, defaultOpen(view)))).toEqual(["workStream:Platform+", "program:Billing", "program:Reports", "workStream:Archive+", "program:Legacy", "workStream:Empty"]);
  });

  test("an expanded program lists its projects under it; collapsing everything leaves the stream rows", () => {
    const view = viewOf();
    expect(shape(treeRows(view, null, new Set(["ws:1", "pg:10"])))).toEqual(["workStream:Platform+", "program:Billing+", "project:Invoices", "project:Taxes", "program:Reports", "workStream:Archive", "workStream:Empty"]);
    expect(shape(treeRows(view, null, new Set()))).toEqual(["workStream:Platform", "workStream:Archive", "workStream:Empty"]);
  });

  test("a node with nothing to expand is never expanded, whatever the set holds", () => {
    const view = viewOf();
    const rows = treeRows(view, null, new Set(["ws:2", "pg:12", "ws:3"]));
    expect(rows.flatMap((row) => (row.kind === "workStream" || row.kind === "program" ? [[row.name, row.childCount, row.expanded]] : []))).toEqual([
      ["Platform", 2, false],
      ["Archive", 1, true],
      ["Legacy", 0, false],
      ["Empty", 0, false],
    ]);
  });

  test("a row carries the server's span and flag counts, the closed mark and its parent", () => {
    const view = viewOf();
    const rows = treeRows(view, null, allOpen(view));
    const platform = rows[0];
    expect(platform).toMatchObject({ kind: "workStream", key: "ws:1", span: { start: "2026-03-02", end: "2026-09-04" }, flags: { warnings: 2, infos: 2 }, closed: false });
    expect(rows[1]).toMatchObject({ kind: "program", key: "pg:10", workStreamId: 1, span: { start: "2026-03-02", end: "2026-06-05" }, flags: { warnings: 2, infos: 1 }, childCount: 2 });
    expect(rows.find((row) => row.kind === "workStream" && row.id === 2)).toMatchObject({ closed: true, span: null });
    expect(rows.find((row) => row.kind === "project")).toMatchObject({ programId: 10 });
  });

  test("the program pick keeps a picked program's stream row and hides the streams without one", () => {
    const view = viewOf();
    expect(shape(treeRows(view, new Set([11]), allOpen(view)))).toEqual(["workStream:Platform+", "program:Reports+", "project:Dashboards"]);
    expect(shape(treeRows(view, new Set([12]), allOpen(view)))).toEqual(["workStream:Archive+", "program:Legacy"]);
  });

  test("a work stream the pick shows in part is rolled up over the programs that remain; one shown whole keeps the server's figures", () => {
    const view = viewOf();
    expect(treeRows(view, new Set([11]), new Set())[0]).toMatchObject({ span: { start: "2026-08-03", end: "2026-09-04" }, flags: { warnings: 0, infos: 1 }, childCount: 1 });
    expect(treeRows(view, new Set([10, 11]), new Set())[0]).toMatchObject({ span: { start: "2026-03-02", end: "2026-09-04" }, flags: { warnings: 2, infos: 2 }, childCount: 2 });
    // Shown in part with no scheduled project among the remaining ones: no span.
    const unscheduled = viewOf();
    unscheduled.workStreams[0].programs = [LEGACY, REPORTS];
    expect(treeRows(unscheduled, new Set([12]), new Set())[0]).toMatchObject({ span: null, flags: { warnings: 0, infos: 0 } });
  });
});

describe("removed project rows (1.10)", () => {
  const removed = [removedRow(90, "Old", 10), removedRow(91, "Older", 10), removedRow(92, "Orphan", 99), removedRow(93, "Reporting", 11)];

  test("a removed row sits under its expanded program, after that program's projects, in the order given", () => {
    const view = viewOf();
    expect(shape(treeRows(view, null, new Set(["ws:1", "pg:10", "pg:11"]), removed))).toEqual([
      "workStream:Platform+",
      "program:Billing+",
      "project:Invoices",
      "project:Taxes",
      "removed:Old",
      "removed:Older",
      "program:Reports+",
      "project:Dashboards",
      "removed:Reporting",
      "workStream:Archive",
      "workStream:Empty",
    ]);
    expect(treeRows(view, null, new Set(["ws:1", "pg:10"]), removed).find((row) => row.kind === "removedProject")).toMatchObject({ programId: 10, removed: { id: "baseline-removed-project:90" } });
  });

  test("none when the program is collapsed, hidden by the pick or absent; no rows given, the same rows as before", () => {
    const view = viewOf();
    expect(shape(treeRows(view, null, new Set(["ws:1"]), removed))).toEqual(["workStream:Platform+", "program:Billing", "program:Reports", "workStream:Archive", "workStream:Empty"]);
    expect(shape(treeRows(view, new Set([11]), allOpen(view), removed))).toEqual(["workStream:Platform+", "program:Reports+", "project:Dashboards", "removed:Reporting"]);
    // Orphan's program (99) is not in the plan: no row, whatever is expanded.
    expect(shape(treeRows(view, null, allOpen(view, removed), removed))).not.toContain("removed:Orphan");
    expect(treeRows(view, null, allOpen(view))).toEqual(treeRows(view, null, allOpen(view), []));
  });

  test("a program whose live projects are all deleted still expands: the removed rows are its children (childCount, allOpen)", () => {
    const view = viewOf();
    const lost = [removedRow(94, "In legacy", 12)];
    expect(treeRows(view, null, new Set(["ws:2", "pg:12"]), []).find((row) => row.kind === "program" && row.id === 12)).toMatchObject({ childCount: 0, expanded: false });
    const rows = treeRows(view, null, new Set(["ws:2", "pg:12"]), lost);
    expect(rows.find((row) => row.kind === "program" && row.id === 12)).toMatchObject({ childCount: 1, expanded: true });
    expect(shape(rows)).toEqual(["workStream:Platform", "workStream:Archive+", "program:Legacy+", "removed:In legacy", "workStream:Empty"]);
    expect([...allOpen(view, lost)]).toEqual(["ws:1", "pg:10", "pg:11", "ws:2", "pg:12"]);
    expect([...allOpen(view)]).toEqual(["ws:1", "pg:10", "pg:11", "ws:2"]);
  });

  test("treeDates covers the removed projects' spans, whatever is folded or picked away", () => {
    const view = viewOf();
    view.baseline = {
      id: 5,
      name: "Q1",
      planRevision: 4,
      removedProjects: [
        { projectId: 90, name: "Old", programId: 10, programName: "Billing", workStreamId: 1, workStreamName: "Platform", span: { start: "2025-11-03", end: "2025-12-12" } },
        { projectId: 91, name: "Spanless", programId: 10, programName: "Billing", workStreamId: 1, workStreamName: "Platform", span: null },
      ],
    };
    expect(treeDates(view)).toEqual(expect.arrayContaining(["2025-11-03", "2025-12-12"]));
    expect(treeDates(view)).toHaveLength(treeDates(viewOf()).length + 2);
  });
});

describe("the expanded set", () => {
  test("defaultOpen is the work streams, allOpen every node with children, toggled flips one key without touching the original", () => {
    const view = viewOf();
    expect([...defaultOpen(view)]).toEqual(["ws:1", "ws:2", "ws:3"]);
    expect([...allOpen(view)]).toEqual(["ws:1", "pg:10", "pg:11", "ws:2"]);
    const open = new Set(["ws:1"]);
    expect([...toggled(open, "pg:10")]).toEqual(["ws:1", "pg:10"]);
    expect([...toggled(open, "ws:1")]).toEqual([]);
    expect([...open]).toEqual(["ws:1"]);
  });

  test("narrowed to a work stream (1.31), defaultOpen also opens the programs that have projects (a program without any stays folded)", () => {
    const view = viewOf();
    expect([...defaultOpen(view, true)]).toEqual(["ws:1", "pg:10", "pg:11", "ws:2", "ws:3"]);
    expect([...defaultOpen(inWorkStream(view, 2), true)]).toEqual(["ws:2"]);
  });
});

describe("inWorkStream (1.31)", () => {
  test("keeps only that work stream, the rest of the document as it is; null and an id the plan lacks leave nothing / everything as asked", () => {
    const view = viewOf();
    const narrowed = inWorkStream(view, 1);
    expect(narrowed.workStreams.map((stream) => stream.id)).toEqual([1]);
    expect(narrowed.links).toBe(view.links);
    expect(shape(treeRows(narrowed, null, defaultOpen(narrowed)))).toEqual(["workStream:Platform+", "program:Billing", "program:Reports"]);
    expect(inWorkStream(view, null)).toBe(view);
    expect(inWorkStream(view, 99).workStreams).toEqual([]);
  });
});

describe("arrowAnchors (1.16)", () => {
  const anchorsOf = (view: ProgramsView, pick: ReadonlySet<number> | null, open: ReadonlySet<string>) => [...arrowAnchors(view, pick, open)];

  test("the deepest row the tree shows: the project's own, else its program's, else its work stream's", () => {
    const view = viewOf();
    // Streams open, programs folded (the default): each project stands on its program's bar.
    expect(anchorsOf(view, null, defaultOpen(view))).toEqual([[1, "pg:10"], [2, "pg:10"], [3, "pg:11"]]);
    // Billing open: its projects have their own bars; Reports still stands for Dashboards.
    expect(anchorsOf(view, null, new Set(["ws:1", "pg:10"]))).toEqual([[1, 1], [2, 2], [3, "pg:11"]]);
    expect(anchorsOf(view, null, allOpen(view))).toEqual([[1, 1], [2, 2], [3, 3]]);
    // Everything folded: the work stream's bar.
    expect(anchorsOf(view, null, new Set())).toEqual([[1, "ws:1"], [2, "ws:1"], [3, "ws:1"]]);
  });

  test("a program that is open while its work stream is folded still stands on the work stream's bar", () => {
    expect(anchorsOf(viewOf(), null, new Set(["pg:10"]))).toEqual([[1, "ws:1"], [2, "ws:1"], [3, "ws:1"]]);
  });

  test("a program the pick hides has no anchor, under an open or a folded stream", () => {
    const view = viewOf();
    expect(anchorsOf(view, new Set([11]), defaultOpen(view))).toEqual([[3, "pg:11"]]);
    expect(anchorsOf(view, new Set([11]), new Set())).toEqual([[3, "ws:1"]]);
  });

  test("a stream shown in part stands on its roll-up over the programs that remain, none when they have no span", () => {
    const view = viewOf();
    view.workStreams[0].span = null;
    // Shown whole the server's (absent) span means no bar; shown in part the union over the remaining programs is the bar.
    expect(anchorsOf(view, null, new Set())).toEqual([]);
    expect(anchorsOf(view, new Set([11]), new Set())).toEqual([[3, "ws:1"]]);
  });

  test("a row without a span bar anchors nothing: an unscheduled project, a program without a span", () => {
    const view = viewOf();
    view.workStreams[0].programs = [program(10, "Billing", [project(1, "Invoices"), project(2, "Taxes", { span: { start: "2026-05-04", end: "2026-06-05" } })], { span: { start: "2026-05-04", end: "2026-06-05" } }), program(11, "Reports", [project(3, "Dashboards")])];
    expect(anchorsOf(view, null, new Set(["ws:1", "pg:10", "pg:11"]))).toEqual([[2, 2]]);
    // Folded, the program's span stands for its unscheduled project too; Reports has no span, so Dashboards has no bar to stand on.
    expect(anchorsOf(view, null, new Set(["ws:1"]))).toEqual([[1, "pg:10"], [2, "pg:10"]]);
  });

  test("a stream with no program and a program with no project add nothing", () => {
    const view = viewOf();
    expect(arrowAnchors(view, new Set([12]), allOpen(view)).size).toBe(0);
  });
});

describe("the pick, the facts and the range", () => {
  test("programChoices lists every program (empty ones too) by name with its work stream", () => {
    expect(programChoices(viewOf())).toEqual([
      { id: 10, name: "Billing", workStreamName: "Platform" },
      { id: 12, name: "Legacy", workStreamName: "Archive" },
      { id: 11, name: "Reports", workStreamName: "Platform" },
    ]);
  });

  test("treeFacts counts what the pick leaves and sums the flag roll-ups of the shown streams", () => {
    const view = viewOf();
    expect(treeFacts(view, null)).toEqual({ workStreams: 3, programs: 3, projects: 3, flags: { warnings: 2, infos: 2 } });
    expect(treeFacts(view, new Set([11]))).toEqual({ workStreams: 1, programs: 1, projects: 1, flags: { warnings: 0, infos: 1 } });
  });

  test("treeDates holds the spans and windows of every project, whatever is folded or picked away", () => {
    expect(treeDates(viewOf()).sort()).toEqual(["2026-02-01", "2026-03-02", "2026-03-31", "2026-04-10", "2026-05-04", "2026-06-05", "2026-08-03", "2026-09-04"]);
  });

  test("treeDates adds the dates Jira holds only with the page's window, only when both are known, cut at it", () => {
    const plain = viewOf();
    const [stream, ...others] = plain.workStreams;
    const [program, ...programs] = stream.programs;
    const [first, second, ...projects] = program.projects;
    const bound = (link: { start: string | null; end: string | null }) => ({ bindingId: 1, connectionId: 2, issueKey: "E2E-6", rollup: null, ...link });
    const view = {
      ...plain,
      workStreams: [{ ...stream, programs: [{ ...program, projects: [{ ...first, jira: bound({ start: "2026-03-09", end: "2206-03-05" }) }, { ...second, jira: bound({ start: "2026-05-04", end: null }) }, ...projects] }, ...programs] }, ...others],
    };
    const window = jiraWindow(treeDates(view), "2030-01-01");
    expect(treeDates(view)).toEqual(treeDates(view, null));
    expect(treeDates(view).some((date) => date > "2100")).toBe(false);
    expect(treeDates(view, window).filter((date) => !treeDates(view).includes(date))).toEqual(["2026-03-09", "2027-09-04"]);
  });
});

describe("the schedule proposal's side of the tree (1.33)", () => {
  const withTeams = (): ProgramsView => {
    const view = viewOf();
    const [platform, archive, empty] = view.workStreams;
    const [billing, reports] = platform.programs;
    const [invoices, taxes] = billing.projects;
    return {
      ...view,
      teams: [{ id: 1, name: "Alpha" }, { id: 2, name: "Beta" }, { id: 3, name: "Gamma" }, { id: 4, name: "Idle" }],
      workStreams: [
        { ...platform, programs: [{ ...billing, projects: [{ ...invoices, teamIds: [2, 1] }, { ...taxes, teamIds: [2] }] }, { ...reports, projects: [{ ...reports.projects[0], teamIds: [3] }] }] },
        archive,
        empty,
      ],
    };
  };

  test("shownProjects is the projects of the programs treeRows lists, in the tree's order - for every pick and work stream narrowing", () => {
    const view = withTeams();
    const rowsOf = (v: ProgramsView, pick: ReadonlySet<number> | null) => treeRows(v, pick, allOpen(v)).flatMap((row) => (row.kind === "project" ? [row.project.name] : []));
    for (const narrowed of [view, inWorkStream(view, 1), inWorkStream(view, 2), inWorkStream(view, 3), inWorkStream(view, 99)]) {
      for (const pick of [null, new Set([10]), new Set([11]), new Set([10, 11]), new Set([12]), new Set<number>()]) {
        expect(shownProjects(narrowed, pick).map((p) => p.name)).toEqual(rowsOf(narrowed, pick));
      }
    }
    expect(shownProjects(view, null).map((p) => p.name)).toEqual(["Invoices", "Taxes", "Dashboards"]);
    expect(shownProjects(view, new Set([11])).map((p) => p.name)).toEqual(["Dashboards"]);
  });

  test("runTeamIds (as the overview asks it): nothing narrowed = every team of the view; a pick or a work stream = the union of the shown projects' teams, ascending, each once", () => {
    const view = withTeams();
    const overviewTeamIds = (plan: ProgramsView, narrowed: ProgramsView, pick: ReadonlySet<number> | null) => runTeamIds(plan.teams, shownProjects(narrowed, pick), narrowed !== plan || pick !== null);
    expect(overviewTeamIds(view, view, null)).toEqual([1, 2, 3, 4]);
    expect(overviewTeamIds(view, view, new Set([10]))).toEqual([1, 2]);
    expect(overviewTeamIds(view, view, new Set([11]))).toEqual([3]);
    expect(overviewTeamIds(view, view, new Set([10, 11]))).toEqual([1, 2, 3]);
    expect(overviewTeamIds(view, view, new Set([12]))).toEqual([]);
    expect(overviewTeamIds(view, inWorkStream(view, 1), null)).toEqual([1, 2, 3]);
    expect(overviewTeamIds(view, inWorkStream(view, 2), null)).toEqual([]);
    expect(overviewTeamIds(view, inWorkStream(view, 1), new Set([11]))).toEqual([3]);
  });

  test("proposed spans: a project row carries its own, a program and a work stream the union over their shown projects - only where it differs", () => {
    const view = viewOf();
    // Invoices 03-02..04-10 moves later, Taxes 05-04..06-05 stays, Dashboards 08-03..09-04 moves earlier: Billing 03-02..06-05 -> 03-09..06-05, Reports -> 07-27..08-28, Platform
    // 03-02..09-04 -> 03-09..08-28
    const proposed = new Map([
      [1, { start: "2026-03-09", end: "2026-04-17" }],
      [3, { start: "2026-07-27", end: "2026-08-28" }],
    ]);
    const rows = treeRows(view, null, allOpen(view), [], proposed);
    const byName = Object.fromEntries(rows.map((row) => [row.kind === "project" ? row.project.name : row.kind === "removedProject" ? "x" : row.name, row]));
    expect(byName.Invoices).toMatchObject({ proposed: { start: "2026-03-09", end: "2026-04-17" } });
    expect("proposed" in byName.Taxes).toBe(false);
    expect(byName.Billing).toMatchObject({ proposedSpan: { start: "2026-03-09", end: "2026-06-05" } });
    expect(byName.Reports).toMatchObject({ proposedSpan: { start: "2026-07-27", end: "2026-08-28" } });
    expect(byName.Platform).toMatchObject({ proposedSpan: { start: "2026-03-09", end: "2026-08-28" } });
    // a work stream with nothing proposed under it has none
    expect("proposedSpan" in byName.Archive).toBe(false);
  });

  test("no proposal (or one that moves nothing a node shows): the rows are exactly today's", () => {
    const view = viewOf();
    const plain = treeRows(view, null, allOpen(view));
    expect(treeRows(view, null, allOpen(view), [], new Map())).toEqual(plain);
    expect(plain.some((row) => "proposedSpan" in row || "proposed" in row)).toBe(false);
    // a proposed span equal to the node's own span is not drawn twice
    const same = new Map([[3, { start: "2026-08-03", end: "2026-09-04" }]]);
    expect(treeRows(view, null, allOpen(view), [], same).filter((row) => "proposedSpan" in row)).toEqual([]);
  });

  test("a stream the pick shows in part compares its proposed span with the roll-up over the programs that remain", () => {
    const view = viewOf();
    const proposed = new Map([[3, { start: "2026-08-10", end: "2026-09-11" }]]);
    const rows = treeRows(view, new Set([11]), allOpen(view), [], proposed);
    const platform = rows.find((row) => row.kind === "workStream" && row.name === "Platform");
    // only Reports remains: its roll-up span is Reports' own (08-03..09-04), not the server's whole-stream 03-02..09-04
    expect(platform).toMatchObject({ span: { start: "2026-08-03", end: "2026-09-04" }, proposedSpan: { start: "2026-08-10", end: "2026-09-11" } });
  });
});
