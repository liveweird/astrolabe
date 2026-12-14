import { describe, expect, test } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/react";
import TeamCriticalChain, { TeamCriticalNote } from "./TeamCriticalChain";
import type { ProjectDependency } from "../api/dependencies";
import type { TeamChainMember, TeamCriticalChain as ChainBlock, TeamMilestone } from "../api/teams";
import { renderWithProviders } from "../test/render";

// The Critical chain section (the accessible surface of the critical arrows) and the note under the timeline's title.

const member = (kind: "MILESTONE" | "PROJECT", id: number, name: string, projectName: string, teamName: string | null, start: string): TeamChainMember => ({
  kind,
  id,
  name,
  projectId: kind === "PROJECT" ? id : 70 + id,
  projectName: kind === "PROJECT" ? name : projectName,
  teamId: teamName === null ? null : 9,
  teamName,
  startDate: start,
  endDate: start,
  hops: 1,
  chainOf: [7],
});

const UP = member("MILESTONE", 1, "tg-up", "Alpha", "Platform", "2027-01-04");
const NEAR = member("MILESTONE", 2, "tg-near", "Beta", "Platform", "2027-01-11");
const WHOLE = member("PROJECT", 3, "Gamma", "Gamma", null, "2026-12-28");

const CHAIN: ChainBlock = {
  members: [NEAR, UP, WHOLE],
  links: [
    { id: 201, predecessor: { kind: "MILESTONE", id: 1 }, successor: { kind: "MILESTONE", id: 2 }, type: "FS", lagDays: 0 },
    { id: 202, predecessor: { kind: "PROJECT", id: 3 }, successor: { kind: "MILESTONE", id: 1 }, type: "SS", lagDays: -2 },
  ],
  truncated: false,
};

const ownLink = (id: number, critical: boolean): ProjectDependency =>
  ({
    id,
    predecessor: { kind: "MILESTONE", id: 2, name: "tg-near", projectId: 72, projectName: "Beta", teamId: 9, teamName: "Platform", startDate: "2027-01-11", endDate: "2027-01-11" },
    successor: { kind: "MILESTONE", id: 8, name: "tv-a", projectId: 7, projectName: "Invoices", teamId: 1, teamName: "Payments", startDate: "2027-01-18", endDate: "2027-01-18" },
    type: "FS",
    lagDays: 0,
    critical,
  }) as unknown as ProjectDependency;

const scheduledMilestone = (id: number, name: string, over: Partial<TeamMilestone> = {}): TeamMilestone =>
  ({ id, name, projectId: 7, projectName: "Invoices", slackDays: 0, critical: true, ...over }) as unknown as TeamMilestone;

const renderSection = (chain: ChainBlock | undefined = CHAIN, dependencies: ProjectDependency[] = [], scheduled: TeamMilestone[] = []) =>
  renderWithProviders(<TeamCriticalChain view={{ dependencies, scheduled }} chain={chain} />);

