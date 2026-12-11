import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { cleanup, screen, within } from "@testing-library/react";
import TeamTimeline, { TeamTray, type TeamActions } from "./TeamTimeline";
import TimelineDndContext from "./TimelineDndContext";
import type { DependencyEndpoint, ProjectDependency } from "../api/dependencies";
import type { ScheduleProposalMove, TeamMilestone, TeamView, WeekLoad } from "../api/teams";
import { withoutGeneratedIds } from "../test/generatedIds";
import { jsonResponse } from "../test/http";
import { renderWithProviders } from "../test/render";
import type { JiraLink } from "../api/roadmap";
import type { TeamChainMember } from "../api/teams";
import { block } from "../test/crossTeamRun";
import { teamRunPreview, type TeamRunPreview } from "../utils/teamRunPreview";
import type { JiraWindow } from "../utils/jiraBars";
import { makeScale, toEpochDay } from "../utils/timelineScale";

const milestone = (id: number, name: string, over: Partial<TeamMilestone> = {}): TeamMilestone => ({
  poolId: null, effectivePoolId: 1,
  jira: null,
  flags: [],
  slackDays: null,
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
const NEW_X = milestone(3, "tp-x");
const NEW_Y = milestone(4, "tp-y");

const week = (weekStart: string, load: number): WeekLoad => ({ weekStart, load, capacity: 10, overloaded: false, overloadMd: null, maxWip: 1, wipExceeded: false });

const viewOf = (over: Partial<TeamView> = {}): TeamView => ({
  jiraSites: [],
  revision: 10,
  team: {
    id: 1,
    name: "Payments",
    description: null,
    managerPersonId: 12,
    managerName: "Cara New",
    colour: "INDIGO",
    createdAt: 1,
    updatedAt: 2,
    can: { schedule: true, editCapacity: true, editOrder: true },
    flags: [],
  },
  order: { custom: false, revision: 4, milestoneIds: [] },
  capacity: { periods: [] },
  weeks: [week("2042-02-02", 8.5)],
  weeksTruncated: false,
  scheduled: [A, B],
  unscheduled: [NEW_X, NEW_Y],
  dependencies: [],
  idleGaps: [{ start: "2042-02-11", end: "2042-02-17", workingDays: 5 }],
  ...over,
});

const move = (milestoneId: number, name: string, over: Partial<ScheduleProposalMove> = {}): ScheduleProposalMove => ({
  milestoneId,
  name,
  projectId: 7,
  projectName: "Invoices",
  poolId: 1,
  estimateMd: 4,
  from: null,
  to: { start: "2042-01-07", end: "2042-01-10" },
  workingDays: 4,
  shiftDays: null,
  ...over,
});

const PROPOSED_WEEKS = [week("2042-01-07", 9)];
const PROPOSAL = {
  moves: [
    move(2, "tp-b", { from: { start: "2042-02-09", end: "2042-02-10" }, to: { start: "2042-01-15", end: "2042-01-16" }, workingDays: 2, shiftDays: -17 }),
    move(4, "tp-y"),
    move(3, "tp-x", { to: { start: "2042-01-07", end: "2042-01-08" }, workingDays: 2 }),
  ],
  weeks: PROPOSED_WEEKS,
};

const ACTIONS: TeamActions = { editSchedule: vi.fn(), unschedule: vi.fn(), pin: vi.fn(), schedule: vi.fn(), scheduleOnJira: vi.fn(), move: vi.fn(), moveTo: vi.fn() };

function renderTimeline(view: TeamView, proposal?: typeof PROPOSAL, criticalPath?: boolean, jira?: JiraWindow | null, run?: TeamRunPreview | null) {
  const scale = makeScale("week", { from: toEpochDay("2042-01-05"), to: toEpochDay("2042-02-22") }, 1);
  return renderWithProviders(
    <TimelineDndContext scale={scale} onSchedule={vi.fn(() => true)} onReorder={vi.fn(() => true)}>
      <TeamTimeline view={view} scale={scale} onZoomChange={vi.fn()} today="2042-01-06" busy={false} actions={ACTIONS} label="Team milestone timeline" proposal={proposal} criticalPath={criticalPath} jira={jira} run={run} />
      <TeamTray view={view} actions={ACTIONS} label="Unscheduled milestones of the team" previewing={proposal !== undefined} />
    </TimelineDndContext>,
  );
}

const grid = () => screen.getByRole("grid", { name: "Team milestone timeline" });
const bodyRows = () => within(grid()).getAllByRole("row").slice(1);
const rowOf = (name: string) => bodyRows().find((row) => row.textContent?.includes(name)) as HTMLElement;
const proposalBars = () => [...document.querySelectorAll('[data-tone="proposal"]')];

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(200, { items: [] }))));
  localStorage.setItem("astrolabe.auth.token", "fake-token");
  // Since 2.2.0 a first visit hides Estimate and Pool: these tests read the cells, so they start from the viewer who showed every column.
  localStorage.setItem("astrolabe.viewSettings.timeline.columns.team", JSON.stringify({ collapsed: false, hidden: [] }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("TeamTimeline without a proposal", () => {
  test("a milestone's name is a link to it on its project's page and is the name cell's one roving stop; the project's link is the next cell's", () => {
    renderTimeline(viewOf());
    const row = rowOf("tp-a");
    const name = within(row).getByRole("link", { name: "Open milestone tp-a" });
    expect(name).toHaveAttribute("href", "/projects/7?milestone=1");
    expect(name).toHaveTextContent("tp-a");
    expect(name).toHaveAttribute("data-grid-pos");
    expect(within(row).getByRole("link", { name: "Open project Invoices" })).toHaveAttribute("href", "/projects/7");
    // the tray's table has its own links (an ordinary tab stop each), the same destinations
    expect(within(screen.getByRole("table", { name: "Unscheduled milestones of the team" })).getByRole("link", { name: "Open milestone tp-x" })).toHaveAttribute("href", "/projects/7?milestone=3");
  });

  test("is the page it was: editable bars, the row handle, idle bands, the weekly strip, no proposal bar", () => {
    renderTimeline(viewOf());
    expect(bodyRows()).toHaveLength(2);
    expect(screen.getByRole("button", { name: /^tp-a, Invoices/ })).toBeInTheDocument();
    expect(screen.getByText("Weekly load")).toBeInTheDocument();
    expect(screen.queryByText("Proposed load")).toBeNull();
    expect(document.querySelectorAll('[data-band-tone="idle"]')).toHaveLength(1);
    expect(proposalBars()).toHaveLength(0);
    expect(document.querySelectorAll("[data-row-handle]")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /^Schedule tp-/ })[0]).toBeEnabled();
  });
});

