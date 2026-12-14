import { describe, expect, test } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/react";
import CriticalChain from "./CriticalChain";
import type { ProjectView, UpstreamEntity } from "../api/milestones";
import type { TeamCriticalChain } from "../api/teams";
import { renderWithProviders } from "../test/render";

const entry = (id: number, over: Partial<UpstreamEntity> = {}): UpstreamEntity => ({
  kind: "MILESTONE",
  id,
  name: `m${id}`,
  projectId: 90 + id,
  projectName: `P${id}`,
  startDate: "2027-02-01",
  endDate: "2027-02-05",
  slackDays: 0,
  critical: true,
  hops: 1,
  ...over,
});

/** `ghostIds`: milestones of other projects that a link names, i.e. drawn as ghost rows on the timeline (their upstream entries are not listed here). */
const viewOf = (upstream: UpstreamEntity[], upstreamTruncated = false, ghostIds: number[] = [], criticalChain: TeamCriticalChain = { members: [], links: [], truncated: false }) =>
  ({
    project: { id: 7 },
    dependencies: ghostIds.map((id) => ({
      id,
      predecessor: { kind: "MILESTONE", id, name: `m${id}`, projectId: 90 + id, projectName: `P${id}`, startDate: "2027-02-01", endDate: "2027-02-05" },
      successor: { kind: "PROJECT", id: 7, name: "Mine", projectId: 7, projectName: "Mine", startDate: null, endDate: null },
    })),
    criticalPath: { upstream, upstreamTruncated },
    criticalChain,
  }) as unknown as ProjectView;

const cells = (table: HTMLElement) => within(table).getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));

