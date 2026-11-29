import { afterEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import OutlineVersion from "./OutlineVersion";
import { headingOutline } from "../test/headings";
import { jsonResponse, routeFetch } from "../test/http";
import { outlineNodeKey } from "../test/outline";
import { changesSince, frozenVersion, versionSummary } from "../test/outlineVersion";
import { renderWithProviders } from "../test/render";

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderVersion(routes: Parameters<typeof routeFetch>[0], path = "/projects/7/outline/versions/31") {
  vi.stubGlobal("fetch", routeFetch(routes));
  return renderWithProviders(
    <Routes>
      <Route path="/projects/:id/outline/versions/:versionId" element={<OutlineVersion />} />
      <Route path="/projects/:id/outline" element={<p>The outline page</p>} />
    </Routes>,
    { route: path },
  );
}

const textOf = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim();
const loaded = { "GET /api/v1/outline-versions/31": frozenVersion(), "GET /api/v1/outline-versions/31/changes": changesSince() };

describe("OutlineVersion", () => {
  test("a frozen version: what the apply did, its tree, and the changes since; the outline is the reader's", async () => {
    renderVersion(loaded);
    expect(await screen.findByRole("heading", { level: 2, name: "Version 1" })).toBeTruthy();
    await screen.findByRole("table", { name: "Milestones of the list, then and now" });
    expect(headingOutline()).toEqual([
      [2, "Version 1"],
      [3, "Milestones"],
      [3, "Breakdown"],
      [3, "Changes since"],
    ]);
    const done = within(screen.getByRole("table", { name: "What the apply did to each milestone" }));
    const design = done.getByText("Design").closest("tr") as HTMLElement;
    expect(textOf(design)).toContain("Updated");
    expect(textOf(design)).toContain("5 → 4.5");
    expect(textOf(design)).toContain("M 3 · S 1.5 · C 0");
    expect(textOf(done.getByText("Build").closest("tr") as HTMLElement)).toContain("Created");
    expect(screen.getByText("Not in the outline (1)")).toBeTruthy();
    expect(textOf(screen.getByRole("list", { name: "Milestones of the project that the list does not name" }))).toBe("Legacy (Delivery, 2 man-days, not scheduled)");
    // The frozen tree is the read-only grid, its leaves named after what the apply left.
    const grid = screen.getByRole("treegrid", { name: "Outline breakdown" });
    expect(grid.getAttribute("aria-readonly")).toBe("true");
    expect(within(grid).getAllByText("Design").length).toBeGreaterThan(0);
    expect(textOf(screen.getByText(/Applied as version 1/))).toContain("Created: 1 · Updated: 1 · Total: 6.75 man-days · Won't do: 4 man-days");
  });

  test("changes since: the differing items by kind, and Changed only hides the milestones that did not move", async () => {
    renderVersion(loaded);
    const items = within(await screen.findByRole("table", { name: "Items that differ from this version" }));
    expect(items.getByText("Renamed: A2 → A2 renamed")).toBeTruthy();
    expect(items.getByText("Estimate: 1.5 → 2")).toBeTruthy();
    const milestones = () => within(screen.getByRole("table", { name: "Milestones of the list, then and now" }));
    expect(milestones().getByText("Design")).toBeTruthy();
    expect(milestones().queryByText("Build")).toBeNull();
    expect(textOf(milestones().getByText("Design").closest("tr") as HTMLElement)).toContain("Figures");
    const toggle = screen.getByRole("switch", { name: "Changed only" });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    await userEvent.click(toggle);
    expect(milestones().getByText("Build")).toBeTruthy();
    expect(milestones().getByText("Unchanged")).toBeTruthy();
  });

  test("nothing changed since: said, with no table of items", async () => {
    renderVersion({ ...loaded, "GET /api/v1/outline-versions/31/changes": changesSince({ unchanged: true, nodes: [], entries: [] }) });
    expect(await screen.findByText("Nothing has changed since this version.")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Items that differ from this version" })).toBeNull();
  });

  test("a version of another project, or one that is gone, is not found and keeps the h2 and the way back", async () => {
    renderVersion({ "GET /api/v1/outline-versions/31": frozenVersion({ version: versionSummary({ projectId: 99 }) }) });
    expect(await screen.findByText("There is no outline version with this id — it may have been deleted.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Outline version" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to the outline" })).toBeTruthy();
  });

  test("a 404 says it is gone; another failure says it could not be loaded", async () => {
    const view = renderVersion({ "GET /api/v1/outline-versions/31": jsonResponse(404, { title: "Not found", status: 404 }) });
    expect(await screen.findByText("There is no outline version with this id — it may have been deleted.")).toBeTruthy();
    view.unmount();
    renderVersion({ "GET /api/v1/outline-versions/31": jsonResponse(500, { title: "Boom", status: 500 }) });
    expect(await screen.findByText(/Could not load the outline version/)).toBeTruthy();
  });

  test.each(["/projects/7/outline/versions/abc", "/projects/7/outline/versions/0", "/projects/0/outline/versions/31", "/projects/7/outline/versions/-3"])(
    "an address that is no positive number (%s) asks nothing and is not found",
    async (path) => {
      renderVersion({}, path);
      expect(await screen.findByText("There is no outline version with this id — it may have been deleted.")).toBeTruthy();
    },
  );

  test("every kind of change is worded, a side an item is not on reads as a dash, and an entry that came or went shows its one side", async () => {
    const k = outlineNodeKey;
    const node = (n: number, kinds: string[], over = {}) => ({
      key: k(n), kinds, nameFrom: `Item ${n}`, nameTo: `Item ${n}`, estimateFrom: null, estimateTo: null, priorityFrom: null, priorityTo: null, assignmentFrom: null, assignmentTo: null, ...over,
    });
    const none = { must: 0, should: 0, could: 0, none: 0 };
    renderVersion({
      ...loaded,
      "GET /api/v1/outline-versions/31/changes": changesSince({
        nodes: [
          node(1, ["ADDED"], { nameFrom: null, estimateTo: 2, assignmentTo: { entryKey: k(901), wontDo: false } }),
          node(2, ["REMOVED"], { nameTo: null, estimateFrom: 1 }),
          node(3, ["PRIORITY", "MOVED", "ASSIGNMENT"], { priorityTo: "MUST", assignmentFrom: { entryKey: null, wontDo: false }, assignmentTo: { entryKey: null, wontDo: true } }),
          node(5, ["ESTIMATE"], { estimateTo: 3, nameFrom: null, nameTo: null }),
          node(6, ["ASSIGNMENT"], { assignmentTo: { entryKey: k(999), wontDo: false } }),
          node(4, ["ASSIGNMENT"], { assignmentFrom: { entryKey: k(901), wontDo: false }, assignmentTo: { entryKey: null, wontDo: false }, priorityFrom: "COULD" }),
        ] as never,
        entries: [
          { key: k(901), kinds: ["ADDED"], nameFrom: null, nameTo: "Design", figuresFrom: null, figuresTo: none, totalFromMd: null, totalToMd: 0 },
          { key: k(902), kinds: ["REMOVED"], nameFrom: "Build", nameTo: null, figuresFrom: none, figuresTo: null, totalFromMd: 0, totalToMd: null },
          { key: k(903), kinds: ["RENAMED"], nameFrom: "Old", nameTo: "New", figuresFrom: none, figuresTo: none, totalFromMd: 0, totalToMd: 0 },
        ],
      }),
    });
    const items = within(await screen.findByRole("table", { name: "Items that differ from this version" }));
    expect(items.getByText("Added since")).toBeTruthy();
    expect(items.getByText("Estimate: — → 3")).toBeTruthy();
    expect(items.getByText("(no name)")).toBeTruthy();
    expect(items.getByText("Assigned: — → —")).toBeTruthy();
    expect(items.getByText("Removed since")).toBeTruthy();
    expect(items.getByText("Moved")).toBeTruthy();
    expect(items.getByText("Priority: No priority → Must")).toBeTruthy();
    expect(items.getByText("Assigned: Not assigned → Won't do")).toBeTruthy();
    expect(items.getByText("Assigned: Design → Not assigned")).toBeTruthy();
    const entries = within(screen.getByRole("table", { name: "Milestones of the list, then and now" }));
    expect(entries.getByText("Old → New")).toBeTruthy();
    expect(entries.getByText("Removed")).toBeTruthy();
    expect(entries.getAllByText("—").length).toBeGreaterThanOrEqual(2);
  });

  test("a login that is gone, a renamed and unchanged milestone, and an unlisted list cut short are all said", async () => {
    const base = frozenVersion();
    renderVersion({
      ...loaded,
      "GET /api/v1/outline-versions/31": frozenVersion({
        version: versionSummary({ createdBy: null }),
        applied: [
          { ...base.applied[0], action: "NOTHING_ASSIGNED", nameFrom: "Old name", estimateFromMd: null },
          { ...base.applied[1], action: "UNCHANGED", estimateFromMd: base.applied[1].estimateMd },
        ],
        unlisted: [{ id: 12, name: "Legacy", teamName: "Delivery", estimateMd: 2, startDate: "2026-12-01", endDate: "2026-12-05" }],
        unlistedCount: 3,
      }),
    });
    const done = within(await screen.findByRole("table", { name: "What the apply did to each milestone" }));
    expect(done.getByText("was Old name")).toBeTruthy();
    expect(done.getByText("Estimate kept")).toBeTruthy();
    expect(done.getByText("Unchanged")).toBeTruthy();
    expect(screen.getByText(/Applied as version 1 on/)).toBeTruthy();
    expect(screen.getByText("Not in the outline (3)")).toBeTruthy();
    expect(textOf(screen.getByRole("list", { name: "Milestones of the project that the list does not name" }))).toMatch(/^Legacy \(Delivery, 2 man-days, starts /);
    expect(screen.getByText("Only the first 1 are shown.")).toBeTruthy();
  });

  test("the milestones are links by id; the teams stay text, because the version froze names, not ids", async () => {
    renderVersion(loaded);
    const done = within(await screen.findByRole("table", { name: "What the apply did to each milestone" }));
    expect(done.getByRole("link", { name: "Open milestone Design" })).toHaveAttribute("href", "/projects/7?milestone=11");
    expect(done.getByRole("link", { name: "Open milestone Build" })).toHaveAttribute("href", "/projects/7?milestone=21");
    // "Delivery" is a live team's name too, and still no link: a name looked up now could be another team after a rename.
    expect(done.getAllByText("Delivery")[0].closest("a")).toBeNull();
    const unlisted = within(screen.getByRole("list", { name: "Milestones of the project that the list does not name" }));
    expect(unlisted.getByRole("link", { name: "Open milestone Legacy" })).toHaveAttribute("href", "/projects/7?milestone=12");
    expect(screen.queryByRole("link", { name: /^Open team/ })).toBeNull();
  });

  test("a version with no milestones in its list says the list was empty", async () => {
    renderVersion({ ...loaded, "GET /api/v1/outline-versions/31": frozenVersion({ applied: [], entries: [], nodes: [], unlisted: [], unlistedCount: 0 }) });
    expect(await screen.findByText("The list has no milestones yet")).toBeTruthy();
  });

  test("changes that cannot be read say so and leave the rest of the version", async () => {
    renderVersion({ ...loaded, "GET /api/v1/outline-versions/31/changes": jsonResponse(500, { title: "Boom", status: 500 }) });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Changes since" })).toBeTruthy();
    expect(screen.getByRole("table", { name: "What the apply did to each milestone" })).toBeTruthy();
  });
});