describe("TeamTimeline previewing a proposal", () => {
  test("a moved milestone gets a second, proposal-toned bar in its row; the current bar stays but is read-only", () => {
    renderTimeline(viewOf(), PROPOSAL);
    const row = rowOf("tp-b");
    expect(within(row).getByRole("img", { name: "tp-b, Invoices, 2042-02-09 to 2042-02-10, 4 man-days, read-only" })).toBeInTheDocument();
    const proposed = within(row).getByRole("img", { name: "Proposed: tp-b, 2042-01-15 to 2042-01-16, read-only" });
    expect(proposed).toHaveAttribute("data-tone", "proposal");
    // an unmoved row gets only its (read-only) current bar
    expect(within(rowOf("tp-a")).queryByRole("img", { name: /^Proposed/ })).toBeNull();
    expect(within(rowOf("tp-a")).getByRole("img", { name: /^tp-a, Invoices/ })).toBeInTheDocument();
  });

  test("tray milestones the proposal schedules get rows APPENDED in the tray's order with only the proposal bar and a '(new)' mark", () => {
    renderTimeline(viewOf(), PROPOSAL);
    const rows = bodyRows();
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => /tp-[a-z]/.exec(row.textContent ?? "")?.[0])).toEqual(["tp-a", "tp-b", "tp-x", "tp-y"]);
    const appended = rowOf("tp-x");
    expect(within(appended).getByText("(new)")).toBeInTheDocument();
    expect(within(appended).getAllByRole("img")).toHaveLength(1);
    expect(within(appended).getByRole("img", { name: "Proposed: tp-x, 2042-01-07 to 2042-01-08, read-only" })).toHaveAttribute("data-tone", "proposal");
    expect(proposalBars()).toHaveLength(3);
  });

  test("the strip is overridden with the proposed load under its own caption", () => {
    renderTimeline(viewOf(), PROPOSAL);
    expect(screen.getByText("Proposed load")).toBeInTheDocument();
    expect(screen.queryByText("Weekly load")).toBeNull();
    expect(document.querySelector('[data-week="2042-01-07"]')).not.toBeNull();
    // the CURRENT week row is not drawn
    expect(document.querySelector('[data-week="2042-02-02"]')).toBeNull();
  });

  test("the idle bands are hidden, the bars have no handles and the rows no drag handle; the menu offers only the project", async () => {
    const user = userEvent.setup();
    renderTimeline(viewOf(), PROPOSAL);
    expect(document.querySelectorAll("[data-band-tone]")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /^Resize/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^tp-a, Invoices/ })).toBeNull();
    expect(document.querySelector("[data-row-handle]")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Operations for tp-a" }));
    expect(screen.getByRole("menuitem", { name: "Open project Invoices" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /schedule/i })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /Move up/ })).toBeNull();
  });

  test("the tray's Schedule buttons are disabled while previewing", () => {
    renderTimeline(viewOf(), PROPOSAL);
    for (const button of screen.getAllByRole("button", { name: /^Schedule tp-/ })) expect(button).toBeDisabled();
  });

  test("a move whose milestone has no row in the view (it left the team meanwhile) draws nothing", () => {
    renderTimeline(viewOf(), { moves: [move(99, "tp-gone")], weeks: [] });
    expect(proposalBars()).toHaveLength(0);
    expect(bodyRows()).toHaveLength(2);
  });
});

