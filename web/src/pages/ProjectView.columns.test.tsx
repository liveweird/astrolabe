import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import ProjectView from "./ProjectView";
import type { Movement } from "../api/baselines";
import type { ProjectDependency } from "../api/dependencies";
import type { ProjectMilestone, ProjectView as ProjectViewDocument } from "../api/milestones";
import { block, move as proposalMove, RUN_URL, TEAMS_URL } from "../test/crossTeamRun";
import { jsonResponse } from "../test/http";
import { renderWithProviders } from "../test/render";

// The project page's hideable columns (1.34, timeline.md "Hidden columns"): the menu offers Team, Estimate, Flags and Slack (the last two only while they
// exist), Milestone and Operations never leave, the choice is remembered under `columns.project`, and a hidden column is a hole: baseline rows,
// ghost rows and arrows are drawn as before.

const KEY = "astrolabe.viewSettings.timeline.columns.project";
const CRITICAL_KEY = "astrolabe.viewSettings.timeline.criticalPath";
const BASELINE_KEY = "astrolabe.viewSettings.timeline.baseline";

const milestone = (id: number, name: string, over: Partial<ProjectMilestone> = {}): ProjectMilestone => ({
  poolId: null, effectivePoolId: 1,
  jira: null,
  flags: [],
  id,
  projectId: 7,
  name,
  description: null,
  teamId: 3,
  teamName: "Backend",
  estimateMd: 5,
  startDate: "2027-01-11",
  endDate: "2027-01-15",
  createdAt: 1,
  updatedAt: 2,
  slackDays: 2,
  critical: false,
  pinned: false,
  can: { edit: true, delete: true, schedule: true },
  ...over,
});

const LINKED = { bindingId: 6, connectionId: 1, issueKey: "E2E-3", start: null, end: null, rollup: null };
const ALPHA = milestone(1, "Alpha");
const BETA = milestone(2, "Beta", { startDate: "2027-01-18", endDate: "2027-01-22" });

const end = (m: ProjectMilestone) => ({ kind: "MILESTONE" as const, id: m.id, name: m.name, projectId: 7, projectName: "Invoices", teamId: 3, teamName: "Backend", startDate: m.startDate, endDate: m.endDate });
const LINK: ProjectDependency = {
  id: 31,
  predecessor: end(ALPHA),
  successor: end(BETA),
  type: "FS",
  lagDays: 0,
  check: { status: "OK", shortfallDays: null, slackDays: 0, requiredDate: "2027-01-18", actualDate: "2027-01-18" },
  critical: false,
  can: { edit: true, delete: true },
};

const move = (kind: Movement["kind"], startDays: number | null, endDays: number | null): Movement => ({ kind, startDays, endDays, estimateDelta: 0 });

const viewOf = (over: Partial<ProjectViewDocument> = {}): ProjectViewDocument => ({
  revision: 10,
  jiraSites: [],
  project: {
    poolId: 1,
    jira: null,
    flags: [],
    id: 7,
    programId: 70,
    workStreamId: 700,
    programName: "Billing",
    workStreamName: "Platform",
    name: "Invoices",
    description: null,
    ownerPersonId: 5,
    ownerName: "Ola Owner",
    targetStart: null,
    targetEnd: null,
    createdAt: 1,
    updatedAt: 2,
    can: { edit: true, delete: true, editTargetWindow: true, createMilestone: true, createDependency: true },
  },
  span: { start: "2027-01-11", end: "2027-01-22" },
  drift: null,
  scheduled: [ALPHA, BETA],
  unscheduled: [],
  dependencies: [],
  idleGaps: [],
  criticalPath: { upstream: [], upstreamTruncated: false },
  criticalChain: { members: [], links: [], truncated: false },
  ...over,
});

/** The view with `?baseline=5`: Alpha slipped, "Gone" was deleted since (an appended row). */
const withBaseline = (view: ProjectViewDocument): ProjectViewDocument => ({
  ...view,
  baseline: {
    id: 5,
    name: "Q1 plan",
    planRevision: 4,
    project: { span: { start: "2027-01-04", end: "2027-01-22" }, movement: move("MOVED", 0, 5) },
    milestones: [
      { milestoneId: 1, teamIdThen: 3, start: "2027-01-04", end: "2027-01-08", estimateMd: 5, movement: move("MOVED", 5, 5) },
      { milestoneId: 2, teamIdThen: 3, start: "2027-01-18", end: "2027-01-22", estimateMd: 5, movement: move("UNCHANGED", 0, 0) },
    ],
    removed: [{ milestoneId: 9, projectId: 7, name: "Gone", teamId: 3, teamName: "Backend", estimateMd: 2, start: "2027-01-25", end: "2027-01-26" }],
  },
});

