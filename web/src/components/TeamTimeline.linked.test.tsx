import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import TeamTimeline, { type TeamActions } from "./TeamTimeline";
import TimelineDndContext from "./TimelineDndContext";
import type { DependencyEndpoint, ProjectDependency } from "../api/dependencies";
import type { TeamChainMember, TeamMilestone, TeamView } from "../api/teams";
import { block } from "../test/crossTeamRun";
import { withoutGeneratedIds } from "../test/generatedIds";
import { jsonResponse } from "../test/http";
import { renderWithProviders } from "../test/render";
import { linkedEnds } from "../utils/teamLinkedRows";
import { teamRunPreview, type TeamRunPreview } from "../utils/teamRunPreview";
import { makeScale, toEpochDay } from "../utils/timelineScale";

// The team timeline with the "Linked work" rows (2.4.0, `linked` = `linkedEnds(view, chain).ends`): the far ends of the team's links as dimmed read-only ghost rows after the team's own,
// in one group with the critical chain's, the links' arrows ending on them, a run's dashed bar on the same row.

const milestone = (id: number, name: string, over: Partial<TeamMilestone> = {}): TeamMilestone => ({
  poolId: null, effectivePoolId: 1,
  jira: null,
  flags: [],
  slackDays: 3,
  critical: false,
  pinned: false,
  id,
  projectId: 7,
  name,
  description: null,
  teamId: 1,
  teamName: "Payments",
  estimateMd: 4,
  startDate: null,
  endDate: null,
  createdAt: 1,
  updatedAt: 2,
  projectName: "Invoices",
  programId: 4,
  programName: "Billing",
  workStreamId: 1,
  workStreamName: "Platform",
  rankPosition: 1,
  ...over,
});

const A = milestone(1, "tp-a", { startDate: "2042-02-02", endDate: "2042-02-06" });
const B = milestone(2, "tp-b", { startDate: "2042-02-09", endDate: "2042-02-10" });

const far = (kind: "MILESTONE" | "PROJECT", id: number, name: string, start: string, end: string): DependencyEndpoint => ({
  kind,
  id,
  name,
  projectId: kind === "PROJECT" ? id : 8,
  projectName: kind === "PROJECT" ? name : "Taxes",
  teamId: kind === "PROJECT" ? null : 2,
  teamName: kind === "PROJECT" ? null : "Platform",
  startDate: start,
  endDate: end,
});
const own = (m: TeamMilestone): DependencyEndpoint => ({ kind: "MILESTONE", id: m.id, name: m.name, projectId: m.projectId, projectName: m.projectName, teamId: 1, teamName: "Payments", startDate: m.startDate, endDate: m.endDate });
const OK = { status: "OK", shortfallDays: null, slackDays: 1, requiredDate: "2042-02-09", actualDate: "2042-02-09" } as const;
const linkOf = (id: number, from: DependencyEndpoint, to: DependencyEndpoint, over: Partial<ProjectDependency> = {}): ProjectDependency => ({
  id,
  predecessor: from,
  successor: to,
  type: "FS",
  lagDays: 0,
  check: OK,
  critical: false,
  can: { edit: false, delete: false },
  ...over,
});

const LATE = far("MILESTONE", 21, "px-late", "2042-02-16", "2042-02-17");
const EARLY = far("MILESTONE", 22, "px-early", "2042-01-19", "2042-01-23");
const WHOLE = far("PROJECT", 9, "Whole", "2042-02-12", "2042-02-13");
// px-early feeds tp-a (a violated FS: the arrow is red), tp-b feeds px-late (SS, a successor of the team's work), a whole project feeds tp-b
const VIOLATED = { status: "VIOLATED", shortfallDays: 3, slackDays: -3, requiredDate: "2042-02-23", actualDate: "2042-02-02" } as const;
const DEPENDENCIES = [linkOf(51, EARLY, own(A), { check: VIOLATED }), linkOf(52, own(B), LATE, { type: "SS" }), linkOf(53, WHOLE, own(B))];

const viewOf = (over: Partial<TeamView> = {}): TeamView => ({
  jiraSites: [],
  revision: 10,
  team: { id: 1, name: "Payments", description: null, managerPersonId: 12, managerName: "Cara New", colour: "INDIGO", createdAt: 1, updatedAt: 2, can: { schedule: true, editCapacity: true, editOrder: true }, flags: [] },
  order: { custom: false, revision: 4, milestoneIds: [] },
  capacity: { periods: [] },
  weeks: [],
  weeksTruncated: false,
  scheduled: [A, B],
  unscheduled: [],
  dependencies: DEPENDENCIES,
  idleGaps: [],
  ...over,
});

const ACTIONS: TeamActions = { editSchedule: vi.fn(), unschedule: vi.fn(), pin: vi.fn(), schedule: vi.fn(), scheduleOnJira: vi.fn(), move: vi.fn(), moveTo: vi.fn() };