describe("TeamTimeline with a baseline (v0.9)", () => {
  const baseline = {
    id: 5,
    name: "Q1",
    planRevision: 4,
    milestones: [
      { milestoneId: 1, teamIdThen: 1, start: "2042-01-26", end: "2042-01-30", estimateMd: 4, movement: { kind: "MOVED" as const, startDays: 5, endDays: 5, estimateDelta: 0 } },
      { milestoneId: 3, teamIdThen: 1, start: "2042-02-16", end: "2042-02-18", estimateMd: 4, movement: { kind: "UNSCHEDULED" as const, startDays: null, endDays: null, estimateDelta: 0 } },
    ],
    removed: [{ milestoneId: 8, projectId: 7, name: "tp-gone", teamId: 1, teamName: "Payments", estimateMd: 2, start: "2042-02-02", end: "2042-02-03" }],
    capacity: { captured: false, periods: [] },
  };
  const shadows = () => [...document.querySelectorAll('[data-tone="baseline"]')];

  test("without a baseline nothing changes: no shadow bar, the rows are the schedule's", () => {
    renderTimeline(viewOf());
    expect(shadows()).toHaveLength(0);
    expect(bodyRows()).toHaveLength(2);
  });

  test("a shadow bar follows the current bar in its row; the appended rows come after the scheduled ones and are read-only with a menu of one item", () => {
    renderTimeline(viewOf({ baseline }));
    expect(shadows()).toHaveLength(3);
    const row = rowOf("tp-a");
    expect(within(row).getByRole("img", { name: /^Baseline: tp-a, 2042-01-26 to 2042-01-30, 5 working days later \(start and end\), read-only$/ })).toBeInTheDocument();
    // the current bar stays editable
    expect(within(row).getByRole("button", { name: /^tp-a, Invoices/ })).toBeInTheDocument();
    expect(bodyRows().map((r) => /tp-[a-z]+/.exec(r.textContent ?? "")?.[0])).toEqual(["tp-a", "tp-b", "tp-gone", "tp-x"]);
    expect(rowOf("tp-gone")).toHaveTextContent("tp-gone (removed)");
    expect(rowOf("tp-b")).toHaveTextContent("tp-b (new since the baseline)");
    expect(within(rowOf("tp-gone")).queryByRole("button", { name: /^tp-gone, / })).toBeNull();
  });

  test("it coexists with a proposal preview: three bars in a row, the tones tell them apart", () => {
    renderTimeline(viewOf({ baseline }), PROPOSAL);
    const row = rowOf("tp-b");
    expect(within(row).getAllByRole("img").map((bar) => bar.getAttribute("data-tone"))).toEqual([null, "proposal"]);
    const a = rowOf("tp-a");
    expect(within(a).getAllByRole("img").map((bar) => bar.getAttribute("data-tone"))).toEqual([null, "baseline"]);
    expect(proposalBars()).toHaveLength(3);
    expect(shadows()).toHaveLength(3);
  });
});

