import { afterEach, describe, expect, test } from "vitest";
import { screen, within } from "@testing-library/react";
import RoadmapCriticalChain from "./RoadmapCriticalChain";
import type { RoadmapCriticalPath, RoadmapProject, RoadmapView } from "../api/roadmap";
import i18n from "../i18n";
import { renderWithProviders } from "../test/render";
import { allProjects } from "../utils/roadmapRows";

const project = (id: number, name: string, over: Partial<RoadmapProject> = {}): RoadmapProject =>
  ({ id, name, programName: `Prog ${id}`, span: { start: "2027-02-01", end: "2027-02-26" }, ...over }) as unknown as RoadmapProject;

const viewOf = (criticalPath: RoadmapCriticalPath | undefined, targetOver: Partial<RoadmapProject> = {}) =>
  ({
    ranked: [{ position: 1, project: project(1, "Alpha", targetOver) }],
    unranked: [project(2, "Beta"), project(3, "Gamma", { span: { start: "2027-01-04", end: "2027-01-29" } })],
    ...(criticalPath === undefined ? {} : { criticalPath }),
  }) as unknown as RoadmapView;

/** The panel as the roadmap mounts it. */
const panel = (view: RoadmapView, shown: ReadonlySet<number>) => (
  <RoadmapCriticalChain projects={allProjects(view)} criticalPath={view.criticalPath} shown={shown} intro="roadmap.critical.intro" notShown="roadmap.critical.notShown" />
);

const chain = (projects: RoadmapCriticalPath["projects"], projectId = 1): RoadmapCriticalPath => ({ projectId, projects, pairs: [] });
const ALL = new Set([1, 2, 3]);
const cells = (table: HTMLElement) => within(table).getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));

