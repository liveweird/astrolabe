import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { QueryClient } from "@tanstack/react-query";
import { renderWithProviders, screen, waitFor, within } from "../test/render";
import type { CapacityPeriod, TeamView } from "../api/teams";
import { jsonResponse, routeFetch } from "../test/http";
import TeamCapacity from "./TeamCapacity";

const POOL = { description: null, createdAt: 1, updatedAt: 1 };
const TWO = [
  { id: 1, name: "Product", isDefault: true, ...POOL },
  { id: 2, name: "Maintenance", isDefault: false, ...POOL },
];

const period = (id: number, effectiveFrom: string, pools: [number, number][], extra: Partial<CapacityPeriod> = {}): CapacityPeriod => ({
  id,
  teamId: 1,
  effectiveFrom,
  mdPerWeek: 10,
  wipLimit: null,
  createdAt: 1,
  updatedAt: 2,
  source: "MANUAL",
  flowSprintName: null,
  pools: pools.map(([poolId, percent]) => ({ poolId, percent, mdPerWeek: (10 * percent) / 100 })),
  ...extra,
});
const ONE = period(11, "2027-01-04", [[1, 100]]);
const SPLIT = period(12, "2027-03-01", [[1, 75], [2, 25]]);
const LAST = period(13, "2027-05-03", [[1, 50], [2, 50]]);

const view = (periods: CapacityPeriod[], editCapacity = true): TeamView =>
  ({ team: { id: 1, name: "Payments", can: { schedule: true, editCapacity, editOrder: true } }, capacity: { periods } }) as unknown as TeamView;

let puts: { path: string; body: unknown }[];

function install(pools: unknown[] = TWO) {
  puts = [];
  vi.stubGlobal(
    "fetch",
    routeFetch({
      "GET /api/v1/capacity-pools": { items: pools },
      "PUT /api/v1/capacity-periods/:id/pool-split": (call) => {
        puts.push({ path: call.path, body: call.json() });
        return new Response(null, { status: 204 });
      },
    }),
  );
}

async function openSplit(date: string) {
  await userEvent.click(screen.getByRole("button", { name: `Operations for ${date}` }));
  await userEvent.click(await screen.findByRole("menuitem", { name: `Change split… (period from ${date})` }));
  return screen.findByRole("dialog", { name: "Change the split between pools" });
}

