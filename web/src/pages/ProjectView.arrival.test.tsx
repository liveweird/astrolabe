import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { Route, Routes, useLocation } from "react-router-dom";
import ProjectView from "./ProjectView";
import type { ProjectMilestone, ProjectView as ProjectViewDocument } from "../api/milestones";
import { jsonResponse, routeFetch } from "../test/http";
import { planView } from "../test/planView";
import { renderWithProviders } from "../test/render";
import { linksView } from "../test/jiraLinks";

// A milestone's address on the project page (1.31): `?milestone=M` marks and focuses its timeline row (or its tray row), then leaves
// the address; a milestone the project does not have is a notice, not an error page. The hook's own cases: hooks/useMilestoneArrival.test.tsx.
// And the not-scheduled address (`?milestones=unscheduled`): the Unscheduled heading takes the focus once. The hook's own cases: hooks/useUnscheduledArrival.test.tsx.

// The project view's cache key (`hooks/useMilestoneSchedule.ts`), spelled out so a key change fails here.
const PROJECT_VIEW_KEY = ["plan", "project", 7, { baseline: null }];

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
  slackDays: null,
  critical: false,
  pinned: false,
  can: { edit: true, delete: true, schedule: true },
  ...over,
});

const viewOf = (scheduled: ProjectMilestone[], unscheduled: ProjectMilestone[]): ProjectViewDocument => ({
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
    can: { edit: true, delete: true, editTargetWindow: false, createMilestone: true, createDependency: false },
  },
  span: scheduled.length === 0 ? null : { start: "2027-01-11", end: "2027-01-15" },
  drift: null,
  scheduled,
  unscheduled,
  dependencies: [],
  idleGaps: [],
  criticalPath: { upstream: [], upstreamTruncated: false },
  criticalChain: { members: [], links: [], truncated: false },
});

let project: ProjectViewDocument;

