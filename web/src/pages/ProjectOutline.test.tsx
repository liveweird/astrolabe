import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import ProjectOutline from "./ProjectOutline";
import type { ProjectOutline as ProjectOutlineDocument } from "../api/outline";
import { headingOutline } from "../test/headings";
import { jsonResponse, routeFetch } from "../test/http";
import { emptyOutlinePreview, outlineDocument, outlineEntry, outlineNode, outlineNodeKey } from "../test/outline";
import { renderWithProviders } from "../test/render";

const E1 = outlineNodeKey(901);
const E2 = outlineNodeKey(902);
const E3 = outlineNodeKey(903);

const milestone = (id: number, name: string, estimateMd: number) => ({ id, name, teamId: 4, teamName: "Delivery", estimateMd, startDate: null, endDate: null });

/** The plan's first vector in a document: A > A1 3.00 Must, A2 1.50 Should -> e1 "Design" (linked, 5 in the plan); B 2.25 Could -> e2 "Build" (new); C > C1 4.00 won't do, C2 unassigned. */
function vectorOne(over: Partial<ProjectOutlineDocument> = {}): ProjectOutlineDocument {
  return outlineDocument({
    nodes: [
      outlineNode(1, 1, "A"),
      outlineNode(2, 2, "A1", { estimateMd: 3, priority: "MUST", entryKey: E1 }),
      outlineNode(3, 2, "A2", { estimateMd: 1.5, priority: "SHOULD", entryKey: E1 }),
      outlineNode(4, 1, "B", { estimateMd: 2.25, priority: "COULD", entryKey: E2 }),
      outlineNode(5, 1, "C"),
      outlineNode(6, 2, "C1", { estimateMd: 4, wontDo: true }),
      outlineNode(7, 2, "C2"),
    ],
    entries: [
      outlineEntry(901, { milestoneId: 11, milestone: milestone(11, "Design", 5), byPriority: { must: 3, should: 1.5, could: 0, none: 0 } }),
      outlineEntry(902, { name: "Build", teamId: 4, byPriority: { must: 0, should: 0, could: 2.25, none: 0 } }),
    ],
    unlisted: [milestone(12, "Legacy", 2)],
    preview: {
      ...emptyOutlinePreview,
      ready: false,
      blockers: [{ kind: "LEAF_UNASSIGNED", nodeKey: outlineNodeKey(7) }],
      blockerCounts: [{ kind: "LEAF_UNASSIGNED", count: 1 }],
      creates: [{ entryKey: E2, name: "Build", teamId: 4, teamName: "Delivery", estimateMd: 2.25 }],
      updates: [{ entryKey: E1, milestoneId: 11, nameFrom: "Design", nameTo: null, estimateFrom: 5, estimateTo: 4.5 }],
      totals: { leafCount: 4, assignedMd: 6.75, wontDoMd: 4, unassignedMd: 0, unassignedCount: 1, byPriority: { must: 3, should: 1.5, could: 2.25, none: 0 } },
    },
    ...over,
  });
}

function renderPage(body: unknown, id = 7) {
  const fetchMock = routeFetch({ [`GET /api/v1/projects/${id}/outline`]: body as never });
  vi.stubGlobal("fetch", fetchMock);
  return renderWithProviders(
    <Routes>
      <Route path="/projects/:id/outline" element={<ProjectOutline />} />
      <Route path="/projects/:id" element={<p>The project page</p>} />
    </Routes>,
    { route: `/projects/${id}/outline` },
  );
}

/** An element's text as a reader gets it: whitespace collapsed. */
const textContent = (element: Element): string => (element.textContent ?? "").replace(/\s+/g, " ").trim();