function renderTimeline(view: TeamView, { on = true, criticalPath = false, run = null }: { on?: boolean; criticalPath?: boolean; run?: TeamRunPreview | null } = {}) {
  const scale = makeScale("week", { from: toEpochDay("2042-01-05"), to: toEpochDay("2042-02-22") }, 1);
  const linked = on ? linkedEnds(view, criticalPath ? view.criticalChain : undefined).ends : [];
  return renderWithProviders(
    <TimelineDndContext scale={scale} onSchedule={vi.fn(() => true)} onReorder={vi.fn(() => true)}>
      <TeamTimeline view={view} scale={scale} onZoomChange={vi.fn()} today="2042-01-06" busy={false} actions={ACTIONS} label="Team milestone timeline" criticalPath={criticalPath} linked={linked} run={run} />
    </TimelineDndContext>,
  );
}

const grid = () => screen.getByRole("grid", { name: "Team milestone timeline" });
const bodyRows = () => within(grid()).getAllByRole("row").slice(1);
const headers = () => bodyRows().map((row) => row.querySelector('[role="rowheader"]')?.textContent);
const rowOf = (name: string) => bodyRows().find((row) => row.textContent?.includes(name)) as HTMLElement;
const arrows = () => [...document.querySelectorAll("[data-arrow]")].map((arrow) => [arrow.getAttribute("data-arrow"), arrow.getAttribute("data-violated"), arrow.getAttribute("data-critical")]);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(200, { items: [] }))));
  localStorage.setItem("astrolabe.auth.token", "fake-token");
  localStorage.setItem("astrolabe.viewSettings.timeline.columns.team", JSON.stringify({ collapsed: false, hidden: [] }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("TeamTimeline with linked work", () => {
  test("every far end is a dimmed row after the team's own, in one order (start, end, name), predecessors and successors alike, a whole project worded 'Project X'", () => {
    renderTimeline(viewOf());
    expect(headers()).toEqual(["tp-a", "tp-b", "px-earlyPlatform", "Project Whole", "px-latePlatform"]);
  });

  test("each is read-only: no row handle, a ghost bar saying it is linked to this team's work, the project and team as links, an empty estimate and menu holding the way to it", () => {
    renderTimeline(viewOf());
    expect(document.querySelectorAll("[data-row-handle]")).toHaveLength(2);
    const early = rowOf("px-early");
    const bar = within(early).getByRole("img", { name: "px-early, Platform, Taxes, 2042-01-19 to 2042-01-23, linked to this team's work, read-only" });
    expect(bar).toHaveAttribute("data-tone", "ghost");
    expect(bar).not.toHaveAttribute("data-critical");
    expect(within(early).getByRole("link", { name: "Open team Platform" })).toHaveAttribute("href", "/teams/2");
    expect(within(early).getByRole("link", { name: "Open project Taxes" })).toHaveAttribute("href", "/projects/8");
    expect(within(rowOf("Project Whole")).getByRole("img", { name: "Project Whole, 2042-02-12 to 2042-02-13, linked to this team's work, read-only" })).toBeInTheDocument();
    expect(within(rowOf("Project Whole")).getByRole("button", { name: "Operations for Whole" })).toBeInTheDocument();
    expect(within(early).getByRole("button", { name: "Operations for px-early" })).toBeInTheDocument();
    // the bar of a ghost row is not an editable control
    expect(screen.queryByRole("button", { name: /^px-early/ })).toBeNull();
  });

  test("the links' arrows end on the new rows: the violated one is red, the others plain; none is critical", () => {
    renderTimeline(viewOf());
    expect(arrows().sort()).toEqual([
      ["51", "true", null],
      ["52", "false", null],
      ["53", "false", null],
    ]);
  });

  test("with Critical path on, a linked-only row has an empty Slack cell (its own figure belongs to the chain's rows) and no emphasis", () => {
    renderTimeline(viewOf(), { criticalPath: true });
    expect(within(grid()).getAllByRole("columnheader").map((header) => header.textContent)).toContain("Slack");
    expect(within(rowOf("px-early")).getAllByRole("gridcell").slice(0, 4).map((cell) => cell.textContent)).toEqual(["Taxes", "", "", ""]);
    expect(within(rowOf("px-early")).getByRole("img", { name: /^px-early/ })).not.toHaveAttribute("data-critical");
  });

  test("a chain member keeps the chain's row (its Slack figure, its emphasis, its critical bar) and is never a second row; both kinds are ONE group in one order", () => {
    const member: TeamChainMember = { kind: "MILESTONE", id: 22, name: "px-early", projectId: 8, projectName: "Taxes", teamId: 2, teamName: "Platform", startDate: "2042-01-19", endDate: "2042-01-23", hops: 1, chainOf: [7] };
    const upstream: TeamChainMember = { ...member, id: 31, name: "px-chain", startDate: "2042-02-12", endDate: "2042-02-12", hops: 2 };
    renderTimeline(viewOf({ criticalChain: { members: [upstream, member], links: [], truncated: false } }), { criticalPath: true });
    expect(headers()).toEqual(["tp-a", "tp-b", "px-earlyPlatform", "px-chainPlatform", "Project Whole", "px-latePlatform"]);
    expect(bodyRows().filter((row) => row.textContent?.includes("px-early"))).toHaveLength(1);
    expect(within(rowOf("px-early")).getAllByRole("gridcell").slice(0, 4).map((cell) => cell.textContent)).toEqual(["Taxes", "", "0 critical path", ""]);
    expect(within(rowOf("px-early")).getByRole("img", { name: /on the critical chain of Invoices, read-only$/ })).toHaveAttribute("data-critical", "true");
    // the plain linked rows are not chain rows
    expect(within(rowOf("px-late")).getAllByRole("gridcell")[2].textContent).toBe("");
  });

  test("off (no linked rows): the DOM is the one a view without those links has (a link that is not violated adds no conflict, no arrow)", () => {
    const without = renderTimeline(viewOf({ dependencies: [] }), { on: false });
    const before = withoutGeneratedIds(without.container.innerHTML);
    without.unmount();
    const { container } = renderTimeline(viewOf({ dependencies: DEPENDENCIES.map((dependency) => ({ ...dependency, check: OK })) }), { on: false });
    expect(headers()).toEqual(["tp-a", "tp-b"]);
    expect(arrows()).toEqual([]);
    expect(withoutGeneratedIds(container.innerHTML)).toBe(before);
  });

  test("an undrawable link adds nothing: UNSCHEDULED, a far end without dates, an own end with no row", () => {
    const tray = milestone(3, "tp-tray");
    const unscheduled = linkOf(61, far("MILESTONE", 41, "px-unsched", "2042-02-16", "2042-02-17"), own(A), { check: { status: "UNSCHEDULED", shortfallDays: null, slackDays: null, requiredDate: null, actualDate: null } });
    const undated = linkOf(62, { ...far("MILESTONE", 42, "px-undated", "2042-02-16", "2042-02-17"), startDate: null, endDate: null }, own(B));
    const toTray = linkOf(63, far("MILESTONE", 43, "px-tray", "2042-02-16", "2042-02-17"), own(tray));
    renderTimeline(viewOf({ dependencies: [unscheduled, undated, toTray], unscheduled: [tray] }));
    expect(headers()).toEqual(["tp-a", "tp-b"]);
  });
});

describe("TeamTimeline with linked work and a cross-team run", () => {
  const RUN_OF = {
    teams: [
      block(1, "Payments", []),
      block(2, "Platform", [
        { milestoneId: 21, name: "px-late", projectId: 8, projectName: "Taxes", poolId: 1, estimateMd: 4, from: { start: "2042-02-16", end: "2042-02-17" }, to: { start: "2042-02-23", end: "2042-02-24" }, workingDays: 2, shiftDays: 5 },
        { milestoneId: 77, name: "px-run-only", projectId: 8, projectName: "Taxes", poolId: 1, estimateMd: 4, from: null, to: { start: "2042-02-02", end: "2042-02-03" }, workingDays: 2, shiftDays: null },
      ]),
    ],
    projects: [],
  };
  const ticked = new Set([21, 77]);
  const previewOf = (dependencies: ProjectDependency[]) => teamRunPreview({ teamId: 1, dependencies, run: RUN_OF, projects: [], selected: ticked, tickable: ticked, chainRows: new Set() });

  test("a run's move of a linked row lands on that row as the dashed bar (no second row); the run's other rows come after the group", () => {
    // the run names px-run-only through a link that is not drawable (UNSCHEDULED), so it stays a run-only row
    const hidden = linkOf(54, far("MILESTONE", 77, "px-run-only", "2042-02-02", "2042-02-03"), own(B), { check: { status: "UNSCHEDULED", shortfallDays: null, slackDays: null, requiredDate: null, actualDate: null } });
    const dependencies = [...DEPENDENCIES, hidden];
    renderTimeline(viewOf({ dependencies }), { run: previewOf(dependencies) });
    expect(headers()).toEqual(["tp-a", "tp-b", "px-earlyPlatform", "Project Whole", "px-latePlatform", "px-run-onlyPlatform"]);
    expect(bodyRows().filter((row) => row.textContent?.includes("px-late"))).toHaveLength(1);
    const late = rowOf("px-late");
    expect(within(late).getAllByRole("img")).toHaveLength(2);
    expect(within(late).getByRole("img", { name: "Proposed: px-late, 2042-02-23 to 2042-02-24, read-only" })).toHaveAttribute("data-tone", "proposal");
  });

  test("the same run with the toggle off keeps the run's own row for the linked milestone, so the toggle changes where it stands, not whether it is drawn", () => {
    renderTimeline(viewOf(), { on: false, run: previewOf(DEPENDENCIES) });
    expect(headers()).toContain("px-latePlatform");
    expect(within(rowOf("px-late")).getAllByRole("img")).toHaveLength(2);
  });
});