describe("RoadmapCriticalChain", () => {
  afterEach(async () => {
    await i18n.changeLanguage("en");
  });

  test("no block: nothing at all", () => {
    renderWithProviders(panel(viewOf(undefined), ALL));
    expect(screen.queryByRole("heading")).toBeNull();
  });

  test("the target's facts, then the upstream projects in the server's order with hops, program, dates, slack and the chain badge", () => {
    renderWithProviders(
      panel(
        viewOf(
          chain([
            { projectId: 3, slackDays: 0, critical: true, hops: 1 },
            { projectId: 2, slackDays: 6, critical: false, hops: 2 },
          ]),
        ),
        ALL,
      ),
    );
    expect(screen.getByRole("heading", { level: 3, name: "Critical path to Alpha" })).toBeInTheDocument();
    expect(screen.getByText("Target: Alpha, 2027-02-01 to 2027-02-26.")).toBeInTheDocument();
    expect(screen.getByText("Projects upstream: 2, on the chain: 1.")).toBeInTheDocument();
    expect(cells(screen.getByRole("table", { name: "Projects upstream of Alpha" }))).toEqual([
      ["1", "Gamma", "Prog 3", "2027-01-04 – 2027-01-29", "0 working days", "On the chain"],
      ["2", "Beta", "Prog 2", "2027-02-01 – 2027-02-26", "6 working days", ""],
    ]);
    const link = screen.getByRole("link", { name: "Open project Gamma" });
    expect(link).toHaveAttribute("href", "/projects/3");
  });

  test("an upstream project the filters hide is still listed, with a dimmed (not shown) mark", () => {
    renderWithProviders(panel(viewOf(chain([{ projectId: 3, slackDays: 0, critical: true, hops: 1 }])), new Set([1, 2])));
    const row = screen.getByRole("link", { name: "Open project Gamma" }).closest("tr")!;
    expect(row).toHaveTextContent("Gamma (not shown)");
  });

  test("nothing scheduled in the target: that sentence, no table", () => {
    renderWithProviders(panel(viewOf(chain([]), { span: null }), ALL));
    expect(screen.getByText("Nothing is scheduled in Alpha, so no chain drives its end.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/No other project is upstream/)).toBeNull();
  });

  test("a scheduled target with nothing upstream: that sentence, no table", () => {
    renderWithProviders(panel(viewOf(chain([])), ALL));
    expect(screen.getByText("No other project is upstream of Alpha.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  test("a target the view does not hold renders nothing", () => {
    renderWithProviders(panel(viewOf(chain([], 99)), ALL));
    expect(screen.queryByRole("heading")).toBeNull();
  });

  test("the programs page mounts it with its own intro and mark: the same panel, the folded-or-not-picked wording", () => {
    const view = viewOf(chain([{ projectId: 3, slackDays: 0, critical: true, hops: 1 }]));
    renderWithProviders(<RoadmapCriticalChain projects={allProjects(view)} criticalPath={view.criticalPath} shown={new Set([1, 2])} intro="programs.critical.intro" notShown="programs.critical.notShown" />);
    expect(screen.getByText(/Projects in a folded row or outside the program pick are listed too\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open project Gamma" }).closest("tr")).toHaveTextContent("Gamma (folded or not picked)");
  });

  test("drivenProjects: a second block with the sentence and one row per driven project (link, program, count), the not-shown mark and its own order", () => {
    const driving: RoadmapCriticalPath = { ...chain([{ projectId: 3, slackDays: 0, critical: true, hops: 1 }]), drivenProjects: [{ projectId: 2, milestones: 3 }, { projectId: 3, milestones: 1 }] };
    renderWithProviders(panel(viewOf(driving), new Set([1, 2])));
    expect(screen.getByText("Drives other projects")).toBeInTheDocument();
    expect(screen.getByText(/Milestones of Alpha also drive the end of 2 other projects: they have no slack toward those ends\./)).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Projects whose end Alpha drives" });
    expect(cells(table)).toEqual([
      ["Beta", "Prog 2", "3 milestones"],
      ["Gamma (not shown)", "Prog 3", "1 milestone"],
    ]);
    expect(within(table).getByRole("link", { name: "Open project Beta" })).toHaveAttribute("href", "/projects/2");
    expect(within(table).getByRole("link", { name: "Open project Gamma" })).toHaveAttribute("href", "/projects/3");
    // the upstream table is unchanged
    expect(cells(screen.getByRole("table", { name: "Projects upstream of Alpha" }))).toHaveLength(1);
  });

  test("one driven project: the singular sentence; none (or no key): no block", () => {
    renderWithProviders(panel(viewOf({ ...chain([]), drivenProjects: [{ projectId: 2, milestones: 1 }] }), ALL));
    expect(screen.getByText(/Milestones of Alpha also drive the end of 1 other project: they have no slack toward that end\./)).toBeInTheDocument();
    expect(screen.getByText("No other project is upstream of Alpha.")).toBeInTheDocument();
  });

  test("no drivenProjects key: nothing about driving", () => {
    renderWithProviders(panel(viewOf(chain([{ projectId: 3, slackDays: 0, critical: true, hops: 1 }])), ALL));
    expect(screen.queryByText("Drives other projects")).toBeNull();
    expect(screen.queryByRole("table", { name: /whose end/ })).toBeNull();
  });
  test("a start-only list (2.8.0): the start intro, and the count cell says 'the project's start' with no milestone count", () => {
    const starting: RoadmapCriticalPath = { ...chain([]), drivenProjects: [{ projectId: 2, milestones: 0, drivenByStart: true }, { projectId: 3, milestones: 0, drivenByStart: true }] };
    renderWithProviders(panel(viewOf(starting), ALL));
    expect(screen.getByText("The start of Alpha also drives the end of 2 other projects: links from the whole project have no slack toward those ends. The table lists them; a project's page draws its whole chain.")).toBeInTheDocument();
    expect(screen.queryByText(/Milestones of Alpha also drive/)).toBeNull();
    expect(screen.queryByText(/Where the table says/)).toBeNull();
    const table = screen.getByRole("table", { name: "Projects whose end Alpha drives" });
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Project", "Program", "What drives its end"]);
    expect(cells(table)).toEqual([
      ["Beta", "Prog 2", "the project's start"],
      ["Gamma", "Prog 3", "the project's start"],
    ]);
  });

  test("a mixed list: the milestone intro (counting the milestone rows), the note about the start, and 'the project's start, 2 milestones'", () => {
    const mixed: RoadmapCriticalPath = { ...chain([]), drivenProjects: [{ projectId: 2, milestones: 2, drivenByStart: true }, { projectId: 3, milestones: 1 }] };
    renderWithProviders(panel(viewOf(mixed), ALL));
    expect(screen.getByText(/^Milestones of Alpha also drive the end of 2 other projects: they have no slack toward those ends\./)).toBeInTheDocument();
    expect(screen.getByText("Where the table says \"the project's start\", the start of Alpha itself drives that end (a link from the whole project).")).toBeInTheDocument();
    expect(screen.queryByText(/^The start of Alpha also drives/)).toBeNull();
    expect(cells(screen.getByRole("table", { name: "Projects whose end Alpha drives" }))).toEqual([
      ["Beta", "Prog 2", "the project's start, 2 milestones"],
      ["Gamma", "Prog 3", "1 milestone"],
    ]);
  });

  test("a start-only row beside a milestone row: the intro counts only the milestone row, the table lists both", () => {
    const mixed: RoadmapCriticalPath = { ...chain([]), drivenProjects: [{ projectId: 2, milestones: 0, drivenByStart: true }, { projectId: 3, milestones: 1 }] };
    renderWithProviders(panel(viewOf(mixed), ALL));
    expect(screen.getByText(/^Milestones of Alpha also drive the end of 1 other project: they have no slack toward that end\./)).toBeInTheDocument();
    expect(screen.getByText("Where the table says \"the project's start\", the start of Alpha itself drives that end (a link from the whole project).")).toBeInTheDocument();
    expect(cells(screen.getByRole("table", { name: "Projects whose end Alpha drives" }))).toEqual([
      ["Beta", "Prog 2", "the project's start"],
      ["Gamma", "Prog 3", "1 milestone"],
    ]);
  });

  test("a single start-only project: the singular start intro", () => {
    renderWithProviders(panel(viewOf({ ...chain([]), drivenProjects: [{ projectId: 2, milestones: 0, drivenByStart: true }] }), ALL));
    expect(screen.getByText("The start of Alpha also drives the end of 1 other project: a link from the whole project has no slack toward that end. The table lists it; its page draws its whole chain.")).toBeInTheDocument();
  });

  test("speaks Polish", async () => {
    await i18n.changeLanguage("pl");
    const mixed: RoadmapCriticalPath = { ...chain([]), drivenProjects: [{ projectId: 2, milestones: 2, drivenByStart: true }, { projectId: 3, milestones: 1 }] };
    const { unmount } = renderWithProviders(panel(viewOf(mixed), ALL));
    expect(screen.getByText("Tam, gdzie tabela podaje „początek projektu”, koniec wyznacza sam początek projektu Alpha (powiązanie wychodzące z całego projektu).")).toBeInTheDocument();
    expect(cells(screen.getByRole("table", { name: "Projekty, których koniec wyznacza projekt Alpha" }))[0]?.[2]).toBe("początek projektu, 2 kamienie milowe");
    unmount();
    renderWithProviders(panel(viewOf({ ...chain([]), drivenProjects: [{ projectId: 2, milestones: 0, drivenByStart: true }, { projectId: 3, milestones: 0, drivenByStart: true }] }), ALL));
    expect(screen.getByText(/^Początek projektu Alpha wyznacza też koniec 2 innych projektów \(powiązania wychodzące z całego projektu nie mają luzu względem tych końców\)\./)).toBeInTheDocument();
  });
});