const treegrid = () => screen.findByRole("treegrid", { name: "Outline breakdown" });
const rowOf = (grid: HTMLElement, name: string) => within(grid).getByText(name).closest<HTMLElement>("[role=row]") as HTMLElement;

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ProjectOutline", () => {
  test("a first use: the project's milestones as the list, no tree, nothing yet saved", async () => {
    const outline = outlineDocument({
      exists: false,
      revision: 0,
      entries: [outlineEntry(901, { milestoneId: 11, milestone: milestone(11, "Design", 5) })],
      preview: { ...emptyOutlinePreview, ready: false, blockers: [{ kind: "OUTLINE_EMPTY" }], blockerCounts: [{ kind: "OUTLINE_EMPTY", count: 1 }] },
    });
    renderPage(outline);
    expect(await screen.findByText(/Nothing is saved yet/)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Outline" })).toBeTruthy();
    expect(screen.queryByRole("treegrid")).toBeNull();
    expect(screen.getByText("No items yet")).toBeTruthy();
    expect(screen.getByText("The outline has no items yet")).toBeTruthy();
    const list = screen.getByRole("table", { name: "Milestones of the list" });
    expect(within(list).getByText("Design")).toBeTruthy();
    expect(screen.getByText("Not applied yet")).toBeTruthy();
    expect(headingOutline()).toEqual([
      [2, "Outline"],
      [3, "Breakdown"],
      [3, "Milestones"],
      [3, "What's missing"],
    ]);
  });

  test("the tree: levels, sums of the leaves, priorities and where each leaf goes", async () => {
    renderPage(vectorOne());
    const grid = await treegrid();
    expect(grid.getAttribute("aria-readonly")).toBe("true");
    const a = rowOf(grid, "A");
    expect(a.getAttribute("aria-level")).toBe("1");
    expect(a.getAttribute("aria-posinset")).toBe("1");
    expect(a.getAttribute("aria-setsize")).toBe("3");
    expect(a.getAttribute("aria-expanded")).toBe("true");
    expect(textContent(within(a).getAllByRole("gridcell")[1])).toBe("4.5");
    const a1 = rowOf(grid, "A1");
    expect(a1.getAttribute("aria-level")).toBe("2");
    expect(a1.hasAttribute("aria-expanded")).toBe(false);
    expect(within(a1).getAllByRole("gridcell").map(textContent)).toEqual(["A1", "3", "Must", "Design"]);
    expect(within(rowOf(grid, "B")).getAllByRole("gridcell").map(textContent)).toEqual(["B", "2.25", "Could", "Build"]);
    expect(textContent(within(rowOf(grid, "C")).getAllByRole("gridcell")[1])).toBe("0");
    expect(within(rowOf(grid, "C1")).getAllByRole("gridcell").map(textContent)).toEqual(["C1", "4", "—", "Won't do"]);
    expect(within(rowOf(grid, "C2")).getAllByRole("gridcell").map(textContent)).toEqual(["C2", "—", "—", "Not assigned"]);
  });

  test("the milestones: figures by priority, the plan's figure where it differs, won't do and the unlisted ones", async () => {
    renderPage(vectorOne());
    const list = await screen.findByRole("table", { name: "Milestones of the list" });
    const design = within(list).getByText("Design").closest("tr") as HTMLElement;
    expect(textContent(design)).toContain("M 3 · S 1.5 · C 0");
    expect(textContent(design)).toContain("4.5");
    expect(textContent(design)).toContain("In the plan: 5 man-days");
    const build = within(list).getByText("Build").closest("tr") as HTMLElement;
    expect(within(build).getByText("New")).toBeTruthy();
    expect(textContent(build)).toContain("M 0 · S 0 · C 2.25");
    expect(within(build).getByRole("link", { name: "Open team Delivery" })).toBeTruthy();
    const wontDo = within(list).getByText("Won't do").closest("tr") as HTMLElement;
    expect(textContent(wontDo)).toContain("4");
    expect(screen.getByText("Not assigned: 1 leaf, 0 man-days", { exact: false })).toBeTruthy();
    const unlisted = screen.getByRole("table", { name: "Milestones of the project that are not in the list" });
    expect(within(unlisted).getByRole("link", { name: "Open milestone Legacy" })).toBeTruthy();
    expect(screen.getByText("An apply leaves these as they are.")).toBeTruthy();
  });

  test("a linked entry with no leaf says its estimate stays, and a deleted one is marked", async () => {
    const outline = vectorOne({
      entries: [
        outlineEntry(901, { milestoneId: 11, milestone: milestone(11, "Design", 5) }),
        outlineEntry(903, { milestoneId: 13, milestone: null, gone: true }),
      ],
    });
    outline.preview.kept = [{ entryKey: E1, milestoneId: 11, name: "Design", estimateMd: 5, reason: "NOTHING_ASSIGNED" }];
    renderPage(outline);
    const list = await screen.findByRole("table", { name: "Milestones of the list" });
    expect(within(list).getByText("Nothing is assigned: the estimate stays")).toBeTruthy();
    const gone = within(list).getAllByText("Deleted in the plan")[0].closest("tr") as HTMLElement;
    expect(gone.getAttribute("data-entry-key")).toBe(E3);
  });

  test("what's missing names each blocker, and its Show button moves the focus to the leaf, opening a fold over it", async () => {
    const user = userEvent.setup();
    renderPage(vectorOne());
    const grid = await treegrid();
    await user.click(within(grid).getByRole("button", { name: "Collapse C" }));
    expect(within(grid).queryByText("C2")).toBeNull();
    expect(rowOf(grid, "C").getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("“C2” is not assigned to a milestone or to Won't do")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Show: “C2”/ }));
    expect(within(grid).getByText("C2")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(rowOf(grid, "C2")).getAllByRole("gridcell")[0]));
  });

  test("an entry blocker's Show button focuses the entry's row in the list", async () => {
    const user = userEvent.setup();
    const outline = vectorOne();
    outline.preview.blockers = [{ kind: "ENTRY_WITHOUT_TEAM", entryKey: E2 }];
    outline.preview.blockerCounts = [{ kind: "ENTRY_WITHOUT_TEAM", count: 1 }];
    renderPage(outline);
    expect(await screen.findByText("The new milestone “Build” has no team")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Show: The new milestone/ }));
    await waitFor(() => expect(document.activeElement?.getAttribute("data-entry-key")).toBe(E2));
  });

  test("a ready outline says nothing is missing; a cut list says how many are shown", async () => {
    renderPage(vectorOne({ preview: { ...vectorOne().preview, ready: true, blockers: [], blockerCounts: [] } }));
    expect(await screen.findByText("Nothing is missing: the outline is ready to apply.")).toBeTruthy();
  });

  test("a cut blocker list says how many of how many", async () => {
    const outline = vectorOne();
    outline.preview.blockersTruncated = true;
    outline.preview.blockerCounts = [{ kind: "LEAF_UNASSIGNED", count: 250 }];
    renderPage(outline);
    expect(await screen.findByText("Showing the first 1 of 250.")).toBeTruthy();
  });

  test("the arrows move between cells and Left/Right fold on the name cell; one Tab stop for the grid", async () => {
    const user = userEvent.setup();
    renderPage(vectorOne());
    const grid = await treegrid();
    const stops = () => grid.querySelectorAll('[data-grid-pos][tabindex="0"]');
    expect(stops()).toHaveLength(1);
    const aName = within(rowOf(grid, "A")).getAllByRole("gridcell")[0];
    aName.focus();
    await user.keyboard("{ArrowRight}");
    expect(rowOf(grid, "A").getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(within(rowOf(grid, "A")).getAllByRole("gridcell")[1]);
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(rowOf(grid, "A").getAttribute("aria-expanded")).toBe("false");
    expect(within(grid).queryByText("A1")).toBeNull();
    await user.keyboard("{ArrowRight}");
    expect(rowOf(grid, "A").getAttribute("aria-expanded")).toBe("true");
    await user.keyboard("{ArrowDown}{ArrowLeft}");
    expect(document.activeElement).toBe(aName);
    expect(stops()).toHaveLength(1);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(document.activeElement).toBe(within(rowOf(grid, "A2")).getAllByRole("gridcell")[0]);
  });

  test("Collapse all and Expand all fold every parent", async () => {
    const user = userEvent.setup();
    renderPage(vectorOne());
    const grid = await treegrid();
    await user.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(within(grid).queryByText("A1")).toBeNull();
    expect(within(grid).getByText("B")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Expand all" }));
    expect(within(grid).getByText("A1")).toBeTruthy();
  });

  test("a reader: the same page with a note that it is read-only", async () => {
    renderPage(vectorOne({ can: { edit: false, apply: false } }));
    expect(await screen.findByText(/You can read this outline/)).toBeTruthy();
    expect(screen.getByRole("treegrid")).toBeTruthy();
  });

  test("the facts line names the newest apply and whether the draft moved since", async () => {
    renderPage(
      vectorOne({
        revision: 5,
        appliedRevision: 4,
        lastApplied: { versionId: 2, number: 2, at: Date.UTC(2026, 10, 28, 9, 30), by: { userId: 1, name: "Ada Admin", personId: 3 } },
      }),
    );
    await treegrid();
    const facts = screen.getByText(/Applied as version 2/);
    expect(textContent(facts)).toContain("2026-11-28 09:30");
    expect(within(facts).getByRole("link", { name: "Open person Ada Admin" })).toBeTruthy();
    expect(textContent(facts)).toContain("Edited since the last apply");
  });

  test("a failed load keeps the h2 and offers the way back; a missing project says so", async () => {
    renderPage(jsonResponse(500, { title: "boom" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Outline" })).toBeTruthy();
    expect(await screen.findByText(/Could not load the outline/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to the project" })).toBeTruthy();
  });

  test("a milestone whose figures add up in floats (0.1 + 0.2) equals the plan's 0.3: no \"In the plan\" line", async () => {
    const outline = vectorOne({
      entries: [outlineEntry(901, { milestoneId: 11, milestone: milestone(11, "Design", 0.3), byPriority: { must: 0.1, should: 0.2, could: 0, none: 0 } })],
    });
    renderPage(outline);
    const list = await screen.findByRole("table", { name: "Milestones of the list" });
    const design = within(list).getByText("Design").closest("tr") as HTMLElement;
    expect(textContent(design)).toContain("0.3");
    expect(textContent(design)).not.toContain("In the plan");
  });

  test("a non-numeric address is a project that does not exist, and asks nothing", async () => {
    vi.stubGlobal("fetch", routeFetch({}));
    renderWithProviders(
      <Routes>
        <Route path="/projects/:id/outline" element={<ProjectOutline />} />
      </Routes>,
      { route: "/projects/abc/outline" },
    );
    expect(await screen.findByText("This project no longer exists.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Outline" })).toBeTruthy();
  });

  test("a project that is gone answers 404 in words", async () => {
    renderPage(jsonResponse(404, { title: "gone" }));
    expect(await screen.findByText("This project no longer exists.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Outline" })).toBeTruthy();
  });
});
