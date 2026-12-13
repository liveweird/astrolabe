import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, within } from "../test/render";
import { jsonResponse } from "../test/http";
import { forgetRevalidated } from "../api/revalidate";
import { FOUR_TEAMS, teamLoadView } from "../test/teamLoad";
import { renderTeamsPage } from "../test/teamsPage";

// The Teams page's sorts (2.8.0: every data column): the click order, the remembered choice, the fallback, the filters.

const { BOTH, OVERLOADED, WIP, QUIET } = FOUR_TEAMS;
const ALL = [BOTH, OVERLOADED, WIP, QUIET];

const table = () => screen.findByRole("table", { name: "Teams" });
const teamNames = () =>
  within(screen.getByRole("table", { name: "Teams" }))
    .getAllByRole("link", { name: /^Open team / })
    .map((link) => link.textContent);
const openFilters = async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: /Filters/ }));

describe("Teams page: sorting", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          url === "/api/v1/views/team-load" ? jsonResponse(200, teamLoadView(ALL)) : url.startsWith("/api/v1/teams?") ? jsonResponse(200, { items: [], page: 1, pageSize: 100, total: 0 }) : jsonResponse(404, { title: "x", status: 404 }),
        ),
      ),
    );
    localStorage.setItem("astrolabe.auth.token", "fake-token");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    forgetRevalidated();
  });

  const sortButton = (name: string) => screen.getByRole("button", { name });
  const headerSorts = () => screen.getAllByRole("columnheader").map((header) => header.getAttribute("aria-sort")).filter((sort) => sort !== null && sort !== "none");

  test("a figure's header sorts largest first, then fewest first, ties keeping the document's order, and exactly one header says so", async () => {
    const user = userEvent.setup();
    renderTeamsPage();
    await table();
    expect(headerSorts()).toEqual(["ascending"]);
    await user.click(sortButton("Overloaded"));
    expect(teamNames()).toEqual(["Backend", "Frontend", "Data", "Mobile"]);
    expect(screen.getByRole("columnheader", { name: "Overloaded" })).toHaveAttribute("aria-sort", "descending");
    expect(headerSorts()).toEqual(["descending"]);
    await user.click(sortButton("Overloaded"));
    expect(teamNames()).toEqual(["Data", "Mobile", "Frontend", "Backend"]);
    expect(screen.getByRole("columnheader", { name: "Overloaded" })).toHaveAttribute("aria-sort", "ascending");
    expect(headerSorts()).toEqual(["ascending"]);
    await user.click(sortButton("Capacity"));
    expect(teamNames()).toEqual(["Mobile", "Backend", "Frontend", "Data"]);
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "none");
    expect(headerSorts()).toEqual(["descending"]);
  });

  test("every column has a header button; the manager sorts A to Z with the team without one last, in both directions", async () => {
    const user = userEvent.setup();
    renderTeamsPage();
    await table();
    for (const name of ["Name", "Manager", "Milestones", "Not scheduled", "Overloaded", "WIP", "Capacity"]) expect(sortButton(name)).toBeInTheDocument();
    await user.click(sortButton("Manager"));
    expect(teamNames()).toEqual(["Backend", "Mobile", "Data", "Frontend"]);
    await user.click(sortButton("Manager"));
    expect(teamNames()).toEqual(["Data", "Mobile", "Backend", "Frontend"]);
    await user.click(sortButton("Milestones"));
    expect(teamNames()).toEqual(["Backend", "Frontend", "Data", "Mobile"]);
    await user.click(sortButton("Not scheduled"));
    expect(teamNames()).toEqual(["Backend", "Mobile", "Frontend", "Data"]);
  });

  test("the field and the direction are both remembered per browser, not in the URL, and read back by a new visit", async () => {
    const user = userEvent.setup();
    const { unmount } = renderTeamsPage();
    await table();
    await user.click(sortButton("WIP"));
    expect(JSON.parse(localStorage.getItem("astrolabe.viewSettings.teams.sortField")!)).toBe("wipExceededWeeks");
    expect(JSON.parse(localStorage.getItem("astrolabe.viewSettings.teams.sortDir")!)).toBe("desc");
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/teams$/);
    unmount();
    renderTeamsPage();
    await table();
    expect(teamNames()).toEqual(["Data", "Backend", "Frontend", "Mobile"]);
    expect(screen.getByRole("columnheader", { name: "WIP" })).toHaveAttribute("aria-sort", "descending");
  });

  test("a stored field that is no column falls back to the name", async () => {
    localStorage.setItem("astrolabe.viewSettings.teams.sortField", JSON.stringify("bogus"));
    renderTeamsPage();
    await table();
    expect(teamNames()).toEqual(["Backend", "Frontend", "Data", "Mobile"]);
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
    expect(headerSorts()).toEqual(["ascending"]);
  });

  test("the sort follows the filters: the same order over the rows that are left", async () => {
    const user = userEvent.setup();
    renderTeamsPage();
    await table();
    await user.click(sortButton("Milestones"));
    expect(teamNames()).toEqual(["Backend", "Frontend", "Data", "Mobile"]);
    await openFilters(user);
    await user.click(screen.getByRole("combobox", { name: "Show" }));
    await user.click(await screen.findByRole("option", { name: "Over the WIP limit" }));
    expect(teamNames()).toEqual(["Backend", "Data"]);
    await user.type(screen.getByLabelText("Name"), "a");
    expect(teamNames()).toEqual(["Backend", "Data"]);
    expect(screen.getByRole("columnheader", { name: "Milestones" })).toHaveAttribute("aria-sort", "descending");
    await user.click(sortButton("Milestones"));
    expect(teamNames()).toEqual(["Data", "Backend"]);
    await user.clear(screen.getByLabelText("Name"));
    await user.click(screen.getByRole("combobox", { name: "Show" }));
    await user.click(await screen.findByRole("option", { name: "Every team" }));
    expect(teamNames()).toEqual(["Mobile", "Data", "Frontend", "Backend"]);
  });
});
