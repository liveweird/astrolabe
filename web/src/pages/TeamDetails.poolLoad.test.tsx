import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import TeamDetails from "./TeamDetails";
import type { TeamMilestone, TeamView, WeekLoad } from "../api/teams";
import { READ_ONLY_PANEL } from "../test/flow";
import { jsonResponse } from "../test/http";
import { renderWithProviders } from "../test/render";
import { ONE_POOL, TWO_POOLS } from "../test/capacityPools";

// Per-pool load on the team page (2.0, capacity-pools.md "Web"): the strip's Load picker (two or more pools in play, one remembered choice), the Total series' pool-over mark,
// a pool's own series, and the weekly table's Pools column. With one pool in play none of it is there.

const KEY = "astrolabe.viewSettings.team.loadSeries";
const MS: TeamMilestone = {
  poolId: null,
  effectivePoolId: 1,
  jira: null,
  flags: [],
  slackDays: 0,
  critical: false,
  pinned: false,
  id: 1,
  projectId: 7,
  name: "tv-a",
  description: null,
  teamId: 1,
  teamName: "Payments",
  estimateMd: 4,
  startDate: "2027-02-01",
  endDate: "2027-02-12",
  createdAt: 1,
  updatedAt: 2,
  projectName: "Invoices",
  programId: 4,
  programName: "Billing",
  workStreamId: 1,
  workStreamName: "Platform",
  rankPosition: 1,
};
const base = { maxWip: 1, wipExceeded: false };
/** Two pools in play, the total within its capacity, Maintenance over its share. */
const MIXED: WeekLoad = {
  weekStart: "2027-02-01",
  load: 14,
  capacity: 14,
  overloaded: false,
  overloadMd: null,
  poolOverloaded: true,
  pools: [
    { poolId: 1, load: 6, capacity: 7, overloaded: false },
    { poolId: 2, load: 8, capacity: 7, overloaded: true, overloadMd: 1 },
  ],
  ...base,
};
/** One pool in play: the week's own figures are Product's. */
const SOLO: WeekLoad = { weekStart: "2027-02-08", load: 5, capacity: 14, overloaded: false, overloadMd: null, poolId: 1, ...base };
const PLAIN: WeekLoad = { weekStart: "2027-02-08", load: 5, capacity: 14, overloaded: false, overloadMd: null, ...base };
const viewOf = (weeks: WeekLoad[]): TeamView => ({
  jiraSites: [],
  revision: 10,
  team: { id: 1, name: "Payments", description: null, managerPersonId: 12, managerName: "Cara New", colour: "INDIGO", createdAt: 1, updatedAt: 2, can: { schedule: false, editCapacity: false, editOrder: false }, flags: [] },
  order: { custom: false, revision: 4, milestoneIds: [] },
  capacity: { periods: [] },
  weeks,
  weeksTruncated: false,
  scheduled: [MS],
  unscheduled: [],
  dependencies: [],
  idleGaps: [],
});

let server: TeamView;
let pools: { items: unknown[] };

beforeEach(() => {
  server = viewOf([MIXED, SOLO]);
  pools = TWO_POOLS;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (url.startsWith("/api/v1/views/team/1")) return Promise.resolve(jsonResponse(200, server));
      if (url === "/api/v1/teams/1/flow") return Promise.resolve(jsonResponse(200, READ_ONLY_PANEL));
      if (url === "/api/v1/capacity-pools") return Promise.resolve(jsonResponse(200, pools));
      if (url === "/api/v1/public-holidays") return Promise.resolve(jsonResponse(200, { items: [] }));
      return Promise.resolve(jsonResponse(404, { title: "Not Found", status: 404 }));
    }),
  );
  localStorage.setItem("astrolabe.auth.token", "fake-token");
  localStorage.setItem("astrolabe.auth.roles", JSON.stringify(["USER"]));
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const renderPage = () => renderWithProviders(<Routes><Route path="/teams/:id" element={<TeamDetails />} /></Routes>, { route: "/teams/1" });
const cell = (week: string) => document.querySelector(`[data-week="${week}"]`)!;
const picker = () => screen.findByRole("combobox", { name: "Load" });