describe("TeamCriticalChain", () => {
  test("an h3 'Critical chain', one sentence with the member count, and the table behind a disclosure (closed: no table in the DOM)", async () => {
    renderSection();
    expect(screen.getByRole("heading", { level: 3, name: "Critical chain" })).toBeInTheDocument();
    expect(screen.getByText(/^3 dimmed rows on the timeline \(milestones of other teams, or whole projects\) lie on the critical chain/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    const button = screen.getByRole("button", { name: "Show the critical arrows" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    await userEvent.setup().click(button);
    expect(screen.getByRole("button", { name: "Hide the critical arrows" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("table", { name: "Critical arrows on this page" })).toBeInTheDocument();
  });

  test("the intro never claims every listed dependency is drawn", () => {
    renderSection();
    expect(screen.getByText(/The table below lists the critical dependencies of this chain; an arrow is drawn only between rows on the timeline\./)).toBeInTheDocument();
  });

  test("no sentence about a chain that has not arrived (the team's own critical link alone makes the section); an empty chain has a sentence of its own", () => {
    const { unmount } = renderWithProviders(<TeamCriticalChain view={{ dependencies: [ownLink(41, true)], scheduled: [] }} chain={undefined} />);
    expect(screen.getByRole("heading", { level: 3, name: "Critical chain" })).toBeInTheDocument();
    expect(screen.queryByText(/dimmed row/)).toBeNull();
    expect(screen.queryByText(/No milestone of another team/)).toBeNull();
    unmount();
    renderSection({ members: [], links: [], truncated: false }, [ownLink(41, true)]);
    expect(screen.getByText(/^No milestone of another team and no whole project lies on the critical chain through this team's work\./)).toBeInTheDocument();
    expect(screen.queryByText(/^0 dimmed rows/)).toBeNull();
  });

  test("the sentence is singular for one row", () => {
    // one member and no block link: the team's own critical link alone makes the section
    renderSection({ members: [UP], links: [], truncated: false }, [ownLink(41, true)]);
    expect(screen.getByText(/^1 dimmed row on the timeline \(a milestone of another team, or a whole project\) lies on the critical chain/)).toBeInTheDocument();
  });

  test("one table row per critical arrow: predecessor and successor with their project and team as links, the type and the lag (a lead worded as such)", async () => {
    renderSection();
    await userEvent.setup().click(screen.getByRole("button", { name: "Show the critical arrows" }));
    const rows = within(screen.getByRole("table", { name: "Critical arrows on this page" })).getAllByRole("row");
    // chain order: the whole project (it starts first) before the milestone that follows it
    expect(rows.map((row) => within(row).getAllByRole(row === rows[0] ? "columnheader" : "cell").map((cell) => cell.textContent))).toEqual([
      ["Predecessor", "Successor", "Type", "Lag"],
      ["Project GammaGamma", "tg-upAlphaPlatform", "Start → Start (SS)", "-2 working days (lead)"],
      ["tg-upAlphaPlatform", "tg-nearBetaPlatform", "Finish → Start (FS)", "0 working days"],
    ]);
    expect(within(rows[2]).getAllByRole("link").map((link) => [link.getAttribute("href"), link.getAttribute("aria-label")])).toEqual([
      ["/projects/71?milestone=1", "Open milestone tg-up"],
      ["/projects/71", "Open project Alpha"],
      ["/teams/9", "Open team Platform"],
      ["/projects/72?milestone=2", "Open milestone tg-near"],
      ["/projects/72", "Open project Beta"],
      ["/teams/9", "Open team Platform"],
    ]);
    // a whole project has its project link and no team link
    expect(within(rows[1]).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/projects/3", "/projects/71?milestone=1", "/projects/71", "/teams/9"]);
  });

  test("the team's own critical link is listed beside the block's; one that is not critical is not", async () => {
    renderSection(CHAIN, [ownLink(41, true), ownLink(42, false)]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Show the critical arrows" }));
    expect(within(screen.getByRole("table", { name: "Critical arrows on this page" })).getAllByRole("row")).toHaveLength(4); // the header, the two chain links and the one own link
  });

  test("with no critical arrow there is no section", () => {
    renderSection({ members: [], links: [], truncated: false }, [ownLink(42, false)]);
    expect(screen.queryByRole("heading")).toBeNull();
  });

  test("the cut line only when the server cut the chain, naming how many members are drawn", () => {
    const { rerender } = renderSection();
    expect(screen.queryByText(/The chain is longer than the page shows/)).toBeNull();
    rerender(<TeamCriticalChain view={{ dependencies: [], scheduled: [] }} chain={{ ...CHAIN, truncated: true }} />);
    expect(screen.getByText("The chain is longer than the page shows: the 3 members nearest to this team's milestones are drawn.")).toBeInTheDocument();
  });
});

describe("TeamCriticalChain: the projects the team's milestones drive (2.5.0)", () => {
  const PA = scheduledMilestone(11, "td-a", { projectId: 7, projectName: "Invoices", slackDays: 3, critical: false });
  const PB = scheduledMilestone(12, "td-b", { projectId: 8, projectName: "Payouts", slackDays: 0, critical: true });
  const DRIVING: ChainBlock = {
    members: [],
    links: [],
    truncated: false,
    drivenProjects: [
      { projectId: 31, projectName: "Eta", milestoneIds: [11, 12] },
      { projectId: 32, projectName: "Zeta", milestoneIds: [12] },
    ],
  };

  test("the section mounts with driven rows and no critical arrow: the h3, the drives sentence with a count, a table behind its own disclosure, and none of the arrows' sentences", async () => {
    renderSection(DRIVING, [], [PA, PB]);
    expect(screen.getByRole("heading", { level: 3, name: "Critical chain" })).toBeInTheDocument();
    expect(screen.getByText(/^2 milestones of this team drive the end of other projects/)).toBeInTheDocument();
    expect(screen.queryByText(/No milestone of another team/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Show the critical arrows" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    const button = screen.getByRole("button", { name: "Show the milestones that drive other projects" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    await userEvent.setup().click(button);
    expect(screen.getByRole("table", { name: "Milestones that drive other projects" })).toBeInTheDocument();
  });

  test("the table: the milestone, its own project, its own slack and the driven projects, each name a link to its page", async () => {
    renderSection(DRIVING, [], [PA, PB]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Show the milestones that drive other projects" }));
    const rows = within(screen.getByRole("table", { name: "Milestones that drive other projects" })).getAllByRole("row");
    expect(rows.map((row) => within(row).getAllByRole(row === rows[0] ? "columnheader" : "cell").map((cell) => cell.textContent))).toEqual([
      ["Milestone", "Project", "Slack", "Drives the end of"],
      ["td-a", "Invoices", "3 working days", "Eta"],
      ["td-b", "Payouts", "0 critical path", "EtaZeta"],
    ]);
    expect(within(rows[2]).getAllByRole("link").map((link) => [link.getAttribute("href"), link.getAttribute("aria-label")])).toEqual([
      ["/projects/8?milestone=12", "Open milestone td-b"],
      ["/projects/8", "Open project Payouts"],
      ["/projects/31", "Open project Eta"],
      ["/projects/32", "Open project Zeta"],
    ]);
  });

  test("the sentence is singular for one milestone, and the arrows' table keeps its place when the team has critical arrows too", async () => {
    renderSection({ ...DRIVING, drivenProjects: [{ projectId: 31, projectName: "Eta", milestoneIds: [11] }] }, [ownLink(41, true)], [PA]);
    expect(screen.getByText(/^1 milestone of this team drives the end of other projects \(one or more; it has no slack toward those ends\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show the critical arrows" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show the milestones that drive other projects" })).toBeInTheDocument();
  });

  test("the cut sentence only when the server cut the list, naming how many projects are listed", () => {
    const { rerender } = renderSection(DRIVING, [], [PA, PB]);
    expect(screen.queryByText(/drives the end of more projects than the page lists/)).toBeNull();
    rerender(<TeamCriticalChain view={{ dependencies: [], scheduled: [PA, PB] }} chain={{ ...DRIVING, drivenTruncated: true }} />);
    expect(screen.getByText("This team drives the end of more projects than the page lists: the first 2 projects are listed.")).toBeInTheDocument();
  });

  test("a milestone the view does not hold has no row; with none, and no arrow, there is no section", () => {
    renderSection(DRIVING, [], [scheduledMilestone(99, "td-other")]);
    expect(screen.queryByRole("heading")).toBeNull();
  });

  test("a block without the keys changes nothing: the section is the arrows' alone", () => {
    renderSection(CHAIN, [], [PA]);
    expect(screen.queryByText(/drive the end/)).toBeNull();
    expect(screen.queryByRole("button", { name: /milestones that drive/ })).toBeNull();
  });
});

describe("TeamCriticalChain with the way toward a driven project's end (2.9.0)", () => {
  // tg-near (2027-01-11) is a member of the chain; the way adds "dv-one" (and lists tg-near again): a driven link and a dependencies[] row named in dependencyIds.
  const ONE: TeamChainMember = { ...member("MILESTONE", 5, "dv-one", "Delta", "Platform", "2027-02-01"), chainOf: [31] };
  const WAY: ChainBlock = {
    ...CHAIN,
    drivenProjects: [{ projectId: 31, projectName: "Eta", milestoneIds: [11] }],
    drivenChain: { members: [ONE, { ...NEAR, chainOf: [31] }], links: [{ id: 301, predecessor: { kind: "MILESTONE", id: 2 }, successor: { kind: "MILESTONE", id: 5 }, type: "FS", lagDays: 0 }], dependencyIds: [42], truncated: false },
  };

  test("a sentence counts the rows the way adds to the chain's own (a member of both lists is not counted twice) and its links and the named dependency are in the table", async () => {
    renderSection(WAY, [ownLink(42, false)]);
    expect(screen.getByText(/^3 dimmed rows on the timeline/)).toBeInTheDocument();
    expect(screen.getByText("1 more dimmed row lies on the way from this team's milestones to the end of a project they drive; the table below lists the dependencies of that way too.")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Show the critical arrows" }));
    const rows = within(screen.getByRole("table", { name: "Critical arrows on this page" })).getAllByRole("row").slice(1);
    // the chain's two links, the driven link and the dependency named in dependencyIds (its own critical is false)
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => within(row).getAllByRole("cell")[1].textContent)).toEqual(expect.arrayContaining(["tv-aInvoicesPayments", "dv-oneDeltaPlatform"]));
  });

  test("the chain has no member of its own and the way has: the way's sentence stands alone (no 'none' sentence, no 'more'), and nothing says the table lists only the team's own milestones", () => {
    const way: ChainBlock = { ...WAY, members: [], links: [], drivenChain: { ...WAY.drivenChain!, members: [ONE], links: [], dependencyIds: [42] } };
    renderSection(way, [ownLink(42, false)]);
    expect(screen.getByText("1 dimmed row on the timeline lies on the way from this team's milestones to the end of a project they drive. The table below lists the dependencies of that way.")).toBeInTheDocument();
    expect(screen.queryByText(/No milestone of another team/)).toBeNull();
    expect(screen.queryByText(/own milestones/)).toBeNull();
    expect(screen.queryByText(/more dimmed/)).toBeNull();
  });

  test("a dependency not named in dependencyIds stays out while it is not critical", async () => {
    renderSection({ ...WAY, drivenChain: { ...WAY.drivenChain!, dependencyIds: [] } }, [ownLink(42, false)]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Show the critical arrows" }));
    expect(within(screen.getByRole("table", { name: "Critical arrows on this page" })).getAllByRole("row").slice(1)).toHaveLength(3);
  });

  test("a way with no row of its own adds no sentence; without the key the section is today's", () => {
    renderSection({ ...WAY, drivenChain: { members: [{ ...NEAR, chainOf: [31] }], links: [], dependencyIds: [], truncated: false } });
    expect(screen.queryByText(/more dimmed row/)).toBeNull();
    renderSection(CHAIN);
    expect(screen.queryByText(/on the way from this team's milestones/)).toBeNull();
  });

  test("the cut line only when the server cut the way, in the section and in the note", () => {
    const cut: ChainBlock = { ...WAY, drivenChain: { ...WAY.drivenChain!, truncated: true } };
    const { unmount } = renderSection(cut);
    expect(screen.getByText(/^The way to the end of the projects this team drives is longer than the page shows/)).toBeInTheDocument();
    unmount();
    renderSection(WAY);
    expect(screen.queryByText(/^The way to the end of the projects this team drives/)).toBeNull();
    renderWithProviders(<TeamCriticalNote id="note" chain={cut} />);
    expect(screen.getByText(/^The way to the end of the projects this team drives is longer than the page shows/)).toBeInTheDocument();
  });
});

describe("TeamCriticalNote", () => {
  test("the note carries the id the toggle describes itself by; the cut line follows only for a cut chain", () => {
    const { rerender } = renderWithProviders(<TeamCriticalNote id="note" chain={CHAIN} />);
    expect(document.getElementById("note")).toHaveTextContent(/measured toward the end of the milestone's own project/);
    expect(document.getElementById("note")).toHaveTextContent(/The dimmed rows below the team's own are the milestones of other teams/);
    expect(document.getElementById("note")).toHaveTextContent(/or on the way from this team's work to the end of a project it drives/);
    expect(document.getElementById("note")).toHaveTextContent(/reads 0 toward that project's end; its slack toward its own project may differ/);
    expect(screen.queryByText(/longer than the page shows/)).toBeNull();
    rerender(<TeamCriticalNote id="note" chain={{ ...CHAIN, truncated: true }} />);
    expect(screen.getByText(/longer than the page shows/)).toBeInTheDocument();
    // the second line of the cut projects (2.5.0), and a sentence on why an outlined bar may show slack
    expect(document.getElementById("note")).toHaveTextContent(/An outlined bar may still show slack: the milestone then drives the end of another project/);
    expect(screen.queryByText(/drives the end of more projects/)).toBeNull();
    rerender(<TeamCriticalNote id="note" chain={{ ...CHAIN, drivenProjects: [{ projectId: 31, projectName: "Eta", milestoneIds: [11] }], drivenTruncated: true }} />);
    expect(screen.getByText("This team drives the end of more projects than the page lists: only one project is listed.")).toBeInTheDocument();
    // no block yet: the note alone
    rerender(<TeamCriticalNote id="note" chain={undefined} />);
    expect(screen.queryByText(/longer than the page shows/)).toBeNull();
  });
});
