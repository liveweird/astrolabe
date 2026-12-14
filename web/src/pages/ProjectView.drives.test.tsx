import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import ProjectView from "./ProjectView";
import type { Movement } from "../api/baselines";
import type { ProjectDependency } from "../api/dependencies";
import type { ProjectMilestone, ProjectView as ProjectViewDocument } from "../api/milestones";
import type { TeamCriticalChain } from "../api/teams";
import i18n from "../i18n";
import { routeFetch } from "../test/http";
import { planView } from "../test/planView";
import { renderWithProviders } from "../test/render";

// 2.6.0: the project page marks a milestone that drives ANOTHER project's end (`criticalChain.drivenProjects`), exactly as the team page does (2.5.0): with the remembered
// Critical path toggle on, an outlined bar even with slack in its own project, a second Slack line, the drives phrase in the bar's name, and a "Drives other projects" part of
// the Critical chain section. Toggle off, the page is the 2.5.x one.

const milestone = (id: number, name: string, over: Partial<ProjectMilestone> = {}): ProjectMilestone => ({
  poolId: null,
  effectivePoolId: 1,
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

/** Discovery has slack here and drives one project; Build is critical here and drives three; Review drives nothing. */
const DISCOVERY = milestone(1, "Discovery", { slackDays: 4 });
const BUILD = milestone(2, "Build", { slackDays: 0, critical: true, startDate: "2027-01-18", endDate: "2027-01-22" });
const REVIEW = milestone(4, "Review", { startDate: "2027-01-25", endDate: "2027-01-29" });

const DRIVEN: TeamCriticalChain["drivenProjects"] = [
  { projectId: 21, projectName: "Eta", milestoneIds: [2] },
  { projectId: 22, projectName: "Theta", milestoneIds: [2] },
  { projectId: 20, projectName: "Zeta", milestoneIds: [1, 2] },
];

const viewOf = (chain: Partial<TeamCriticalChain> = {}): ProjectViewDocument => ({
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
    can: { edit: false, delete: false, editTargetWindow: false, createMilestone: false, createDependency: false },
  },
  span: { start: "2027-01-11", end: "2027-01-29" },
  drift: null,
  scheduled: [DISCOVERY, BUILD, REVIEW],
  unscheduled: [],
  dependencies: [],
  idleGaps: [],
  criticalPath: { upstream: [], upstreamTruncated: false },
  criticalChain: { members: [], links: [], truncated: false, ...chain },
});

const move = (kind: Movement["kind"], startDays: number | null, endDays: number | null): Movement => ({ kind, startDays, endDays, estimateDelta: 0 });

/** The view with `?baseline=5`: Discovery and Build were frozen (a shadow bar each), Review is new since, "Gone" was deleted since (an appended row). */
const withBaseline = (document: ProjectViewDocument): ProjectViewDocument => ({
  ...document,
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

/** A milestone of ANOTHER project that a link of this one ends on: it takes the id of Build, which drives three projects here, so a lookup by id alone would mark it. */
const OUTSIDE = { kind: "MILESTONE" as const, id: 2, name: "Outside", projectId: 8, projectName: "Taxes", teamId: 4, teamName: "Other", startDate: "2027-01-04", endDate: "2027-01-08" };
const GHOST_LINK: ProjectDependency = {
  id: 31,
  predecessor: OUTSIDE,
  successor: { kind: "MILESTONE", id: 1, name: "Discovery", projectId: 7, projectName: "Invoices", teamId: 3, teamName: "Backend", startDate: "2027-01-11", endDate: "2027-01-15" },
  type: "FS",
  lagDays: 0,
  check: { status: "OK", shortfallDays: null, slackDays: 0, requiredDate: "2027-01-11", actualDate: "2027-01-11" },
  critical: false,
  can: { edit: true, delete: true },
};

let view: ProjectViewDocument;

beforeEach(() => {
  view = viewOf({ drivenProjects: DRIVEN });
  vi.stubGlobal(
    "fetch",
    routeFetch({
      "GET /api/v1/views/project/7": ({ search }) => (search === "?baseline=5" ? withBaseline(view) : view),
      "GET /api/v1/public-holidays": { items: [] },
      "GET /api/v1/capacity-pools": { items: [] },
      "GET /api/v1/teams": { items: [], page: 1, pageSize: 100, total: 0 },
      "GET /api/v1/views/plan": planView(),
      "GET /api/v1/baselines": { items: [{ id: 5, name: "Q1 plan", description: null, planRevision: 4, createdAt: 1, createdBy: null, milestoneCount: 2, projectCount: 1 }], can: { manage: false } },
      "GET /api/v1/schedule-proposals/teams": { items: [], truncated: false },
    }),
  );
  localStorage.setItem("astrolabe.auth.token", "fake-token");
  localStorage.setItem("astrolabe.auth.roles", JSON.stringify(["USER"]));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  localStorage.clear();
  await i18n.changeLanguage("en");
});

const toggleOn = () => localStorage.setItem("astrolabe.viewSettings.timeline.criticalPath", "true");

const renderPage = () =>
  renderWithProviders(
    <main id="main-content" tabIndex={-1}>
      <Routes>
        <Route path="/projects/:id" element={<ProjectView />} />
      </Routes>
    </main>,
    { route: "/projects/7" },
  );

const timeline = () => screen.findByRole("grid", { name: "Milestone timeline" });
const barOf = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}, `) });
const rowOf = (name: RegExp) => screen.getByRole("rowheader", { name }).closest<HTMLElement>('[role="row"]') as HTMLElement;
/** The Slack cell of a row: the third gridcell after the name (team, estimate, slack). */
const slackCellOf = (name: RegExp) => within(rowOf(name)).getAllByRole("gridcell")[2];

describe("Project view page: the milestones that drive another project's end", () => {
  test("toggle on: a bar that only drives is outlined and says so, without the critical-path words; a critical one that drives says both", async () => {
    toggleOn();
    renderPage();
    await timeline();
    const discovery = barOf("Discovery");
    expect(discovery).toHaveAttribute("data-critical", "true");
    expect(discovery.getAttribute("aria-label") ?? discovery.textContent).toContain("Discovery, Backend, 2027-01-11 to 2027-01-15");
    expect(discovery).toHaveAccessibleName(/, drives the end of Zeta/);
    expect(discovery).not.toHaveAccessibleName(/on the critical path/);
    const build = barOf("Build");
    expect(build).toHaveAttribute("data-critical", "true");
    expect(build).toHaveAccessibleName(/, on the critical path, drives the end of 3 projects: Eta; Theta; Zeta/);
    // a milestone that drives nothing and has slack stays plain
    const review = barOf("Review");
    expect(review).not.toHaveAttribute("data-critical");
    expect(review).not.toHaveAccessibleName(/drives|critical path/);
  });

  test("toggle on: the Slack cell keeps its own figure and gains a dimmed second line, every name in the title", async () => {
    toggleOn();
    renderPage();
    await timeline();
    const discovery = slackCellOf(/^Discovery/);
    expect(discovery).toHaveTextContent("4 working days drives Zeta");
    expect(discovery.querySelector("[data-drives]")).toHaveAttribute("title", "drives the end of Zeta");
    const build = slackCellOf(/^Build/);
    expect(build).toHaveTextContent("0 critical path drives 3 projects");
    expect(build.querySelector("[data-drives]")).toHaveAttribute("title", "drives the end of 3 projects: Eta; Theta; Zeta");
    const review = slackCellOf(/^Review/);
    expect(review).toHaveTextContent("2 working days");
    expect(review.querySelector("[data-drives]")).toBeNull();
  });

  test("the Critical chain section names them: the sentence (why an outlined bar can show slack), a table linking each driven project, no project column", async () => {
    toggleOn();
    const user = userEvent.setup();
    renderPage();
    await timeline();
    expect(screen.getByRole("heading", { name: "Critical chain" })).toBeInTheDocument();
    expect(screen.getByText("Drives other projects")).toBeInTheDocument();
    expect(screen.getByText(/^2 milestones of this project drive the end of other projects.*an outlined bar can show slack toward this project's end/)).toBeInTheDocument();
    expect(screen.queryByText(/more projects than the page lists/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show the milestones that drive other projects" }));
    const table = screen.getByRole("table", { name: "Milestones that drive other projects" });
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Milestone", "Slack", "Drives the end of"]);
    const [discovery, build] = within(table).getAllByRole("row").slice(1);
    expect(within(discovery).getByRole("link", { name: "Open milestone Discovery" })).toHaveAttribute("href", "/projects/7?milestone=1");
    expect(within(discovery).getByRole("link", { name: "Open project Zeta" })).toHaveAttribute("href", "/projects/20");
    expect(within(discovery).getAllByRole("link")).toHaveLength(2);
    expect(within(build).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/projects/7?milestone=2", "/projects/21", "/projects/22", "/projects/20"]);
    // the milestone with nothing to drive has no row
    expect(within(table).queryByRole("link", { name: "Open milestone Review" })).toBeNull();
  });

  test("a cut list says so, counting the projects listed", async () => {
    toggleOn();
    view = viewOf({ drivenProjects: DRIVEN, drivenTruncated: true });
    renderPage();
    await timeline();
    expect(screen.getByText("This project drives the end of more projects than the page lists: the first 3 projects are listed.")).toBeInTheDocument();
  });

  test("a project whose milestones drive nothing has no such part, and no marks, with the toggle on", async () => {
    toggleOn();
    view = viewOf();
    renderPage();
    await timeline();
    expect(screen.getByRole("heading", { name: "Critical chain" })).toBeInTheDocument();
    expect(screen.queryByText("Drives other projects")).toBeNull();
    expect(document.querySelector("[data-drives]")).toBeNull();
    expect(barOf("Discovery")).not.toHaveAttribute("data-critical");
    expect(barOf("Discovery")).not.toHaveAccessibleName(/drives/);
  });

  test("with ?baseline=N the marks still apply to the live rows; the shadow bars, the new-since mark and the removed row stay unmarked", async () => {
    toggleOn();
    localStorage.setItem("astrolabe.viewSettings.timeline.baseline", "5");
    renderPage();
    const grid = await timeline();
    await within(grid).findByRole("row", { name: /Gone/ });
    // the live rows: marked and worded exactly as without the baseline
    expect(barOf("Discovery")).toHaveAttribute("data-critical", "true");
    expect(barOf("Discovery")).toHaveAccessibleName(/, drives the end of Zeta/);
    expect(barOf("Build")).toHaveAccessibleName(/, on the critical path, drives the end of 3 projects: Eta; Theta; Zeta/);
    expect(slackCellOf(/^Discovery/)).toHaveTextContent("drives Zeta");
    // the milestone the baseline did not know: its mark, and no outline or drives words
    expect(screen.getByText("(new since the baseline)")).toBeInTheDocument();
    expect(barOf("Review")).not.toHaveAttribute("data-critical");
    expect(slackCellOf(/^Review/).querySelector("[data-drives]")).toBeNull();
    // the shadow bars and the removed row carry nothing of it
    const shadows = Array.from(grid.querySelectorAll('[data-tone="baseline"]'));
    expect(shadows.length).toBeGreaterThanOrEqual(3);
    for (const shadow of shadows) {
      expect(shadow).not.toHaveAttribute("data-critical");
      expect(shadow).not.toHaveAccessibleName(/drives/);
    }
    const gone = within(grid).getByRole("row", { name: /Gone/ });
    expect(gone.querySelector("[data-drives]")).toBeNull();
    expect(gone.querySelector("[data-critical]")).toBeNull();
    expect(gone).not.toHaveTextContent(/drives/);
    // one drives line per live row that drives, nowhere else
    expect(document.querySelectorAll("[data-drives]")).toHaveLength(2);
  });

  test("a ghost row (another project's milestone a link ends on) never gets the marks or the drives phrase, even with the id of a milestone that drives", async () => {
    toggleOn();
    view = { ...viewOf({ drivenProjects: DRIVEN }), dependencies: [GHOST_LINK] };
    renderPage();
    const grid = await timeline();
    const ghost = within(grid).getByRole("img", { name: /^Outside, 2027-01-04 to 2027-01-08, from project Taxes, read-only$/ });
    expect(ghost).toHaveAttribute("data-tone", "ghost");
    expect(ghost).not.toHaveAttribute("data-critical");
    const row = within(grid).getByRole("link", { name: /Taxes › Outside/ }).closest<HTMLElement>('[role="row"]') as HTMLElement;
    expect(row.querySelector("[data-drives]")).toBeNull();
    expect(row.querySelector("[data-critical]")).toBeNull();
    expect(row).not.toHaveTextContent(/drives/);
    // the own rows still carry the marks: exactly two lines (Discovery, Build), none for the ghost
    expect(barOf("Build")).toHaveAccessibleName(/drives the end of 3 projects/);
    expect(document.querySelectorAll("[data-drives]")).toHaveLength(2);
  });

  test("toggle off: nothing of drives anywhere, and the page is the one a view without the keys draws", async () => {
    // The generated ids (React's `useId`, Mantine's, dnd-kit's) differ between two renders; nothing else may.
    const pageOf = (container: HTMLElement) => container.querySelector("main")?.innerHTML ?? "";
    const normalized = (html: string) => html.replace(/mantine-[a-z0-9]+/g, "mantine-id").replace(/DndDescribedBy-\d+|DndLiveRegion-\d+/g, "dnd-id").replace(/[:«»_]r_?[a-z0-9]+[:«»_]/g, "id");
    const first = renderPage();
    await timeline();
    expect(document.querySelector("[data-drives]")).toBeNull();
    expect(document.querySelector("[data-critical]")).toBeNull();
    expect(screen.queryByText(/drives/i)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Critical chain" })).toBeNull();
    expect(barOf("Discovery")).not.toHaveAccessibleName(/drives/);
    const withKeys = normalized(pageOf(first.container));
    first.unmount();
    view = viewOf();
    const second = renderPage();
    await timeline();
    expect(withKeys).toContain("Milestone timeline");
    expect(normalized(pageOf(second.container))).toBe(withKeys);
  });
});

// 2.8.0: a zero-slack SS/SF link that leaves the WHOLE project makes the project's START the driver (`drivenByStart`, no milestone behind it): the summary row says so.
const WHOLE_PROJECT = { kind: "PROJECT" as const, id: 7, name: "Invoices", projectId: 7, projectName: "Invoices", teamId: null, teamName: null, startDate: "2027-01-11", endDate: "2027-01-29" };
const START_LINK: ProjectDependency = {
  id: 41,
  predecessor: WHOLE_PROJECT,
  successor: { kind: "MILESTONE", id: 90, name: "Kickoff", projectId: 20, projectName: "Zeta", teamId: 4, teamName: "Other", startDate: "2027-01-11", endDate: "2027-01-14" },
  type: "SS",
  lagDays: 0,
  check: { status: "OK", shortfallDays: null, slackDays: 0, requiredDate: "2027-01-11", actualDate: "2027-01-11" },
  critical: false,
  can: { edit: true, delete: true },
};
const SUMMARY_NAME = "Invoices, the project's span 2027-01-11 to 2027-01-29";
const BY_START: TeamCriticalChain["drivenProjects"] = [{ projectId: 20, projectName: "Zeta", milestoneIds: [], drivenByStart: true }];
const startView = (drivenProjects: TeamCriticalChain["drivenProjects"], over: Partial<ProjectViewDocument> = {}): ProjectViewDocument => ({
  ...viewOf({ drivenProjects }),
  dependencies: [START_LINK],
  ...over,
});
const summaryBar = () => screen.getByRole("img", { name: new RegExp(`^${SUMMARY_NAME}`) });
/** The Slack cell of the summary row (name, team, estimate, slack). */
const summarySlack = () => within(rowOf(/\(whole project\)/)).getAllByRole("gridcell")[2];

describe("Project view page: the project's own start drives another project's end", () => {
  test("toggle on: the summary bar is outlined and named for it (never 'on the critical path'), its Slack cell says it in one dimmed line", async () => {
    toggleOn();
    view = startView(BY_START);
    renderPage();
    await timeline();
    const bar = summaryBar();
    expect(bar).toHaveAttribute("data-critical", "true");
    expect(bar).toHaveAttribute("data-tone", "summary");
    expect(bar).toHaveAccessibleName(`${SUMMARY_NAME}, its start drives the end of Zeta, read-only`);
    const cell = summarySlack();
    expect(cell).toHaveTextContent("start drives Zeta");
    const line = cell.querySelector("[data-drives-start]");
    expect(line).toHaveAttribute("data-drives-start", "1");
    expect(line).toHaveAttribute("title", "its start drives the end of Zeta");
    // not the milestone cells' marker (the 2.6 e2e counts it), and no milestone is marked by it
    expect(document.querySelector("[data-drives]")).toBeNull();
    expect(barOf("Discovery")).not.toHaveAttribute("data-critical");
  });

  test("several projects: the plural sentence names every one, the cell counts them", async () => {
    toggleOn();
    view = startView([
      { projectId: 21, projectName: "Eta", milestoneIds: [], drivenByStart: true },
      { projectId: 22, projectName: "Theta", milestoneIds: [], drivenByStart: true },
      { projectId: 20, projectName: "Zeta", milestoneIds: [], drivenByStart: true },
    ]);
    renderPage();
    await timeline();
    expect(summaryBar()).toHaveAccessibleName(`${SUMMARY_NAME}, its start drives the end of 3 projects: Eta; Theta; Zeta, read-only`);
    expect(summarySlack()).toHaveTextContent("start drives 3 projects");
    expect(summarySlack().querySelector("[data-drives-start]")).toHaveAttribute("data-drives-start", "3");
  });

  test("a critical link on the project as well: both phrases, in that order", async () => {
    toggleOn();
    view = startView(BY_START, { dependencies: [{ ...START_LINK, critical: true }], criticalPath: { upstream: [], upstreamTruncated: false } });
    renderPage();
    await timeline();
    expect(summaryBar()).toHaveAccessibleName(`${SUMMARY_NAME}, on the critical path, its start drives the end of Zeta, read-only`);
  });

  test("the Critical chain section: only the start - the sentence and a link to the project, no milestone intro, no table", async () => {
    toggleOn();
    view = startView(BY_START);
    renderPage();
    await timeline();
    expect(screen.getByText("Drives other projects")).toBeInTheDocument();
    expect(screen.getByText("The start of this project drives the end of 1 other project (a dependency from the whole project has no slack toward that end):")).toBeInTheDocument();
    // (the section's Stack: the timeline's ghost row of Zeta is a link to it too)
    const section = screen.getByText("Drives other projects").parentElement as HTMLElement;
    expect(within(section).getByRole("link", { name: "Open project Zeta" })).toHaveAttribute("href", "/projects/20");
    expect(screen.queryByText(/milestones? of this project drives?/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Show the milestones that drive other projects" })).toBeNull();
    expect(screen.queryByRole("table", { name: "Milestones that drive other projects" })).toBeNull();
  });

  test("a start and a milestone for the same project: the milestone's marks and table stay, the start sentence follows the table", async () => {
    toggleOn();
    const user = userEvent.setup();
    view = startView([{ projectId: 20, projectName: "Zeta", milestoneIds: [1], drivenByStart: true }]);
    renderPage();
    await timeline();
    expect(barOf("Discovery")).toHaveAccessibleName(/, drives the end of Zeta/);
    expect(summaryBar()).toHaveAccessibleName(/, its start drives the end of Zeta/);
    expect(document.querySelectorAll("[data-drives]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-drives-start]")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Show the milestones that drive other projects" }));
    const table = screen.getByRole("table", { name: "Milestones that drive other projects" });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(screen.getByText(/^The start of this project drives the end of 1 other project/)).toBeInTheDocument();
  });

  test("entries that are not by start add nothing to the summary row", async () => {
    toggleOn();
    view = startView(DRIVEN);
    renderPage();
    await timeline();
    expect(summaryBar()).not.toHaveAttribute("data-critical");
    expect(document.querySelector("[data-drives-start]")).toBeNull();
    expect(screen.queryByText(/^The start of this project/)).toBeNull();
  });

  test("toggle off: the page is the one a view without the start entry draws", async () => {
    const pageOf = (container: HTMLElement) => container.querySelector("main")?.innerHTML ?? "";
    const normalized = (html: string) => html.replace(/mantine-[a-z0-9]+/g, "mantine-id").replace(/DndDescribedBy-\d+|DndLiveRegion-\d+/g, "dnd-id").replace(/[:«»_]r_?[a-z0-9]+[:«»_]/g, "id");
    view = startView(BY_START);
    const first = renderPage();
    await timeline();
    expect(summaryBar()).not.toHaveAttribute("data-critical");
    expect(document.querySelector("[data-drives-start]")).toBeNull();
    expect(screen.queryByText(/start drives/i)).toBeNull();
    const withEntry = normalized(pageOf(first.container));
    first.unmount();
    view = startView(undefined);
    const second = renderPage();
    await timeline();
    expect(withEntry).toContain("(whole project)");
    expect(normalized(pageOf(second.container))).toBe(withEntry);
  });

  test("speaks Polish: the bar, the cell and the section", async () => {
    await i18n.changeLanguage("pl");
    toggleOn();
    view = startView([
      { projectId: 21, projectName: "Eta", milestoneIds: [], drivenByStart: true },
      { projectId: 22, projectName: "Theta", milestoneIds: [], drivenByStart: true },
    ]);
    renderPage();
    await screen.findByRole("grid", { name: "Oś czasu kamieni milowych" });
    const cell = within(screen.getByRole("rowheader", { name: /\(cały projekt\)/ }).closest<HTMLElement>('[role="row"]') as HTMLElement).getAllByRole("gridcell")[2];
    expect(cell).toHaveTextContent("początek wyznacza koniec 2 projektów");
    expect(cell.querySelector("[data-drives-start]")).toHaveAttribute("title", "jego początek wyznacza koniec 2 projektów: Eta; Theta");
    expect(screen.getByText("Początek tego projektu wyznacza koniec 2 innych projektów (zależności wychodzące z całego projektu nie mają luzu względem tych końców):")).toBeInTheDocument();
  });
});

// 2.9.0: the way from a driver to the END of a driven project is drawn too (`criticalChain.drivenChain`): the entities it names are ghost rows with their own "drives Z" line and
// outline, every link on it a heavy arrow (a dependencies[] row named in dependencyIds too) listed in the Critical arrows table.
const way = (kind: "MILESTONE" | "PROJECT", id: number, name: string, projectId: number, start: string, end: string, hops: number) => ({
  kind,
  id,
  name,
  projectId,
  projectName: kind === "PROJECT" ? name : "Elsewhere",
  teamId: kind === "PROJECT" ? null : 4,
  teamName: kind === "PROJECT" ? null : "Other",
  startDate: start,
  endDate: end,
  hops,
  chainOf: [20],
});
const STEP = way("MILESTONE", 60, "Later", 9, "2027-02-01", "2027-02-05", 2);
const ZETA_END = way("PROJECT", 20, "Zeta", 20, "2027-02-08", "2027-02-12", 3);
const wayLink = (id: number, from: { kind: "MILESTONE" | "PROJECT"; id: number }, to: { kind: "MILESTONE" | "PROJECT"; id: number }) => ({ id, predecessor: from, successor: to, type: "FS" as const, lagDays: 0 });
// Discovery drives the end of Zeta through Outside (a direct neighbour: the dependencies[] row 51 below), Later and the project Zeta.
const OUTSIDE_MEMBER = way("MILESTONE", 2, "Outside", 8, "2027-01-04", "2027-01-08", 1);
const DISCOVERY_TO_OUTSIDE: ProjectDependency = {
  ...GHOST_LINK,
  id: 51,
  predecessor: GHOST_LINK.successor,
  successor: OUTSIDE,
};
const WAY_CHAIN: Partial<TeamCriticalChain> = {
  drivenProjects: [{ projectId: 20, projectName: "Zeta", milestoneIds: [1] }],
  drivenChain: {
    members: [{ ...OUTSIDE_MEMBER, teamId: 4, teamName: "Other" }, STEP, ZETA_END],
    links: [wayLink(501, { kind: "MILESTONE", id: 2 }, { kind: "MILESTONE", id: 60 }), wayLink(502, { kind: "MILESTONE", id: 60 }, { kind: "PROJECT", id: 20 })],
    dependencyIds: [51],
    truncated: false,
  },
};
const wayView = (chain: Partial<TeamCriticalChain> = WAY_CHAIN): ProjectViewDocument => ({ ...viewOf(chain), dependencies: [DISCOVERY_TO_OUTSIDE] });
const heavyArrows = () => [...document.querySelectorAll('[data-arrow][data-critical="true"]')].map((arrow) => arrow.getAttribute("data-arrow")).sort();
const ghostRowNamed = (name: RegExp) => within(screen.getByRole("grid", { name: "Milestone timeline" })).getByRole("link", { name }).closest<HTMLElement>('[role="row"]') as HTMLElement;

describe("Project view page: the way toward a driven project's end", () => {
  test("toggle on: the first step (a neighbour) and the later steps are rows that say what they drive, outlined, with the figure '—' and a dimmed 'drives Zeta' line", async () => {
    toggleOn();
    view = wayView();
    renderPage();
    const grid = await timeline();
    for (const name of [/Elsewhere › Later/, /Taxes › Outside/]) {
      const row = ghostRowNamed(name);
      expect(row.querySelector("[data-critical]")).not.toBeNull();
      expect(row.querySelector("[data-drives]")).toHaveAttribute("title", "drives the end of Zeta");
      expect(within(row).getAllByRole("gridcell")[2]).toHaveTextContent(/^—.*drives Zeta$/);
    }
    expect(within(grid).getByRole("img", { name: /^Later, 2027-02-01 to 2027-02-05, from project Elsewhere, drives the end of Zeta, read-only$/ })).toHaveAttribute("data-tone", "ghost");
    // the project itself is a row of its own, named for what it is
    expect(ghostRowNamed(/^Zeta - open project Zeta$/).querySelector("[data-drives]")).toHaveAttribute("title", "drives the end of Zeta");
    // the page's own milestones keep their one line each
    expect(slackCellOf(/^Discovery/)).toHaveTextContent("4 working days drives Zeta");
  });

  test("every link of the way is a heavy arrow, the dependencies[] row named in dependencyIds too, all listed in the Critical arrows table with their sentence", async () => {
    toggleOn();
    view = wayView();
    renderPage();
    await timeline();
    expect(heavyArrows()).toEqual(["501", "502", "51"]);
    expect(screen.getByText(/^The arrows below also include the way from this project to the end of the projects it drives/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Show the critical arrows" }));
    expect(within(screen.getByRole("table", { name: "Critical arrows on this page" })).getAllByRole("row")).toHaveLength(4);
  });

  test("a member that is also on the chain block is one row, and a dependency row the server did not name stays gray", async () => {
    toggleOn();
    view = wayView({ ...WAY_CHAIN, members: [STEP], links: [], drivenChain: { ...WAY_CHAIN.drivenChain!, dependencyIds: [] } });
    renderPage();
    await timeline();
    expect(screen.getAllByRole("link", { name: /Elsewhere › Later/ })).toHaveLength(1);
    expect(heavyArrows()).toEqual(["501", "502"]);
  });

  test("members that stand on a neighbour project's row (same days) add their driven projects to that ONE row: the union in its line, its title and the outline", async () => {
    toggleOn();
    // Zeta is a neighbour (a link of this page ends on the project); two milestones of it span the very same days and lie on the way to different projects' ends.
    const ZETA_SPAN = { startDate: "2027-02-08", endDate: "2027-02-12" };
    const zetaEnd = (id: number, name: string, chainOf: number[]) => ({ ...way("MILESTONE", id, name, 20, ZETA_SPAN.startDate, ZETA_SPAN.endDate, 2), projectName: "Zeta", chainOf });
    const ZETA_END_NEIGHBOUR = { kind: "PROJECT" as const, id: 20, name: "Zeta", projectId: 20, projectName: "Zeta", teamId: null, teamName: null, ...ZETA_SPAN };
    const TO_ZETA: ProjectDependency = { ...DISCOVERY_TO_OUTSIDE, id: 52, successor: ZETA_END_NEIGHBOUR as unknown as ProjectDependency["successor"] };
    view = {
      ...viewOf({
        drivenProjects: [
          { projectId: 22, projectName: "Theta", milestoneIds: [1] },
          { projectId: 20, projectName: "Zeta", milestoneIds: [1] },
        ],
        drivenChain: { members: [zetaEnd(61, "Zeta build", [20]), zetaEnd(62, "Zeta launch", [22])], links: [], dependencyIds: [52], truncated: false },
      }),
      dependencies: [TO_ZETA],
    };
    renderPage();
    await timeline();
    const row = ghostRowNamed(/^Zeta - open project Zeta$/);
    expect(row.querySelector("[data-critical]")).not.toBeNull();
    expect(row.querySelector("[data-drives]")).toHaveAttribute("title", "drives the end of 2 projects: Theta; Zeta");
    expect(within(row).getAllByRole("gridcell")[2]).toHaveTextContent(/^—.*drives 2 projects$/);
    // the members have no row of their own: they stand on the project's
    expect(screen.queryByRole("link", { name: /Zeta build|Zeta launch/ })).toBeNull();
  });

  test("a cut way says so in the section", async () => {
    toggleOn();
    view = wayView({ ...WAY_CHAIN, drivenChain: { ...WAY_CHAIN.drivenChain!, truncated: true } });
    renderPage();
    await timeline();
    expect(screen.getByText(/^The way to the end of the projects this project drives is longer than the timeline shows/)).toBeInTheDocument();
  });

  test("the project's own start draws its path: the heavy link from the summary row and the rows after it", async () => {
    toggleOn();
    const kickoff = way("MILESTONE", 90, "Kickoff", 20, "2027-01-11", "2027-01-14", 1);
    view = startView([{ projectId: 20, projectName: "Zeta", milestoneIds: [], drivenByStart: true }], {
      criticalChain: {
        members: [],
        links: [],
        truncated: false,
        drivenProjects: [{ projectId: 20, projectName: "Zeta", milestoneIds: [], drivenByStart: true }],
        drivenChain: { members: [kickoff, STEP], links: [wayLink(601, { kind: "MILESTONE", id: 90 }, { kind: "MILESTONE", id: 60 })], dependencyIds: [41], truncated: false },
      },
    });
    renderPage();
    await timeline();
    expect(heavyArrows()).toEqual(["41", "601"]);
    expect(ghostRowNamed(/Elsewhere › Later/).querySelector("[data-drives]")).toHaveAttribute("title", "drives the end of Zeta");
    expect(summaryBar()).toHaveAttribute("data-critical", "true");
  });

  test("toggle off: the key is not in the page - the DOM is the one of a view without it", async () => {
    const pageOf = (container: HTMLElement) => container.querySelector("main")?.innerHTML ?? "";
    const normalized = (html: string) => html.replace(/mantine-[a-z0-9]+/g, "mantine-id").replace(/DndDescribedBy-\d+|DndLiveRegion-\d+/g, "dnd-id").replace(/[:«»_]r_?[a-z0-9]+[:«»_]/g, "id");
    view = wayView();
    const first = renderPage();
    await timeline();
    expect(heavyArrows()).toEqual([]);
    expect(screen.queryByRole("link", { name: /Elsewhere › Later/ })).toBeNull();
    const withKey = normalized(pageOf(first.container));
    first.unmount();
    view = wayView({ drivenProjects: WAY_CHAIN.drivenProjects });
    const second = renderPage();
    await timeline();
    expect(normalized(pageOf(second.container))).toBe(withKey);
  });
});