const pool = (id: number, name: string, isDefault: boolean) => ({ id, name, description: null, isDefault, createdAt: 1, updatedAt: 1 });
const TWO_POOLS = [pool(1, "Product", true), pool(2, "Maintenance", false)];

/** A run that places the tray's "Rollout" (pool 2) and moves Alpha: the page previews it with a summary row, dashed bars and a "(new)" row. */
const RUN = {
  revision: 10,
  asOf: "2027-01-04",
  passes: 1,
  settled: true,
  scopeHash: "b".repeat(64),
  teams: [block(3, "Backend", [proposalMove(1, "Alpha", "2027-01-18", "2027-01-22", { from: { start: "2027-01-11", end: "2027-01-15" }, shiftDays: 5 }), proposalMove(3, "Rollout", "2027-01-25", "2027-01-29")])],
  projects: [{ projectId: 7, name: "Invoices", before: { start: "2027-01-11", end: "2027-01-22" }, after: { start: "2027-01-18", end: "2027-01-29" }, endShiftDays: 5 }],
};

let view: ProjectViewDocument;
let pools = [pool(1, "Product", true)];
/** While set, the registry read waits for it. */
let registryGate: Promise<void> | null = null;

beforeEach(() => {
  view = viewOf();
  pools = [pool(1, "Product", true)];
  registryGate = null;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      if (url === TEAMS_URL) return Promise.resolve(jsonResponse(200, { items: [{ id: 3, name: "Backend" }], truncated: false }));
      if (url === RUN_URL && init?.method === "POST") return Promise.resolve(jsonResponse(200, RUN));
      if (url.startsWith("/api/v1/views/project/7")) return Promise.resolve(jsonResponse(200, url.endsWith("?baseline=5") ? withBaseline(view) : view));
      if (url === "/api/v1/capacity-pools") return (registryGate ?? Promise.resolve()).then(() => jsonResponse(200, { items: pools }));
      if (url === "/api/v1/public-holidays") return Promise.resolve(jsonResponse(200, { items: [] }));
      if (url === "/api/v1/baselines") return Promise.resolve(jsonResponse(200, { items: [{ id: 5, name: "Q1 plan", description: null, planRevision: 4, createdAt: 1, createdBy: null, milestoneCount: 2, projectCount: 1 }], can: { manage: false } }));
      return Promise.resolve(jsonResponse(404, { title: "Not Found", status: 404 }));
    }),
  );
  localStorage.setItem("astrolabe.auth.token", "fake-token");
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const renderPage = () => renderWithProviders(<Routes><Route path="/projects/:id" element={<ProjectView />} /></Routes>, { route: "/projects/7" });
const timeline = () => screen.findByRole("grid", { name: "Milestone timeline" });
const headers = (grid: HTMLElement) => within(grid).getAllByRole("columnheader").map((header) => header.textContent);
const toggle = () => screen.getByRole("button", { name: /^(Hide|Show) columns$/ });
const chevron = () => screen.getByRole("button", { name: /^Choose columns/ });
const arrows = () => document.querySelectorAll("[data-arrow]").length;
/** The cells of every body row: the left cells (row header and grid cells) plus the track. */
const cellCounts = (grid: HTMLElement) => within(grid).getAllByRole("row").slice(1).map((row) => row.querySelectorAll('[role="rowheader"], [role="gridcell"]').length);

async function menuItems(user: ReturnType<typeof userEvent.setup>) {
  await user.click(chevron());
  const menu = await screen.findByRole("menu", { name: /^Choose columns/ });
  return within(menu).getAllByRole("menuitemcheckbox");
}

