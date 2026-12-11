import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { DndContext } from "@dnd-kit/core";
import { Route, Routes } from "react-router-dom";
import TeamDetails from "./TeamDetails";
import type { DependencyEndpoint, ProjectDependency } from "../api/dependencies";
import type { TeamMilestone, TeamView } from "../api/teams";
import { READ_ONLY_PANEL } from "../test/flow";
import { withoutGeneratedIds } from "../test/generatedIds";
import { jsonResponse } from "../test/http";
import { renderWithProviders } from "../test/render";

// The team page's "Linked work" toggle (2.4.0): remembered, off by default, no request of its own, dimmed rows for the far ends of the team's links, the Critical path toggle independent of it.

// happy-dom has no layout, so a pointer drag cannot run here (the e2e drives the real one): the context is wrapped to hand the test its drag handlers.
let dndProps: ComponentProps<typeof DndContext> | null = null;
vi.mock("@dnd-kit/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@dnd-kit/core")>();
  return {
    ...actual,
    DndContext: (props: ComponentProps<typeof actual.DndContext>) => {
      dndProps = props;
      return <actual.DndContext {...props} />;
    },
  };
});

const KEY = "astrolabe.viewSettings.timeline.linkedWork";

const milestone = (id: number, name: string, over: Partial<TeamMilestone> = {}): TeamMilestone => ({
  poolId: null, effectivePoolId: 1,
  jira: null,
  flags: [],
  slackDays: 0,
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

const TL_A = milestone(1, "tl-a", { startDate: "2027-02-08", endDate: "2027-02-12" });
const TL_B = milestone(2, "tl-b", { startDate: "2027-02-15", endDate: "2027-02-16" });

const far = (id: number, name: string, start: string, end: string): DependencyEndpoint => ({ kind: "MILESTONE", id, name, projectId: 70, projectName: "Alpha", teamId: 9, teamName: "Platform", startDate: start, endDate: end });
const own = (m: TeamMilestone): DependencyEndpoint => ({ kind: "MILESTONE", id: m.id, name: m.name, projectId: m.projectId, projectName: m.projectName, teamId: 1, teamName: "Payments", startDate: m.startDate, endDate: m.endDate });
const OK = { status: "OK", shortfallDays: null, slackDays: 1, requiredDate: "2027-02-08", actualDate: "2027-02-08" } as const;
const linkOf = (id: number, predecessor: DependencyEndpoint, successor: DependencyEndpoint): ProjectDependency => ({ id, predecessor, successor, type: "SS", lagDays: 0, check: OK, critical: false, can: { edit: false, delete: false } });

const LINKED = [linkOf(41, far(91, "tg-before", "2027-01-25", "2027-01-29"), own(TL_A)), linkOf(42, own(TL_B), far(92, "tg-after", "2027-03-01", "2027-03-05"))];

// A proposal that schedules the tray's one milestone: the page only needs one open.
const TRAY = milestone(3, "tl-tray");
const PROPOSAL = {
  revision: 10,
  scopeHash: "a".repeat(64),
  asOf: "2027-01-04",
  teamId: 1,
  moves: [{ milestoneId: 3, name: "tl-tray", projectId: 7, projectName: "Invoices", poolId: 1, estimateMd: 4, from: null, to: { start: "2027-03-08", end: "2027-03-11" }, workingDays: 4, shiftDays: null }],
  unchanged: [1, 2],
  unplaced: [],
  pinned: [],
  weeks: [],
  weeksTruncated: false,
  dependencies: [],
};

let server: TeamView;
let viewUrls: string[];
let mockFetch: ReturnType<typeof vi.fn>;

const viewOf = (dependencies: ProjectDependency[]): TeamView => ({
  jiraSites: [],
  revision: 10,
  team: { id: 1, name: "Payments", description: null, managerPersonId: 12, managerName: "Cara New", colour: "INDIGO", createdAt: 1, updatedAt: 2, can: { schedule: true, editCapacity: true, editOrder: true }, flags: [] },
  order: { custom: false, revision: 4, milestoneIds: [] },
  capacity: { periods: [] },
  weeks: [],
  weeksTruncated: false,
  scheduled: [TL_A, TL_B],
  unscheduled: [],
  dependencies,
  idleGaps: [],
});

beforeEach(() => {
  server = viewOf(LINKED);
  viewUrls = [];
  dndProps = null;
  mockFetch = vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.startsWith("/api/v1/views/team/1")) {
      viewUrls.push(url);
      return Promise.resolve(jsonResponse(200, server));
    }
    if (method === "GET" && url === "/api/v1/teams/1/flow") return Promise.resolve(jsonResponse(200, READ_ONLY_PANEL));
    if (method === "GET" && url === "/api/v1/public-holidays") return Promise.resolve(jsonResponse(200, { items: [] }));
    if (method === "GET" && url === "/api/v1/baselines") return Promise.resolve(jsonResponse(200, { items: [], can: { manage: false } }));
    if (method === "PUT" && url === "/api/v1/teams/1/milestone-order") {
      server = { ...server, revision: server.revision + 1 };
      return Promise.resolve(jsonResponse(200, { revision: server.revision }));
    }
    if (method === "POST" && url === "/api/v1/teams/1/schedule-proposal") return Promise.resolve(jsonResponse(200, PROPOSAL));
    return Promise.resolve(jsonResponse(404, { title: "Not Found", status: 404 }));
  });
  vi.stubGlobal("fetch", mockFetch);
  localStorage.setItem("astrolabe.auth.token", "fake-token");
  localStorage.setItem("astrolabe.auth.roles", JSON.stringify(["ADMIN"]));
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function openPage(on: boolean) {
  if (on) localStorage.setItem(KEY, "true");
  renderWithProviders(<Routes><Route path="/teams/:id" element={<TeamDetails />} /></Routes>, { route: "/teams/1" });
  await screen.findByRole("grid", { name: "Team milestone timeline" });
}

const grid = () => screen.getByRole("grid", { name: "Team milestone timeline" });
const toggle = () => screen.getByRole("button", { name: "Linked work" });
const rowHeaders = () => within(grid()).getAllByRole("row").slice(1).map((row) => row.querySelector('[role="rowheader"]')?.textContent);
const arrows = () => [...document.querySelectorAll("[data-arrow]")].map((arrow) => arrow.getAttribute("data-arrow"));

describe("the team page's Linked work toggle", () => {
  test("it is a button after Critical path, off by default: no linked row, no arrow, no note, and nothing written", async () => {
    await openPage(false);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(toggle()).toBeEnabled();
    expect(rowHeaders()).toEqual(["tl-a", "tl-b"]);
    expect(arrows()).toEqual([]);
    expect(screen.queryByRole("note", { name: /linked/i })).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    const toolbar = screen.getByRole("group", { name: "Timeline controls" });
    const names = within(toolbar).getAllByRole("button").map((button) => button.textContent);
    expect(names.indexOf("Linked work")).toBe(names.indexOf("Critical path") + 1);
  });

  test("on: a dimmed row for each far end after the team's own, the links' arrows end on them, and it asked for no other document", async () => {
    const user = userEvent.setup();
    await openPage(false);
    await user.click(toggle());
    expect(rowHeaders()).toEqual(["tl-a", "tl-b", "tg-beforePlatform", "tg-afterPlatform"]);
    expect(arrows().sort()).toEqual(["41", "42"]);
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    // a client-side choice: no request of its own, so no other cache entry (the Critical path's `?criticalChain=true` is the one that has)
    expect(viewUrls).toEqual(["/api/v1/views/team/1"]);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toBe(true);
  });

  test("it is remembered: the next visit opens with the rows", async () => {
    await openPage(true);
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(rowHeaders()).toEqual(["tl-a", "tl-b", "tg-beforePlatform", "tg-afterPlatform"]);
  });

  test("off, the DOM is the one of a team whose links the page never read: no row, no arrow, no attribute, the same range", async () => {
    server = viewOf([]);
    await openPage(false);
    // the timeline alone: the toolbar differs by the toggle itself, which a team with a link is offered

    const timeline = () => withoutGeneratedIds(grid().outerHTML);
    const without = timeline();
    cleanup();
    server = viewOf(LINKED);
    await openPage(false);
    expect(timeline()).toBe(without);
  });

  test("off again after on, the rows and arrows are gone (the range stays as wide as the rows made it, like the chain's)", async () => {
    const user = userEvent.setup();
    await openPage(false);
    await user.click(toggle());
    expect(rowHeaders()).toHaveLength(4);
    await user.click(toggle());
    expect(rowHeaders()).toEqual(["tl-a", "tl-b"]);
    expect(arrows()).toEqual([]);
    expect(localStorage.getItem(KEY)).toBe("false");
  });

  test("the toggle needs no lock: while a proposal is open it stays enabled (Critical path's is not) and the rows follow it", async () => {
    const user = userEvent.setup();
    server = { ...server, unscheduled: [TRAY] };
    await openPage(true);
    await user.click(screen.getByRole("button", { name: "Propose schedule" }));
    await screen.findByRole("button", { name: "Discard" });
    expect(screen.getByRole("button", { name: "Critical path" })).toBeDisabled();
    expect(toggle()).toBeEnabled();
    expect(rowHeaders()).toContain("tg-beforePlatform");
    await user.click(toggle());
    expect(rowHeaders()).not.toContain("tg-beforePlatform");
  });

  test("a team with nothing linked has no toggle at all, remembered 'on' or not (like Jira dates without a site), and no note", async () => {
    server = viewOf([]);
    localStorage.setItem(KEY, "true");
    await openPage(false);
    expect(screen.queryByRole("button", { name: "Linked work" })).toBeNull();
    expect(screen.getByRole("button", { name: "Critical path" })).toBeInTheDocument();
    expect(rowHeaders()).toEqual(["tl-a", "tl-b"]);
    expect(screen.queryByRole("note")).toBeNull();
  });

  test("a link that cannot be drawn (UNSCHEDULED) does not make the toggle appear", async () => {
    const unscheduled = { ...LINKED[0], check: { status: "UNSCHEDULED", shortfallDays: null, slackDays: null, requiredDate: null, actualDate: null } } as ProjectDependency;
    server = viewOf([unscheduled]);
    await openPage(false);
    expect(screen.queryByRole("button", { name: "Linked work" })).toBeNull();
  });

  test("switching it on says once, in the polite region, how many rows were added; a page that opens with it on says nothing; off and on says again", async () => {
    const user = userEvent.setup();
    await openPage(false);
    const live = () => screen.getAllByRole("status").map((region) => region.textContent).join(" | ");
    expect(live()).not.toContain("Linked work shown");
    await user.click(toggle());
    expect(live()).toContain("Linked work shown: 2 rows were added to the timeline.");
    cleanup();
    await openPage(true);
    expect(live()).not.toContain("Linked work shown");
  });

  test("the rows are links and a menu away: the team's and the project's links, and the row menu's way to the milestone", async () => {
    const user = userEvent.setup();
    await openPage(true);
    const row = within(grid()).getAllByRole("row").find((r) => r.textContent?.includes("tg-before")) as HTMLElement;
    expect(within(row).getByRole("link", { name: "Open team Platform" })).toHaveAttribute("href", "/teams/9");
    await user.click(within(row).getByRole("button", { name: "Operations for tg-before" }));
    expect(await screen.findByRole("menuitem", { name: "Open milestone tg-before" })).toHaveAttribute("href", "/projects/70?milestone=91");
  });

  test("a drag of an OWN row with the linked rows present still reorders the team's rows only: the ghost rows stay after them", async () => {
    await openPage(true);
    expect(rowHeaders()).toHaveLength(4);
    const dragged = { id: "row:1", data: { current: { kind: "row", barId: 1, label: "tl-a", position: 1, count: 2 } } };
    const zone = { id: "timeline-rows", data: { current: { zoneTop: () => 100, rowBounds: () => ({ left: 0, right: 900, top: 100, bottom: 600 }), rowCount: 4, rowHeight: 36 } } };
    const event = { active: dragged, delta: { x: 0, y: 0 }, over: zone, activatorEvent: { clientX: 40, clientY: 500 } };
    act(() => dndProps?.onDragStart?.(event as never));
    act(() => dndProps?.onDragEnd?.(event as never));
    await waitFor(() => expect(mockFetch.mock.calls.filter(([url, init]) => url === "/api/v1/teams/1/milestone-order" && (init as RequestInit).method === "PUT")).toHaveLength(1));
    const put = mockFetch.mock.calls.find(([url, init]) => url === "/api/v1/teams/1/milestone-order" && (init as RequestInit).method === "PUT");
    expect(JSON.parse((put?.[1] as RequestInit).body as string)).toEqual({ expectedRevision: 4, milestoneIds: [2, 1] });
  });
});

describe("Linked work beside Critical path", () => {
  test("both on: the two toggles are independent keys; the page asks for the chain and the linked rows still show", async () => {
    localStorage.setItem("astrolabe.viewSettings.timeline.criticalPath", "true");
    server = { ...viewOf(LINKED), criticalChain: { members: [], links: [], truncated: false } };
    await openPage(true);
    expect(viewUrls).toEqual(["/api/v1/views/team/1?criticalChain=true"]);
    expect(rowHeaders()).toEqual(["tl-a", "tl-b", "tg-beforePlatform", "tg-afterPlatform"]);
  });
});