describe("TeamCapacity: the split between pools", () => {
  beforeEach(() => {
    localStorage.setItem("astrolabe.auth.token", "fake-token");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("no listed period with two pools: no Split column; with one, the column reads each pool's percent and the server's man-days", async () => {
    install();
    const { rerender } = renderWithProviders(<TeamCapacity view={view([ONE])} />);
    expect(screen.queryByRole("columnheader", { name: "Split" })).toBeNull();
    rerender(<TeamCapacity view={view([ONE, SPLIT])} />);
    expect(screen.getByRole("columnheader", { name: "Split" })).toBeInTheDocument();
    const rows = within(screen.getByRole("table", { name: "Capacity periods of the team" })).getAllByRole("row");
    await waitFor(() => expect(rows[2]).toHaveTextContent("Product 75 % (7.50) · Maintenance 25 % (2.50)"));
    expect(rows[1]).toHaveTextContent("Product 100 % (10.00)");
  });

  test("the row menu offers Change split… only while the registry holds two or more pools, and only to who may edit the capacity", async () => {
    install([TWO[0]]);
    const { unmount } = renderWithProviders(<TeamCapacity view={view([ONE])} />);
    await userEvent.click(screen.getByRole("button", { name: "Operations for 2027-01-04" }));
    await screen.findByRole("menuitem", { name: "Edit the period from 2027-01-04" });
    expect(screen.queryByRole("menuitem", { name: /Change split/ })).toBeNull();
    unmount();
    install();
    const second = renderWithProviders(<TeamCapacity view={view([ONE])} />);
    await userEvent.click(screen.getByRole("button", { name: "Operations for 2027-01-04" }));
    expect(await screen.findByRole("menuitem", { name: "Change split… (period from 2027-01-04)" })).toBeInTheDocument();
    second.unmount();
    renderWithProviders(<TeamCapacity view={view([ONE], false)} />);
    expect(screen.queryByRole("button", { name: "Operations for 2027-01-04" })).toBeNull();
  });

  test("the dialog shows the period's split; a saved change PUTs it to the pool-split path with applyToLater off by default and re-reads the plan views", async () => {
    install();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["roadmap", "view"], { stale: false });
    renderWithProviders(<TeamCapacity view={view([ONE, SPLIT, LAST])} />, { queryClient });
    const dialog = await openSplit("2027-03-01");
    await waitFor(() => expect(within(dialog).getByRole("textbox", { name: "Product" })).toHaveValue("75 %"));
    expect(within(dialog).getByRole("textbox", { name: "Maintenance" })).toHaveValue("25 %");
    const productInput = within(dialog).getByRole("textbox", { name: "Product" });
    await userEvent.clear(productInput);
    await userEvent.type(productInput, "60");
    const maintenanceInput = within(dialog).getByRole("textbox", { name: "Maintenance" });
    await userEvent.clear(maintenanceInput);
    await userEvent.type(maintenanceInput, "40");
    expect(within(dialog).queryByRole("note")).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ path: "/api/v1/capacity-periods/12/pool-split", body: { pools: [{ poolId: 1, percent: 60 }, { poolId: 2, percent: 40 }], applyToLater: false } });
    await waitFor(() => expect(queryClient.getQueryState(["roadmap", "view"])?.isInvalidated).toBe(true));
  });

  test("Also apply to the N later periods counts the page's later periods and sends applyToLater; the last period offers none", async () => {
    install();
    const periods = [ONE, SPLIT, LAST];
    const { unmount } = renderWithProviders(<TeamCapacity view={view(periods)} />);
    let dialog = await openSplit("2027-01-04");
    const box = within(dialog).getByRole("checkbox", { name: "Also apply to the 2 later periods" });
    await userEvent.click(box);
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ path: "/api/v1/capacity-periods/11/pool-split", body: { pools: [{ poolId: 1, percent: 100 }], applyToLater: true } });
    unmount();
    renderWithProviders(<TeamCapacity view={view(periods)} />);
    dialog = await openSplit("2027-03-01");
    expect(within(dialog).getByRole("checkbox", { name: "Also apply to the 1 later period" })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await openSplit("2027-05-03");
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
  });

  test("a split that does not add up to 100 % is refused in the dialog, nothing is sent", async () => {
    install();
    renderWithProviders(<TeamCapacity view={view([SPLIT])} />);
    const dialog = await openSplit("2027-03-01");
    await waitFor(() => expect(within(dialog).getByRole("textbox", { name: "Product" })).toHaveValue("75 %"));
    const productInput = within(dialog).getByRole("textbox", { name: "Product" });
    await userEvent.clear(productInput);
    await userEvent.type(productInput, "70");
    expect(within(dialog).getByText("Total: 95 %")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("The shares must add up to 100 %")).toBeInTheDocument();
    expect(puts).toEqual([]);
  });

  test("on a Flow row the dialog says the period stays Flow's; a hand-entered row says nothing", async () => {
    install();
    const flow = period(14, "2027-06-07", [[1, 100]], { source: "FLOW", flowSprintName: "Sprint 12" });
    renderWithProviders(<TeamCapacity view={view([ONE, flow])} />);
    let dialog = await openSplit("2027-06-07");
    expect(within(dialog).getByRole("note")).toHaveTextContent("This period stays Flow's: changing the split does not make it a hand-entered period");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await openSplit("2027-01-04");
    expect(within(dialog).queryByRole("note")).toBeNull();
  });

  test("a refused split (400) reads in the dialog's words, never the server's", async () => {
    puts = [];
    vi.stubGlobal(
      "fetch",
      routeFetch({
        "GET /api/v1/capacity-pools": { items: TWO },
        "PUT /api/v1/capacity-periods/:id/pool-split": jsonResponse(400, { title: "x", status: 400, detail: "SERVER-DETAIL-MUST-NOT-SHOW" }),
      }),
    );
    renderWithProviders(<TeamCapacity view={view([SPLIT])} />);
    const dialog = await openSplit("2027-03-01");
    await waitFor(() => expect(within(dialog).getByRole("textbox", { name: "Product" })).toHaveValue("75 %"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText(/The split was refused/)).toBeInTheDocument();
    expect(screen.queryByText(/SERVER-DETAIL/)).toBeNull();
  });
});