describe("the project page's hideable columns", () => {
  test("the menu offers Team and Estimate; Milestone and Operations are never in it, and a first visit writes nothing", async () => {
    const user = userEvent.setup();
    renderPage();
    const grid = await timeline();
    expect(headers(grid)).toEqual(["Milestone", "Team", "Estimate", "Operations"]);
    const items = await menuItems(user);
    expect(items.map((item) => [item.textContent, item.getAttribute("aria-checked")])).toEqual([["Team", "true"], ["Estimate", "true"]]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  test("Flags is offered while a scheduled milestone is linked, and Slack while Critical path is on, each in its column's place", async () => {
    const user = userEvent.setup();
    view = viewOf({ scheduled: [{ ...ALPHA, jira: LINKED }, BETA] });
    localStorage.setItem(CRITICAL_KEY, "true");
    renderPage();
    const grid = await timeline();
    expect(headers(grid)).toEqual(["Milestone", "Team", "Estimate", "Flags", "Slack", "Operations"]);
    expect((await menuItems(user)).map((item) => item.textContent)).toEqual(["Team", "Estimate", "Flags", "Slack"]);
  });

  test("Pool is drawn only while the rows name two or more effective pools, after Estimate, with \"own\" on an override, and hides through the menu", async () => {
    const user = userEvent.setup();
    pools = TWO_POOLS;
    view = viewOf({ scheduled: [ALPHA, { ...BETA, poolId: 2, effectivePoolId: 2 }] });
    renderPage();
    const grid = await timeline();
    expect(headers(grid)).toEqual(["Milestone", "Team", "Estimate", "Pool", "Operations"]);
    const alpha = within(grid).getByRole("row", { name: /Alpha/ });
    const beta = within(grid).getByRole("row", { name: /Beta/ });
    await waitFor(() => expect(within(beta).getByText("Maintenance")).toBeInTheDocument());
    expect(within(alpha).getByText("Product")).toBeInTheDocument();
    // the override says so in words; the inheriting row does not
    expect(within(beta).getByText("own")).toBeInTheDocument();
    // the word is for the eye; assistive technology hears the full phrase
    expect(within(beta).getByText("This milestone has its own pool, not its project's")).toBeInTheDocument();
    expect(within(alpha).queryByText("own")).not.toBeInTheDocument();
    const items = await menuItems(user);
    expect(items.map((item) => [item.textContent, item.getAttribute("aria-checked")])).toEqual([["Team", "true"], ["Estimate", "true"], ["Pool", "true"]]);
    await user.click(items[2]);
    expect(headers(grid)).toEqual(["Milestone", "Team", "Estimate", "Operations"]);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({ collapsed: false, hidden: ["pool"] });
    expect(within(grid).queryByText("own")).not.toBeInTheDocument();
  });

  test("the facts line says nothing of the pool until the registry has named it", async () => {
    let release: () => void = () => undefined;
    registryGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    pools = TWO_POOLS;
    renderPage();
    await timeline();
    expect(screen.queryByText(/Pool:/)).not.toBeInTheDocument();
    release();
    expect(await screen.findByText(/Pool: Product/)).toBeInTheDocument();
  });

  test("with the pool column, a baseline, the critical path, a dependency ghost and a proposal's rows, every row has the drawn columns plus the track", async () => {
    const user = userEvent.setup();
    pools = TWO_POOLS;
    const outside = { kind: "MILESTONE" as const, id: 80, name: "Outside", projectId: 8, projectName: "Taxes", teamId: 4, teamName: "Other", startDate: "2027-01-04", endDate: "2027-01-08" };
    const ghostLink: ProjectDependency = { ...LINK, id: 32, predecessor: outside, successor: end(ALPHA) };
    const rollout = milestone(3, "Rollout", { startDate: null, endDate: null, poolId: 2, effectivePoolId: 2 });
    view = viewOf({ scheduled: [ALPHA, { ...BETA, poolId: 2, effectivePoolId: 2 }], unscheduled: [rollout], dependencies: [LINK, ghostLink] });
    localStorage.setItem(CRITICAL_KEY, "true");
    localStorage.setItem(BASELINE_KEY, "5");
    renderPage();
    const grid = await timeline();
    await waitFor(() => expect(within(grid).getByRole("row", { name: /Gone/ })).toBeInTheDocument());
    expect(headers(grid)).toEqual(["Milestone", "Team", "Estimate", "Pool", "Slack", "Operations"]);
    // Alpha, Beta, the baseline's "Gone", the ghost; each: Milestone, Team, Estimate, Pool, Slack, Operations + the track
    await waitFor(() => expect(cellCounts(grid)).toEqual([7, 7, 7, 7]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Propose schedule" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Propose schedule" }));
    await screen.findByRole("heading", { name: "Schedule proposal" });
    // the summary row and the "(new)" Rollout row join them
    await waitFor(() => expect(within(grid).getByRole("row", { name: /Rollout/ })).toBeInTheDocument());
    const full = cellCounts(grid);
    expect(full.length).toBeGreaterThanOrEqual(6);
    expect(new Set(full)).toEqual(new Set([7]));
    await user.click(toggle());
    expect(new Set(cellCounts(grid))).toEqual(new Set([3]));
  });

  test("with one effective pool among the rows there is no Pool column, even when the registry holds two and a milestone overrides to the project's own pool", async () => {
    const user = userEvent.setup();
    pools = TWO_POOLS;
    view = viewOf({ scheduled: [ALPHA, { ...BETA, poolId: 1, effectivePoolId: 1 }] });
    renderPage();
    const grid = await timeline();
    expect(headers(grid)).toEqual(["Milestone", "Team", "Estimate", "Operations"]);
    expect((await menuItems(user)).map((item) => item.textContent)).toEqual(["Team", "Estimate"]);
  });

  test("the facts line names the project's pool only while the registry holds two or more pools", async () => {
    pools = TWO_POOLS;
    const first = renderPage();
    await timeline();
    expect(await screen.findByText("Pool:", { exact: false })).toHaveTextContent("Pool: Product");
    first.unmount();
    pools = [pool(1, "Product", true)];
    const registryReads = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === "/api/v1/capacity-pools").length;
    const before = registryReads();
    renderPage();
    await timeline();
    // the registry has answered (one pool), so the absence is the rule's, not a read still on its way
    await waitFor(() => expect(registryReads()).toBeGreaterThan(before));
    expect(screen.queryByText("Pool:", { exact: false })).not.toBeInTheDocument();
  });

  test("hiding every column keeps Milestone and Operations, writes the page's key and brings everything back", async () => {
    const user = userEvent.setup();
    renderPage();
    const grid = await timeline();
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    await user.click(toggle());
    expect(headers(grid)).toEqual(["Milestone", "Operations"]);
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({ collapsed: true, hidden: [] });
    // the row menu is still the way on, and the bar keeps naming its team
    expect(screen.getByRole("button", { name: "Operations for Alpha" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Alpha, Backend, 2027-01-11 to 2027-01-15, 5 man-days" })).toBeInTheDocument();
    await user.click(toggle());
    expect(headers(grid)).toEqual(["Milestone", "Team", "Estimate", "Operations"]);
  });

  test("one column unticked leaves the others, and the choice is read back on the next visit", async () => {
    const user = userEvent.setup();
    const first = renderPage();
    const grid = await timeline();
    await user.click((await menuItems(user))[0]);
    expect(headers(grid)).toEqual(["Milestone", "Estimate", "Operations"]);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({ collapsed: false, hidden: ["team"] });
    first.unmount();
    renderPage();
    expect(headers(await timeline())).toEqual(["Milestone", "Estimate", "Operations"]);
  });

  test("the control sits right after Scroll to today and before the page's own controls", async () => {
    renderPage();
    await timeline();
    const today = screen.getByRole("button", { name: "Scroll to today" });
    const group = screen.getByRole("group", { name: "Columns" });
    const critical = screen.getByRole("button", { name: "Critical path" });
    const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(today, group)).toBe(true);
    expect(follows(group, critical)).toBe(true);
    // the toolbar's own children are siblings: the control is not nested in a page control
    expect(group.parentElement).toBe(today.parentElement);
  });

  test("a hidden Slack stays hidden when Critical path is turned on, and is still in the menu, unticked", async () => {
    const user = userEvent.setup();
    localStorage.setItem(KEY, JSON.stringify({ collapsed: false, hidden: ["slack", "estimate"] }));
    renderPage();
    const grid = await timeline();
    expect(headers(grid)).toEqual(["Milestone", "Team", "Operations"]);
    await user.click(screen.getByRole("button", { name: "Critical path" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Critical path" })).toHaveAttribute("aria-pressed", "true"));
    expect(headers(grid)).toEqual(["Milestone", "Team", "Operations"]);
    const items = await menuItems(user);
    expect(items.map((item) => [item.textContent, item.getAttribute("aria-checked")])).toEqual([["Team", "true"], ["Estimate", "false"], ["Slack", "false"]]);
    expect(chevron()).toHaveAccessibleName("Choose columns · 2 hidden");
  });

  test("with a baseline, a link's arrow and the critical path on, every row has the drawn columns plus the track, and the arrows do not change", async () => {
    const user = userEvent.setup();
    view = viewOf({ scheduled: [{ ...ALPHA, jira: LINKED, critical: true, slackDays: 0 }, BETA], dependencies: [LINK] });
    localStorage.setItem(CRITICAL_KEY, "true");
    localStorage.setItem(BASELINE_KEY, "5");
    renderPage();
    const grid = await timeline();
    await waitFor(() => expect(within(grid).getByRole("row", { name: /Gone/ })).toBeInTheDocument());
    // Alpha, Beta and the baseline's appended "Gone" row: Milestone, Team, Estimate, Flags, Slack, Operations + the track
    expect(cellCounts(grid)).toEqual([7, 7, 7]);
    const drawn = arrows();
    expect(drawn).toBe(1);
    await user.click(toggle());
    expect(headers(grid)).toEqual(["Milestone", "Operations"]);
    expect(cellCounts(grid)).toEqual([3, 3, 3]);
    expect(arrows()).toBe(drawn);
    // a bar still sits on its own row
    expect(within(grid).getByRole("row", { name: /Gone/ })).toBeInTheDocument();
  });
});