describe("CriticalChain", () => {
  test("a chain inside the project: the empty state, no table, and the slack group says none", () => {
    renderWithProviders(<CriticalChain view={viewOf([])} />);
    expect(screen.getByRole("heading", { level: 3, name: "Critical chain" })).toBeInTheDocument();
    expect(screen.getByText("None: the chain lies inside this project.")).toBeInTheDocument();
    expect(screen.getByText("None.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: /Show the upstream entries/ })).toBeNull();
  });

  test("only a critical neighbour (a ghost row): the chain does NOT lie inside this project, so the empty state says there is nothing beyond the neighbours", () => {
    renderWithProviders(<CriticalChain view={viewOf([entry(1)], false, [1])} />);
    expect(screen.getByText("Every member of the chain is drawn on the timeline.")).toBeInTheDocument();
    expect(screen.queryByText("None: the chain lies inside this project.")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  test("the chain keeps the server's order, each name links into its project with the visible text in its accessible name", () => {
    renderWithProviders(<CriticalChain view={viewOf([entry(1, { hops: 2 }), entry(2, { kind: "PROJECT", name: "Gamma", projectName: "Gamma", projectId: 98 })])} />);
    expect(cells(screen.getByRole("table", { name: "Critical chain members in other projects" }))).toEqual([
      ["2", "m1", "Milestone", "P1", "2027-02-01 – 2027-02-05", "0 working days"],
      ["1", "Gamma", "Project", "Gamma", "2027-02-01 – 2027-02-05", "0 working days"],
    ]);
    const link = screen.getByRole("link", { name: "m1 - open the milestone in project P1" });
    expect(link).toHaveAttribute("href", "/projects/91?milestone=1");
    expect(link).toHaveTextContent("m1");
    expect(screen.getByRole("link", { name: "Gamma - open project Gamma" })).toHaveAttribute("href", "/projects/98");
  });

  test("the entries with slack sit behind a disclosure, singular and plural working days; the truncation note counts the rows listed, ghost rows excluded", async () => {
    const user = userEvent.setup();
    // entry 4 has slack too but is a ghost row: sent by the server, not in the table, so not in the note
    const upstream = [entry(1), entry(2, { slackDays: 1, critical: false }), entry(3, { slackDays: 6, critical: false }), entry(4, { slackDays: 2, critical: false })];
    renderWithProviders(<CriticalChain view={viewOf(upstream, true, [4])} />);
    expect(screen.queryByRole("table", { name: "Upstream entries with slack" })).toBeNull();
    expect(screen.getByText("Showing the 2 entries with the least slack; more are not shown.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show the upstream entries with slack" }));
    expect(cells(await screen.findByRole("table", { name: "Upstream entries with slack" })).map((row) => row[5])).toEqual(["1 working day", "6 working days"]);
    await user.click(screen.getByRole("button", { name: "Hide the upstream entries with slack" }));
    expect(screen.queryByRole("table", { name: "Upstream entries with slack" })).toBeNull();
  });

  test("a cut list whose remaining entries are all ghost rows still says more are not shown, without a count", () => {
    renderWithProviders(<CriticalChain view={viewOf([entry(4, { slackDays: 2, critical: false })], true, [4])} />);
    expect(screen.getByText("More upstream entries with slack are not shown.")).toBeInTheDocument();
  });

  test("a member the timeline draws (a chain member) is not listed; the one past the chain's cap is, with the cut said, and the arrows table is the text of the drawn arrows", async () => {
    const user = userEvent.setup();
    const chain: TeamCriticalChain = {
      members: [
        { kind: "MILESTONE", id: 1, name: "m1", projectId: 91, projectName: "P1", teamId: 4, teamName: "Backend", startDate: "2027-02-01", endDate: "2027-02-05", hops: 1, chainOf: [7] },
        { kind: "MILESTONE", id: 2, name: "m2", projectId: 92, projectName: "P2", teamId: 4, teamName: "Backend", startDate: "2027-02-08", endDate: "2027-02-12", hops: 2, chainOf: [7] },
      ],
      links: [{ id: 501, predecessor: { kind: "MILESTONE", id: 2 }, successor: { kind: "MILESTONE", id: 1 }, type: "FS", lagDays: 2 }],
      truncated: true,
    };
    renderWithProviders(<CriticalChain view={viewOf([entry(1), entry(2, { hops: 2 }), entry(3, { hops: 3 })], false, [], chain)} />);
    expect(cells(screen.getByRole("table", { name: "Critical chain members in other projects" })).map((row) => row[1])).toEqual(["m3"]);
    expect(screen.getByText("The chain is longer than the timeline shows: the members nearest to this project are drawn; the others are listed above.")).toBeInTheDocument();
    expect(screen.queryByText(/more links/)).toBeNull();
    expect(screen.getByText("Critical arrows", { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Critical arrows on this page" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show the critical arrows" }));
    const arrows = within(await screen.findByRole("table", { name: "Critical arrows on this page" }));
    expect(arrows.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent))).toEqual([[expect.stringContaining("m2"), expect.stringContaining("m1"), "Finish → Start (FS)", "2 working days"]]);
  });

  test("a cut that only hit the links list says so apart: no member is listed, so no 'the others are listed above', and no count", () => {
    const member = { kind: "MILESTONE" as const, id: 1, name: "m1", projectId: 91, projectName: "P1", teamId: 4, teamName: "Backend", startDate: "2027-02-01", endDate: "2027-02-05", hops: 1, chainOf: [7] };
    renderWithProviders(<CriticalChain view={viewOf([entry(1)], false, [], { members: [member], links: [], truncated: true })} />);
    expect(screen.getByText("The chain has more links than the timeline shows: some critical arrows are not drawn.")).toBeInTheDocument();
    expect(screen.queryByText(/The chain is longer/)).toBeNull();
    expect(screen.getByText("Every member of the chain is drawn on the timeline.")).toBeInTheDocument();
  });

  test("no arrows heading and no cut note when the chain has no link and was not cut", () => {
    renderWithProviders(<CriticalChain view={viewOf([entry(1)])} />);
    expect(screen.queryByText("Critical arrows", { exact: true })).toBeNull();
    expect(screen.queryByText(/The chain is longer/)).toBeNull();
  });

  test("no truncation note unless the server cut the list", () => {
    renderWithProviders(<CriticalChain view={viewOf([entry(2, { slackDays: 1, critical: false })])} />);
    expect(screen.queryByText(/not shown/)).toBeNull();
  });

  test("a milestone of this project that drives another project's end adds the last part: its sentence, no cut line, and the table without a project column", async () => {
    const own = [{ id: 5, name: "Own", projectId: 7, slackDays: 3, critical: false }];
    const chain: TeamCriticalChain = { members: [], links: [], truncated: false, drivenProjects: [{ projectId: 20, projectName: "Zeta", milestoneIds: [5] }] };
    renderWithProviders(<CriticalChain view={{ ...viewOf([]), scheduled: own, criticalChain: chain } as unknown as ProjectView} />);
    expect(screen.getByText("Drives other projects")).toBeInTheDocument();
    expect(screen.getByText(/^1 milestone of this project drives the end of other projects \(one or more\)/)).toBeInTheDocument();
    expect(screen.queryByText(/more projects than the page lists/)).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Show the milestones that drive other projects" }));
    const table = screen.getByRole("table", { name: "Milestones that drive other projects" });
    expect(cells(table)).toEqual([["Own", "3 working days", "Zeta"]]);
    expect(within(table).getByRole("link", { name: "Open project Zeta" })).toHaveAttribute("href", "/projects/20");
  });

  test("without a driven milestone (no key, or an id the page does not hold) there is no such part", () => {
    const chain: TeamCriticalChain = { members: [], links: [], truncated: false, drivenProjects: [{ projectId: 20, projectName: "Zeta", milestoneIds: [99] }] };
    renderWithProviders(<CriticalChain view={{ ...viewOf([]), scheduled: [], criticalChain: chain } as unknown as ProjectView} />);
    expect(screen.queryByText("Drives other projects")).toBeNull();
  });
  test("a project whose START drives another's end (no milestone behind it): the part mounts with the sentence and a link, no milestone intro, no table", () => {
    const own = [{ id: 5, name: "Own", projectId: 7, slackDays: 3, critical: false }];
    const chain: TeamCriticalChain = { members: [], links: [], truncated: false, drivenProjects: [{ projectId: 20, projectName: "Zeta", milestoneIds: [], drivenByStart: true }, { projectId: 21, projectName: "Eta", milestoneIds: [], drivenByStart: true }] };
    renderWithProviders(<CriticalChain view={{ ...viewOf([]), scheduled: own, criticalChain: chain } as unknown as ProjectView} />);
    expect(screen.getByText("Drives other projects")).toBeInTheDocument();
    expect(screen.getByText("The start of this project drives the end of 2 other projects (dependencies from the whole project have no slack toward those ends):")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open project Zeta" })).toHaveAttribute("href", "/projects/20");
    expect(screen.getByRole("link", { name: "Open project Eta" })).toHaveAttribute("href", "/projects/21");
    expect(screen.queryByText(/milestones? of this project drives?/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Show the milestones that drive other projects" })).toBeNull();
  });

  test("a cut list with only start entries still says so, counting the projects listed", () => {
    const chain: TeamCriticalChain = { members: [], links: [], truncated: false, drivenTruncated: true, drivenProjects: [{ projectId: 20, projectName: "Zeta", milestoneIds: [], drivenByStart: true }, { projectId: 21, projectName: "Eta", milestoneIds: [], drivenByStart: true }] };
    renderWithProviders(<CriticalChain view={{ ...viewOf([]), scheduled: [], criticalChain: chain } as unknown as ProjectView} />);
    expect(screen.getByText("This project drives the end of more projects than the page lists: the first 2 projects are listed.")).toBeInTheDocument();
  });

  test("a start with no scheduled milestone page rows at all still mounts the part (the start needs no row)", () => {
    const chain: TeamCriticalChain = { members: [], links: [], truncated: false, drivenProjects: [{ projectId: 20, projectName: "Zeta", milestoneIds: [], drivenByStart: true }] };
    renderWithProviders(<CriticalChain view={{ ...viewOf([]), scheduled: [], criticalChain: chain } as unknown as ProjectView} />);
    expect(screen.getByText("The start of this project drives the end of 1 other project (a dependency from the whole project has no slack toward that end):")).toBeInTheDocument();
  });

  describe("the way toward a driven project's end (2.9.0)", () => {
    const wayMember = (id: number, over: Partial<TeamCriticalChain["members"][number]> = {}): TeamCriticalChain["members"][number] => ({
      kind: "MILESTONE",
      id,
      name: `w${id}`,
      projectId: 90 + id,
      projectName: `P${id}`,
      teamId: 3,
      teamName: "Backend",
      startDate: "2027-03-01",
      endDate: "2027-03-05",
      hops: 1,
      chainOf: [31],
      ...over,
    });
    const WAY = (truncated = false): TeamCriticalChain => ({
      members: [],
      links: [],
      truncated: false,
      drivenProjects: [{ projectId: 31, projectName: "Eta", milestoneIds: [], drivenByStart: true }],
      drivenChain: {
        members: [wayMember(5), wayMember(6)],
        links: [{ id: 601, predecessor: { kind: "MILESTONE", id: 5 }, successor: { kind: "MILESTONE", id: 6 }, type: "FS", lagDays: 0 }],
        dependencyIds: [],
        truncated,
      },
    });

    test("the Critical arrows table lists the way's links, with a sentence that says what they are; with none, no sentence", async () => {
      renderWithProviders(<CriticalChain view={viewOf([], false, [], WAY())} />);
      expect(screen.getByText("The arrows below also include the way from this project to the end of the projects it drives; its dimmed rows are on the timeline too.")).toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole("button", { name: "Show the critical arrows" }));
      expect(within(screen.getByRole("table", { name: "Critical arrows on this page" })).getAllByRole("row")).toHaveLength(2);
    });

    test("the cut line only when the server cut the way", () => {
      const { unmount } = renderWithProviders(<CriticalChain view={viewOf([], false, [], WAY(true))} />);
      expect(screen.getByText("The way to the end of the projects this project drives is longer than the timeline shows: the rows and arrows nearest to this project are drawn.")).toBeInTheDocument();
      unmount();
      renderWithProviders(<CriticalChain view={viewOf([], false, [], WAY())} />);
      expect(screen.queryByText(/The way to the end of the projects this project drives/)).toBeNull();
    });

    test("a cut way with no link and no dependency: the cut line shows, the arrows sentence does not (the page's own critical link still makes the table)", () => {
      const view = viewOf([], false, [], { members: [], links: [], truncated: true, drivenChain: { members: [], links: [], dependencyIds: [], truncated: true } });
      const own = { id: 701, predecessor: { kind: "MILESTONE", id: 1, name: "m1", projectId: 91, projectName: "P1", startDate: "2027-02-01", endDate: "2027-02-05" }, successor: { kind: "MILESTONE", id: 2, name: "m2", projectId: 7, projectName: "Mine", startDate: "2027-02-08", endDate: "2027-02-09" }, type: "FS", lagDays: 0, critical: true };
      renderWithProviders(<CriticalChain view={{ ...view, dependencies: [own] } as unknown as ProjectView} />);
      expect(screen.getByText("The way to the end of the projects this project drives is longer than the timeline shows: the rows and arrows nearest to this project are drawn.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Show the critical arrows" })).toBeInTheDocument();
      expect(screen.queryByText(/The arrows below also include the way/)).toBeNull();
    });

    test("without the key there is neither the sentence nor the cut line", () => {
      renderWithProviders(<CriticalChain view={viewOf([], false, [], { members: [], links: [], truncated: false, drivenProjects: WAY().drivenProjects })} />);
      expect(screen.queryByText(/The arrows below also include the way/)).toBeNull();
      expect(screen.queryByText(/The way to the end/)).toBeNull();
    });
  });
});