describe("TeamTimeline with the critical path (1.7)", () => {
  const endOf = (m: TeamMilestone): DependencyEndpoint => ({
    kind: "MILESTONE",
    id: m.id,
    name: m.name,
    projectId: m.projectId,
    projectName: m.projectName,
    teamId: 1,
    teamName: "Payments",
    startDate: m.startDate,
    endDate: m.endDate,
  });
  const linkOf = (id: number, from: TeamMilestone, to: TeamMilestone, over: Partial<ProjectDependency> = {}): ProjectDependency => ({
    id,
    predecessor: endOf(from),
    successor: endOf(to),
    type: "FS",
    lagDays: 0,
    check: { status: "OK", shortfallDays: null, slackDays: 0, requiredDate: "2042-02-09", actualDate: "2042-02-09" },
    critical: false,
    can: { edit: false, delete: false },
    ...over,
  });
  // tp-a drives its project's end (slack 0, critical) and tp-b has 3 working days; the link a -> b is critical, the one b -> a (a cycle in a fixture is fine: it is only drawn) is not.
  const CA = { ...A, slackDays: 0, critical: true };
  const CB = { ...B, slackDays: 3, critical: false };
  const critical = () => viewOf({ scheduled: [CA, CB], dependencies: [linkOf(41, CA, CB, { critical: true }), linkOf(42, CB, CA)] });
  const dom = (container: HTMLElement) => withoutGeneratedIds(container.innerHTML);

  test("off: no Slack column, no emphasis, no critical arrow, the bar names as before - and the DOM equals the one without any critical data", () => {
    const stripped = () => viewOf({ scheduled: [A, B], dependencies: [linkOf(41, CA, CB), linkOf(42, CB, CA)] });
    const plain = renderTimeline(stripped());
    const before = dom(plain.container);
    plain.unmount();
    const { container } = renderTimeline(critical());
    expect(within(grid()).queryByRole("columnheader", { name: "Slack" })).toBeNull();
    expect(document.querySelector("[data-critical]")).toBeNull();
    expect(screen.getByRole("button", { name: /^tp-a, Invoices/ })).not.toHaveAccessibleName(/critical/);
    expect(dom(container)).toBe(before);
  });

  test("on: a Slack column before Operations; a critical row reads 0 plus the hidden words, the other its working days", () => {
    renderTimeline(critical(), undefined, true);
    expect(within(grid()).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Milestone", "Project", "Estimate", "Slack", "Operations"]);
    // the name is the row header: project, estimate, slack, operations
    expect(within(rowOf("tp-a")).getAllByRole("gridcell")[2].textContent).toBe("0 critical path");
    expect(within(rowOf("tp-b")).getAllByRole("gridcell")[2].textContent).toBe("3 working days");
  });

  test("on: only the critical milestone's bar is emphasised and its accessible name says so, after any conflict count", () => {
    renderTimeline(critical(), undefined, true);
    const a = screen.getByRole("button", { name: /^tp-a, Invoices/ });
    expect(a).toHaveAttribute("data-critical", "true");
    expect(a).toHaveAccessibleName("tp-a, Invoices, 2042-02-02 to 2042-02-06, 4 man-days, on the critical path");
    expect(screen.getByRole("button", { name: /^tp-b, Invoices/ })).not.toHaveAttribute("data-critical");
  });

  test("on: only the arrow of the critical link is flagged", () => {
    renderTimeline(critical(), undefined, true);
    expect([...document.querySelectorAll("[data-arrow]")].map((arrow) => [arrow.getAttribute("data-arrow"), arrow.getAttribute("data-critical")])).toEqual([
      ["41", "true"],
      ["42", null],
    ]);
  });

  test("on: a tray milestone a preview appends has an empty Slack cell, in line with the other rows", () => {
    renderTimeline(critical(), PROPOSAL, true);
    expect(within(rowOf("tp-x")).getAllByRole("gridcell")[2].textContent).toBe("");
    expect(within(rowOf("tp-x")).getAllByRole("gridcell")).toHaveLength(within(rowOf("tp-a")).getAllByRole("gridcell").length);
  });
});

describe("TeamTimeline with tray milestones that Jira dates (1.16)", () => {
  const WINDOW: JiraWindow = { from: "2041-02-02", to: "2043-02-10" };
  const link = (key: string, start: string | null, end: string | null): JiraLink => ({ bindingId: 1, connectionId: 1, issueKey: key, start, end, rollup: null });
  const X = { ...NEW_X, jira: link("E2E-8", "2042-02-16", "2042-02-20") };
  const Y = { ...NEW_Y, jira: link("E2E-9", "2042-02-12", "2042-02-13") };
  const MARK = "(unscheduled; dates from Jira)";
  const jiraBars = () => [...document.querySelectorAll('[data-tone="jira"]')].map((bar) => bar.getAttribute("aria-label"));
  const baseline = {
    id: 5,
    name: "Q1",
    planRevision: 4,
    milestones: [{ milestoneId: 3, teamIdThen: 1, start: "2042-02-16", end: "2042-02-18", estimateMd: 4, movement: { kind: "UNSCHEDULED" as const, startDays: null, endDays: null, estimateDelta: 0 } }],
    removed: [],
    capacity: { captured: false, periods: [] },
  };

  /** The team view of a caller who may not schedule (1.16's rows: "Open project" only). */
  const readOnly = (over: Partial<TeamView> = {}) => {
    const view = viewOf(over);
    return { ...view, team: { ...view.team, can: { ...view.team.can, schedule: false } } };
  };

  test("each gets a dimmed row after the scheduled ones, in (start, end, name) order, with the mark, the project, the estimate and one Jira bar; the menu holds only the project (no right to schedule)", async () => {
    const user = userEvent.setup();
    renderTimeline(readOnly({ unscheduled: [X, Y] }), undefined, undefined, WINDOW);
    expect(bodyRows().map((row) => /tp-[a-z]/.exec(row.textContent ?? "")?.[0])).toEqual(["tp-a", "tp-b", "tp-y", "tp-x"]);
    const row = rowOf("tp-y");
    expect(row).toHaveTextContent(`tp-y ${MARK}`);
    expect(row).toHaveTextContent("Invoices");
    expect(row).toHaveTextContent("4 man-days");
    expect(within(row).getAllByRole("img").map((bar) => bar.getAttribute("data-tone"))).toEqual(["jira"]);
    expect(jiraBars()).toEqual(["Jira E2E-9: 2042-02-12 to 2042-02-13, read-only", "Jira E2E-8: 2042-02-16 to 2042-02-20, read-only"]);
    await user.click(within(row).getByRole("button", { name: "Operations for tp-y" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(["Open project"]);
  });

  test("with the team's can.schedule the menu is named apart and holds the item, a divider and the project; the click asks for exactly that milestone", async () => {
    const user = userEvent.setup();
    vi.mocked(ACTIONS.scheduleOnJira).mockClear();
    renderTimeline(viewOf({ unscheduled: [X, Y] }), undefined, undefined, WINDOW);
    const row = rowOf("tp-y");
    expect(within(row).queryByRole("button", { name: "Operations for tp-y" })).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Operations for tp-y (dates from Jira)" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Schedule on Jira's dates", "Open project"]);
    expect(items[0]).toHaveAccessibleName("Schedule on Jira's dates: tp-y, 2042-02-12 to 2042-02-13");
    expect(document.querySelectorAll(".mantine-Menu-divider")).toHaveLength(1);
    await user.click(items[0]);
    expect(ACTIONS.scheduleOnJira).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
  });

  test("the baseline's 'unscheduled since' row that carries the Jira bar has the item too; a reversed pair has none", async () => {
    const user = userEvent.setup();
    const reversed = { ...NEW_Y, jira: link("E2E-9", "2042-02-13", "2042-02-12") };
    renderTimeline(viewOf({ unscheduled: [X, reversed], baseline }), undefined, undefined, WINDOW);
    expect(within(rowOf("tp-x")).getByRole("button", { name: "Operations for tp-x (dates from Jira)" })).toBeInTheDocument();
    // tp-y's pair is reversed: its dashed bar is still drawn on a row of its own, but there are no usable dates to write - 1.16's menu
    await user.click(within(rowOf("tp-y")).getByRole("button", { name: "Operations for tp-y" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(["Open project"]);
  });

  test("while a proposal previews, and for a team the caller may not schedule, the rows keep 1.16's menu", () => {
    renderTimeline(viewOf({ unscheduled: [X, Y] }), PROPOSAL, undefined, WINDOW);
    expect(screen.queryByRole("button", { name: /\(dates from Jira\)/ })).toBeNull();
    cleanup();
    renderTimeline(readOnly({ unscheduled: [X, Y] }), undefined, undefined, WINDOW);
    expect(screen.queryByRole("button", { name: /\(dates from Jira\)/ })).toBeNull();
  });

  test("a milestone the baseline appended as 'unscheduled since' gets its Jira bar on THAT row: one row, two bars, and no row of its own", () => {
    renderTimeline(viewOf({ unscheduled: [X, Y], baseline }), undefined, undefined, WINDOW);
    const rows = bodyRows().map((row) => /tp-[a-z]/.exec(row.textContent ?? "")?.[0]);
    expect(rows).toEqual(["tp-a", "tp-b", "tp-x", "tp-y"]);
    expect(rowOf("tp-x")).toHaveTextContent("tp-x (unscheduled since the baseline)");
    expect(rowOf("tp-x")).not.toHaveTextContent(MARK);
    expect(within(rowOf("tp-x")).getAllByRole("img").map((bar) => bar.getAttribute("data-tone"))).toEqual(["baseline", "jira"]);
    expect(rowOf("tp-y")).toHaveTextContent(MARK);
  });

  test("the rows come before a preview's appended rows, which are untouched and carry no Jira bar", () => {
    renderTimeline(viewOf({ unscheduled: [X, Y] }), PROPOSAL, undefined, WINDOW);
    const rows = bodyRows();
    // the Jira rows (tp-y then tp-x), then the preview's rows for the tray (tp-x, tp-y in the tray's order)
    expect(rows.map((row) => /tp-[a-z]/.exec(row.textContent ?? "")?.[0])).toEqual(["tp-a", "tp-b", "tp-y", "tp-x", "tp-x", "tp-y"]);
    expect(rows.slice(4).map((row) => within(row).getAllByRole("img").map((bar) => bar.getAttribute("data-tone")))).toEqual([["proposal"], ["proposal"]]);
    expect(rows.slice(4).every((row) => row.textContent?.includes("(new)"))).toBe(true);
  });

  test("no `jira` window (the toggle off or none passed), one date, or a range outside the window: no row", () => {
    renderTimeline(viewOf({ unscheduled: [X, Y] }));
    expect(bodyRows()).toHaveLength(2);
    expect(jiraBars()).toEqual([]);
    cleanup();
    renderTimeline(viewOf({ unscheduled: [X, Y] }), undefined, undefined, null);
    expect(bodyRows()).toHaveLength(2);
    cleanup();
    const odd = { ...NEW_X, jira: link("E2E-8", "2042-02-16", null) };
    const far = { ...NEW_Y, jira: link("E2E-9", "2050-02-12", "2050-02-13") };
    renderTimeline(viewOf({ unscheduled: [odd, far, milestone(5, "tp-z")] }), undefined, undefined, WINDOW);
    expect(bodyRows()).toHaveLength(2);
    expect(jiraBars()).toEqual([]);
  });

  test("the Flags and Slack cells of the row are empty and line up with the other rows", () => {
    const linked = { ...A, jira: link("E2E-1", "2042-02-02", "2042-02-06") };
    renderTimeline(viewOf({ scheduled: [linked, B], unscheduled: [Y] }), undefined, true, WINDOW);
    expect(within(rowOf("tp-y")).getAllByRole("gridcell")).toHaveLength(within(rowOf("tp-a")).getAllByRole("gridcell").length);
    expect(within(grid()).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Milestone", "Project", "Estimate", "Flags", "Slack", "Operations"]);
    // the Flags and Slack cells hold nothing (the name and the project are links now, the tray milestone being a live one)
    expect(within(rowOf("tp-y")).getAllByRole("gridcell").slice(2, 4).map((cell) => cell.textContent)).toEqual(["", ""]);
    expect(rowOf("tp-y").querySelector("[data-flags]")).toBeNull();
  });
});

describe("TeamTimeline with a cross-team run planned from the page (1.38)", () => {
  const other = (kind: "MILESTONE" | "PROJECT", id: number, name: string, teamId: number | null): DependencyEndpoint => ({
    kind,
    id,
    name,
    projectId: kind === "PROJECT" ? id : 8,
    projectName: kind === "PROJECT" ? name : "Taxes",
    teamId,
    teamName: teamId === null ? null : "Platform",
    startDate: "2042-02-16",
    endDate: "2042-02-17",
  });
  const own = (m: TeamMilestone): DependencyEndpoint => ({ kind: "MILESTONE", id: m.id, name: m.name, projectId: m.projectId, projectName: m.projectName, teamId: 1, teamName: "Payments", startDate: m.startDate, endDate: m.endDate });
  const linkTo = (id: number, from: DependencyEndpoint, to: TeamMilestone, over: Partial<ProjectDependency> = {}): ProjectDependency => ({
    id,
    predecessor: from,
    successor: own(to),
    type: "FS",
    lagDays: 0,
    check: { status: "OK", shortfallDays: null, slackDays: 0, requiredDate: "2042-02-09", actualDate: "2042-02-09" },
    critical: false,
    can: { edit: false, delete: false },
    ...over,
  });
  const MS = other("MILESTONE", 21, "px-linked", 2);
  const WHOLE = other("PROJECT", 9, "Whole", null);
  const dependencies = [linkTo(51, MS, B), linkTo(52, WHOLE, A)];
  const RUN_OF = {
    teams: [
      block(1, "Payments", [move(2, "tp-b", { from: { start: "2042-02-09", end: "2042-02-10" }, to: { start: "2042-01-15", end: "2042-01-16" }, workingDays: 2, shiftDays: -17 })]),
      block(2, "Platform", [move(21, "px-linked", { projectId: 8, projectName: "Taxes", from: { start: "2042-02-16", end: "2042-02-17" }, to: { start: "2042-02-23", end: "2042-02-24" } }), move(22, "px-unlinked", { projectId: 8, projectName: "Taxes", to: { start: "2042-02-02", end: "2042-02-03" } })]),
    ],
    projects: [{ projectId: 9, name: "Whole", before: { start: "2042-02-16", end: "2042-02-27" }, after: { start: "2042-02-23", end: "2042-03-06" }, endShiftDays: 5 }],
  };
  const previewOf = (over: Partial<Parameters<typeof teamRunPreview>[0]> = {}) =>
    teamRunPreview({ teamId: 1, dependencies, run: RUN_OF, projects: RUN_OF.projects, selected: new Set([2, 21]), tickable: new Set([2, 21]), chainRows: new Set(), ...over });

  test("a linked milestone the run moves and a linked project each get a dimmed row after the team's own, the ghost bar where it stands and the dashed bar where the run puts it; an unlinked move gets none", () => {
    renderTimeline(viewOf({ dependencies }), PROPOSAL, undefined, undefined, previewOf());
    const rows = bodyRows();
    expect(rows.map((row) => row.querySelector('[role="rowheader"]')?.textContent)).toEqual(["tp-a", "tp-b", "px-linkedPlatform", "Project Whole", "tp-x (new)", "tp-y (new)"]);
    const linked = rowOf("px-linked");
    expect(within(linked).getByRole("img", { name: "px-linked, Platform, Taxes, 2042-02-16 to 2042-02-17, linked to this team's work, read-only" })).toHaveAttribute("data-tone", "ghost");
    expect(within(linked).getByRole("img", { name: "Proposed: px-linked, 2042-02-23 to 2042-02-24, read-only" })).toHaveAttribute("data-tone", "proposal");
    const project = rowOf("Project Whole");
    expect(within(project).getByRole("img", { name: "Project Whole, 2042-02-16 to 2042-02-27, linked to this team's work, read-only" })).toBeInTheDocument();
    expect(within(project).getByRole("img", { name: "Proposed: Whole, 2042-02-23 to 2042-03-06, read-only" })).toHaveAttribute("data-tone", "proposal");
    expect(screen.queryByText("px-unlinked")).toBeNull();
    // the name leads to the milestone, the team after it to the team (the cell's one stop)
    expect(within(linked).getByRole("link", { name: "Open team Platform" })).toBeInTheDocument();
  });

  test("the links' arrows reach the new rows, onto the team's own bars", () => {
    renderTimeline(viewOf({ dependencies }), PROPOSAL, undefined, undefined, previewOf());
    expect([...document.querySelectorAll("[data-arrow]")].map((arrow) => arrow.getAttribute("data-arrow")).sort()).toEqual(["51", "52"]);
  });

  test("without a run (or with none open) no row, bar or arrow is added", () => {
    renderTimeline(viewOf({ dependencies }), PROPOSAL, undefined, undefined, null);
    expect(bodyRows()).toHaveLength(4);
    expect(document.querySelectorAll("[data-arrow]")).toHaveLength(0);
  });

  test("an unticked move keeps its row and ghost bar but loses the dashed bar; a project the ticked moves no longer move does too", () => {
    renderTimeline(viewOf({ dependencies }), PROPOSAL, undefined, undefined, previewOf({ selected: new Set([2]), projects: [] }));
    expect(within(rowOf("px-linked")).getAllByRole("img")).toHaveLength(1);
    expect(within(rowOf("Project Whole")).getAllByRole("img")).toHaveLength(1);
  });

  test("a critical-chain row the run moves takes the dashed bar instead of a second row", () => {
    const member: TeamChainMember = { kind: "MILESTONE", id: 21, name: "px-linked", projectId: 8, projectName: "Taxes", teamId: 2, teamName: "Platform", startDate: "2042-02-16", endDate: "2042-02-17", hops: 1, chainOf: [7] };
    const chained = viewOf({ dependencies, criticalChain: { members: [member], links: [], truncated: false } });
    renderTimeline(chained, PROPOSAL, true, undefined, previewOf({ chainRows: new Set(["ghost:m:21"]) }));
    expect(bodyRows().filter((row) => row.textContent?.includes("px-linked"))).toHaveLength(1);
    const row = rowOf("px-linked");
    expect(within(row).getAllByRole("img")).toHaveLength(2);
    expect(within(row).getByRole("img", { name: "Proposed: px-linked, 2042-02-23 to 2042-02-24, read-only" })).toHaveAttribute("data-tone", "proposal");
    expect(document.querySelectorAll('[data-arrow="51"]')).toHaveLength(1);
  });
});