describe("the team page's load picker", () => {
  test("two pools in play: a labelled Load picker (Total, then the pools by name), a first visit writes nothing, the strip's caption names the series", async () => {
    renderPage();
    const select = await picker();
    expect(select).toHaveValue("Total");
    expect(localStorage.getItem(KEY)).toBeNull();
    await userEvent.setup().click(select);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Total", "Maintenance", "Product"]);
    expect(screen.getByText("Weekly load · Total")).toBeInTheDocument();
  });

  test("the Total series keeps the week's own figures and marks a week where a pool is over its share, in words (the title) and by shape (not colour alone)", async () => {
    renderPage();
    await picker();
    await waitFor(() => expect(cell("2027-02-01")).not.toBeNull());
    expect(cell("2027-02-01").getAttribute("data-overloaded")).toBe("false");
    expect(cell("2027-02-01").getAttribute("data-pool-overloaded")).toBe("true");
    expect(cell("2027-02-01").querySelector('[data-part="pool-over"]')).not.toBeNull();
    expect(cell("2027-02-01").getAttribute("title")).toContain("over its share: Maintenance");
    expect(cell("2027-02-01").querySelector('[data-part="figure"]')?.textContent).toBe("14 / 14");
    expect(cell("2027-02-08").getAttribute("data-pool-overloaded")).toBeNull();
  });

  test("picking a pool draws ITS load against ITS share, remembers the pick, and the pick survives a reload; the mark goes with the Total", async () => {
    const user = userEvent.setup();
    const first = renderPage();
    await user.click(await picker());
    await user.click(await screen.findByRole("option", { name: "Maintenance" }));
    await waitFor(() => expect(screen.getByText("Weekly load · Maintenance")).toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem(KEY)!)).toBe(2);
    expect(cell("2027-02-01").getAttribute("data-overloaded")).toBe("true");
    expect(cell("2027-02-01").getAttribute("data-pool-overloaded")).toBeNull();
    expect(cell("2027-02-01").querySelector('[data-part="figure"]')?.textContent).toBe("8 / 7");
    expect(cell("2027-02-01").getAttribute("title")).toContain("the Maintenance pool's share");
    // a week the pool is not in play in: no load against a zero share
    expect(cell("2027-02-08").querySelector('[data-part="figure"]')?.textContent).toBe("0 / 0");
    first.unmount();
    renderPage();
    await waitFor(async () => expect(await picker()).toHaveValue("Maintenance"));
  });

  test("a stored pool this view does not have in play reads the Total and writes nothing", async () => {
    localStorage.setItem(KEY, "9");
    renderPage();
    expect(await picker()).toHaveValue("Total");
    expect(localStorage.getItem(KEY)).toBe("9");
  });

  test("until the registry has answered nothing pool-specific is drawn: no picker, no diamond, no caption suffix", async () => {
    let answer: (response: Response) => void = () => {};
    const held = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const fetchMock = vi.mocked(fetch);
    const routed = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(((url: string, init?: RequestInit) => (url === "/api/v1/capacity-pools" ? held : routed(url, init))) as typeof fetch);
    renderPage();
    await screen.findByRole("grid", { name: "Team milestone timeline" });
    expect(screen.queryByRole("combobox", { name: "Load" })).toBeNull();
    expect(document.querySelector("[data-pool-overloaded]")).toBeNull();
    answer(jsonResponse(200, TWO_POOLS));
    expect(await picker()).toHaveValue("Total");
    await waitFor(() => expect(cell("2027-02-01").getAttribute("data-pool-overloaded")).toBe("true"));
  });

  test("one pool in play (the week's own poolId) or none: no picker, no caption suffix, no mark", async () => {
    server = viewOf([{ ...SOLO, weekStart: "2027-02-01" }, PLAIN]);
    renderPage();
    await screen.findByRole("grid", { name: "Team milestone timeline" });
    expect(screen.queryByRole("combobox", { name: "Load" })).toBeNull();
    expect(screen.queryByText(/Weekly load ·/)).toBeNull();
    expect(document.querySelector("[data-pool-overloaded]")).toBeNull();
  });
});

describe("the weekly load table's Pools column", () => {
  test("two pools in play: one line per pool in play and the verdicts in words; the badge counts the pool-over week", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Show the weekly figures" }));
    const table = await screen.findByRole("table", { name: "Weekly load of the team" });
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Week", "Load (man-days)", "Capacity (man-days)", "Pools", "In progress (peak)", "Status"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("Product 6.00 / 7.00");
    expect(rows[0].textContent).toContain("Maintenance 8.00 / 7.00, over its share by 1.00");
    expect(within(rows[0]).getByText("Pool over its share")).toBeInTheDocument();
    expect(rows[1].textContent).toContain("Product 5.00 / 14.00");
    expect(screen.getByText("1 week overloaded")).toBeInTheDocument();
  });

  test("with one pool in play the table has no Pools column", async () => {
    const user = userEvent.setup();
    pools = ONE_POOL;
    server = viewOf([{ ...SOLO, weekStart: "2027-02-01" }]);
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Show the weekly figures" }));
    const table = await screen.findByRole("table", { name: "Weekly load of the team" });
    expect(within(table).queryByRole("columnheader", { name: "Pools" })).toBeNull();
  });
});