beforeEach(() => {
  project = viewOf([milestone(1, "Discovery"), milestone(2, "Build", { startDate: "2027-01-04", endDate: "2027-01-08" })], [milestone(3, "Rollout", { startDate: null, endDate: null })]);
  vi.stubGlobal(
    "fetch",
    routeFetch({
      "GET /api/v1/views/project/7": () => project,
      "GET /api/v1/views/jira-links": linksView(),
      "GET /api/v1/public-holidays": { items: [] },
      "GET /api/v1/capacity-pools": { items: [] },
      "GET /api/v1/teams": { items: [], page: 1, pageSize: 100, total: 0 },
      "GET /api/v1/views/plan": planView(),
      "GET /api/v1/baselines": { items: [], can: { manage: false } },
      "GET /api/v1/schedule-proposals/teams": { items: [], truncated: false },
    }),
  );
  localStorage.setItem("astrolabe.auth.token", "fake-token");
  localStorage.setItem("astrolabe.auth.roles", JSON.stringify(["USER"]));
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}

const renderPage = (route: string) =>
  renderWithProviders(
    <main id="main-content" tabIndex={-1}>
      <Routes>
        <Route path="/projects/:id" element={<ProjectView />} />
      </Routes>
      <Where />
    </main>,
    { route },
  );
const where = () => screen.getByTestId("where").textContent;

describe("a milestone's address on the project page", () => {
  test("a scheduled milestone: its timeline row header is marked and focused, the parameter leaves the address", async () => {
    renderPage("/projects/7?milestone=2");
    const header = await screen.findByRole("rowheader", { name: /^Build/ });
    await waitFor(() => expect(header).toHaveFocus());
    expect(header).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("rowheader", { name: /^Discovery/ })).not.toHaveAttribute("aria-current");
    await waitFor(() => expect(where()).toBe("/projects/7"));
  });

  test("an unscheduled milestone: its tray row is marked and focused, no timeline row is marked", async () => {
    renderPage("/projects/7?milestone=3&other=keep");
    const tray = await screen.findByRole("table", { name: "Unscheduled milestones" });
    const row = within(tray).getByRole("row", { name: /Rollout/ });
    await waitFor(() => expect(row).toHaveFocus());
    expect(row).toHaveAttribute("aria-current", "true");
    expect(within(screen.getByRole("grid")).queryAllByRole("rowheader").filter((cell) => cell.hasAttribute("aria-current"))).toHaveLength(0);
    await waitFor(() => expect(where()).toBe("/projects/7?other=keep"));
  });

  test("a milestone the project does not have: a dismissible notice, the page works, nothing is marked, the parameter leaves the address", async () => {
    const user = userEvent.setup();
    renderPage("/projects/7?milestone=99");
    // the visible note is a plain `note`; the always-mounted polite status region says it
    expect(await screen.findByRole("note")).toHaveTextContent(/That milestone is not in this project any more/);
    await waitFor(() => expect(screen.getAllByRole("status").map((region) => region.textContent).join("")).toMatch(/That milestone is not in this project any more/));
    expect(await screen.findByRole("grid", { name: "Milestone timeline" })).toBeInTheDocument();
    expect(document.querySelectorAll("[aria-current]")).toHaveLength(0);
    await waitFor(() => expect(where()).toBe("/projects/7"));
    await user.click(screen.getByRole("button", { name: "Dismiss this notice" }));
    expect(screen.queryByRole("note")).toBeNull();
    await waitFor(() => expect(screen.getAllByRole("status").map((region) => region.textContent).join("")).not.toMatch(/That milestone/));
  });

  test("a milestone an outline version named and a later edit deleted (its link from the version page): the same quiet notice, no error, the page works", async () => {
    renderPage("/projects/7?milestone=12345");
    expect(await screen.findByRole("note")).toHaveTextContent(/That milestone is not in this project any more/);
    expect(await screen.findByRole("grid", { name: "Milestone timeline" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelectorAll("[aria-current]")).toHaveLength(0);
    await waitFor(() => expect(where()).toBe("/projects/7"));
  });

  test("a failed refetch behind a cached copy that lacks the milestone says nothing: no notice, the address is left as it came", async () => {
    vi.stubGlobal(
      "fetch",
      routeFetch({
        "GET /api/v1/views/project/7": () => jsonResponse(500, { title: "Server error", status: 500 }),
        "GET /api/v1/public-holidays": { items: [] },
        "GET /api/v1/capacity-pools": { items: [] },
        "GET /api/v1/teams": { items: [], page: 1, pageSize: 100, total: 0 },
        "GET /api/v1/views/jira-links": linksView(),
        "GET /api/v1/views/plan": planView(),
        "GET /api/v1/baselines": { items: [], can: { manage: false } },
        "GET /api/v1/schedule-proposals/teams": { items: [], truncated: false },
      }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(PROJECT_VIEW_KEY, project);
    renderWithProviders(
      <main id="main-content" tabIndex={-1}>
        <Routes>
          <Route path="/projects/:id" element={<ProjectView />} />
        </Routes>
        <Where />
      </main>,
      { route: "/projects/7?milestone=99", queryClient },
    );
    await screen.findByRole("grid", { name: "Milestone timeline" });
    await waitFor(() => expect(queryClient.getQueryState(PROJECT_VIEW_KEY)?.status).toBe("error"));
    expect(screen.queryByText(/That milestone is not in this project any more/)).toBeNull();
    expect(where()).toBe("/projects/7?milestone=99");
  });

  test("the focus is taken once: after it moved on, a later write of the view does not take it back", async () => {
    renderPage("/projects/7?milestone=2");
    const header = await screen.findByRole("rowheader", { name: /^Build/ });
    await waitFor(() => expect(header).toHaveFocus());
    await waitFor(() => expect(where()).toBe("/projects/7"));
    // the page re-renders (a zoom change); the mark stays and the row does not take the focus back from the control the user moved to
    const month = screen.getByRole("radio", { name: "Month" });
    await userEvent.setup().click(month);
    expect(screen.getByRole("rowheader", { name: /^Build/ })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("rowheader", { name: /^Build/ })).not.toHaveFocus();
    expect(month).toHaveFocus();
  });
});

describe("the not-scheduled address on the project page (?milestones=unscheduled)", () => {
  test("the Unscheduled heading takes the focus once the view is here, and the parameter leaves the address (the others kept)", async () => {
    renderPage("/projects/7?milestones=unscheduled&other=keep");
    const heading = await screen.findByRole("heading", { level: 3, name: "Unscheduled" });
    await waitFor(() => expect(heading).toHaveFocus());
    await waitFor(() => expect(where()).toBe("/projects/7?other=keep"));
    // the tray stays beneath it, and nothing is marked as a milestone's address would
    expect(within(screen.getByRole("table", { name: "Unscheduled milestones" })).getByRole("row", { name: /Rollout/ })).not.toHaveAttribute("aria-current");
  });

  test("a project with every milestone scheduled: the heading is focused all the same, above the 'Every milestone is scheduled' line", async () => {
    project = viewOf(project.scheduled, []);
    renderPage("/projects/7?milestones=unscheduled");
    const heading = await screen.findByRole("heading", { level: 3, name: "Unscheduled" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText("Every milestone is scheduled.")).toBeInTheDocument();
    await waitFor(() => expect(where()).toBe("/projects/7"));
  });

  test("a project with no milestone has no section: nothing takes the focus, the parameter is dropped", async () => {
    project = viewOf([], []);
    renderPage("/projects/7?milestones=unscheduled");
    expect(await screen.findByText("No milestones yet")).toBeInTheDocument();
    await waitFor(() => expect(where()).toBe("/projects/7"));
    expect(document.body).toHaveFocus();
  });

  test.each(["scheduled", "all", "bogus"])("the retired word %s is ignored and dropped: no focus", async (word) => {
    renderPage(`/projects/7?milestones=${word}`);
    const heading = await screen.findByRole("heading", { level: 3, name: "Unscheduled" });
    await waitFor(() => expect(where()).toBe("/projects/7"));
    expect(heading).not.toHaveFocus();
  });

  test("a failed read says nothing: no page, no focus, the address stays as it came", async () => {
    vi.stubGlobal(
      "fetch",
      routeFetch({
        "GET /api/v1/views/project/7": () => jsonResponse(500, { title: "Server error", status: 500 }),
        "GET /api/v1/public-holidays": { items: [] },
        "GET /api/v1/capacity-pools": { items: [] },
        "GET /api/v1/teams": { items: [], page: 1, pageSize: 100, total: 0 },
        "GET /api/v1/views/plan": planView(),
        "GET /api/v1/baselines": { items: [], can: { manage: false } },
        "GET /api/v1/schedule-proposals/teams": { items: [], truncated: false },
      }),
    );
    renderPage("/projects/7?milestones=unscheduled");
    expect(await screen.findByText("Could not load the project")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3, name: "Unscheduled" })).toBeNull();
    expect(where()).toBe("/projects/7?milestones=unscheduled");
  });

  test("a milestone's address wins: its tray row takes the focus, not the heading, and both parameters leave", async () => {
    renderPage("/projects/7?milestone=3&milestones=unscheduled");
    const tray = await screen.findByRole("table", { name: "Unscheduled milestones" });
    const row = within(tray).getByRole("row", { name: /Rollout/ });
    await waitFor(() => expect(row).toHaveFocus());
    await waitFor(() => expect(where()).toBe("/projects/7"));
    expect(screen.getByRole("heading", { level: 3, name: "Unscheduled" })).not.toHaveFocus();
  });
});
