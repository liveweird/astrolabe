import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import CapacityPeriodModal from "./CapacityPeriodModal";
import type { CapacityPeriod } from "../api/teams";
import { routeFetch } from "../test/http";
import { renderWithProviders } from "../test/render";

const POOL = { description: null, createdAt: 1, updatedAt: 1 };
const TWO = [
  { id: 1, name: "Product", isDefault: true, ...POOL },
  { id: 2, name: "Maintenance", isDefault: false, ...POOL },
];

const period = (id: number, effectiveFrom: string, pools: [number, number][], md = 10): CapacityPeriod => ({
  id,
  teamId: 1,
  effectiveFrom,
  mdPerWeek: md,
  wipLimit: null,
  createdAt: 1,
  updatedAt: 2,
  source: "MANUAL",
  flowSprintName: null,
  pools: pools.map(([poolId, percent]) => ({ poolId, percent, mdPerWeek: (md * percent) / 100 })),
});
const FIRST = period(11, "2027-01-04", [[1, 100]]);
const SECOND = period(12, "2027-03-01", [[1, 75], [2, 25]]);

const onClose = vi.fn<() => void>();
const onSaved = vi.fn<() => Promise<void>>(() => Promise.resolve());
let saved: unknown[];
let splitWrites: { path: string; body: unknown }[];

function install(pools: unknown[] = TWO) {
  saved = [];
  splitWrites = [];
  vi.stubGlobal(
    "fetch",
    routeFetch({
      "GET /api/v1/capacity-pools": { items: pools },
      "POST /api/v1/teams/1/capacity": (call) => {
        saved.push(call.json());
        return new Response(JSON.stringify({ ...FIRST, id: 13 }), { status: 201, headers: { "Content-Type": "application/json" } });
      },
      "PUT /api/v1/capacity-periods/:id": (call) => {
        saved.push(call.json());
        return new Response(null, { status: 204 });
      },
      "PUT /api/v1/capacity-periods/:id/pool-split": (call) => {
        splitWrites.push({ path: call.path, body: call.json() });
        return new Response(null, { status: 204 });
      },
    }),
  );
}

function open(target: CapacityPeriod | null) {
  return renderWithProviders(<CapacityPeriodModal teamId={1} target={target} periods={[FIRST, SECOND]} onClose={onClose} onSaved={onSaved} />);
}

const field = (name: string) => screen.findByRole("textbox", { name });

async function typeDate(date: string) {
  await userEvent.type(await field("Effective from"), date);
}

describe("CapacityPeriodModal: the split between pools", () => {
  beforeEach(() => {
    localStorage.setItem("astrolabe.auth.token", "fake-token");
    onSaved.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("with one pool in the registry there is no split block and nothing about pools is sent", async () => {
    install([TWO[0]]);
    open(null);
    await typeDate("2027-04-05");
    await userEvent.type(await field("Man-days per week"), "10");
    expect(screen.queryByRole("group", { name: "Split between pools" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saved).toEqual([{ effectiveFrom: "2027-04-05", mdPerWeek: 10, wipLimit: null }]);
  });

  test("a new period starts from the split of the period before its date and follows the date; saved untouched it sends no pools (the server inherits)", async () => {
    install();
    open(null);
    const group = await screen.findByRole("group", { name: "Split between pools" });
    // no date yet: the team's latest period
    await waitFor(() => expect(within(group).getByRole("textbox", { name: "Product" })).toHaveValue("75 %"));
    expect(within(group).getByRole("textbox", { name: "Maintenance" })).toHaveValue("25 %");
    expect(within(group).getByText("Total: 100 %")).toBeInTheDocument();
    await typeDate("2027-02-01");
    await waitFor(() => expect(within(group).getByRole("textbox", { name: "Product" })).toHaveValue("100 %"));
    expect(within(group).getByRole("textbox", { name: "Maintenance" })).toHaveValue("0 %");
    await userEvent.type(await field("Man-days per week"), "10");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saved).toEqual([{ effectiveFrom: "2027-02-01", mdPerWeek: 10, wipLimit: null }]);
  });

  test("a changed split is sent as the pools with a share; the total is live", async () => {
    install();
    open(null);
    const group = await screen.findByRole("group", { name: "Split between pools" });
    await typeDate("2027-04-05");
    await userEvent.type(await field("Man-days per week"), "10");
    const productInput = within(group).getByRole("textbox", { name: "Product" });
    await userEvent.clear(productInput);
    await userEvent.type(productInput, "60");
    expect(within(group).getByText("Total: 85 %")).toBeInTheDocument();
    const maintenanceInput = within(group).getByRole("textbox", { name: "Maintenance" });
    await userEvent.clear(maintenanceInput);
    await userEvent.type(maintenanceInput, "40");
    expect(within(group).getByText("Total: 100 %")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saved).toEqual([{ effectiveFrom: "2027-04-05", mdPerWeek: 10, wipLimit: null, pools: [{ poolId: 1, percent: 60 }, { poolId: 2, percent: 40 }] }]);
  });

  test("a split that does not add up to 100 % is refused in the dialog, nothing is sent", async () => {
    install();
    open(null);
    const group = await screen.findByRole("group", { name: "Split between pools" });
    await typeDate("2027-04-05");
    await userEvent.type(await field("Man-days per week"), "10");
    const productInput = within(group).getByRole("textbox", { name: "Product" });
    await userEvent.clear(productInput);
    await userEvent.type(productInput, "60");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await within(group).findByText("The shares must add up to 100 %")).toBeInTheDocument();
    expect(saved).toEqual([]);
    expect(onSaved).not.toHaveBeenCalled();
  });

  test("an edit shows the period's own split and, untouched, sends no pools (the server keeps it)", async () => {
    install();
    open(SECOND);
    const group = await screen.findByRole("group", { name: "Split between pools" });
    await waitFor(() => expect(within(group).getByRole("textbox", { name: "Product" })).toHaveValue("75 %"));
    expect(within(group).getByRole("textbox", { name: "Maintenance" })).toHaveValue("25 %");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(saved).toEqual([{ effectiveFrom: "2027-03-01", mdPerWeek: 10, wipLimit: null }]);
  });

  test("an edit that changes the split sends the new pools", async () => {
    install();
    open(SECOND);
    const group = await screen.findByRole("group", { name: "Split between pools" });
    await waitFor(() => expect(within(group).getByRole("textbox", { name: "Product" })).toHaveValue("75 %"));
    const productInput = within(group).getByRole("textbox", { name: "Product" });
    await userEvent.clear(productInput);
    await userEvent.type(productInput, "50");
    const maintenanceInput = within(group).getByRole("textbox", { name: "Maintenance" });
    await userEvent.clear(maintenanceInput);
    await userEvent.type(maintenanceInput, "50");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(saved).toEqual([{ effectiveFrom: "2027-03-01", mdPerWeek: 10, wipLimit: null, pools: [{ poolId: 1, percent: 50 }, { poolId: 2, percent: 50 }] }]);
  });

  test("a share on a pool that is no longer active is shown read-only and flagged, outside the inputs", async () => {
    install();
    open(period(14, "2027-05-03", [[1, 50], [9, 50]]));
    const group = await screen.findByRole("group", { name: "Split between pools" });
    expect(within(group).getAllByRole("textbox")).toHaveLength(2);
    expect(within(group).getByText("no longer active")).toBeInTheDocument();
    expect(await within(group).findByText(/Deleted pool 50 %|Pool 9 50 %/)).toBeInTheDocument();
  });

  test("a Flow period whose split alone changed is saved through the split write, so it stays Flow's; no full PUT", async () => {
    install();
    open({ ...SECOND, source: "FLOW", flowSprintName: "Sprint 12" });
    const group = await screen.findByRole("group", { name: "Split between pools" });
    await waitFor(() => expect(within(group).getByRole("textbox", { name: "Product" })).toHaveValue("75 %"));
    const productInput = within(group).getByRole("textbox", { name: "Product" });
    await userEvent.clear(productInput);
    await userEvent.type(productInput, "50");
    const maintenanceInput = within(group).getByRole("textbox", { name: "Maintenance" });
    await userEvent.clear(maintenanceInput);
    await userEvent.type(maintenanceInput, "50");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(saved).toEqual([]);
    expect(splitWrites).toEqual([{ path: "/api/v1/capacity-periods/12/pool-split", body: { pools: [{ poolId: 1, percent: 50 }, { poolId: 2, percent: 50 }], applyToLater: false } }]);
  });

  test("a Flow period whose man-days changed too is the full PUT, with the split in it (it becomes hand-entered, as the note says)", async () => {
    install();
    open({ ...SECOND, source: "FLOW", flowSprintName: "Sprint 12" });
    const group = await screen.findByRole("group", { name: "Split between pools" });
    await waitFor(() => expect(within(group).getByRole("textbox", { name: "Product" })).toHaveValue("75 %"));
    const productInput = within(group).getByRole("textbox", { name: "Product" });
    await userEvent.clear(productInput);
    await userEvent.type(productInput, "50");
    const maintenanceInput = within(group).getByRole("textbox", { name: "Maintenance" });
    await userEvent.clear(maintenanceInput);
    await userEvent.type(maintenanceInput, "50");
    const md = screen.getByRole("textbox", { name: "Man-days per week" });
    await userEvent.clear(md);
    await userEvent.type(md, "12");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(splitWrites).toEqual([]);
    expect(saved).toEqual([{ effectiveFrom: "2027-03-01", mdPerWeek: 12, wipLimit: null, pools: [{ poolId: 1, percent: 50 }, { poolId: 2, percent: 50 }] }]);
  });

  test("with a stored share on a deleted pool the untouched dialog still saves (the shown shares are under 100 %), and the split is not sent", async () => {
    install();
    open(period(14, "2027-05-03", [[1, 50], [9, 50]]));
    const group = await screen.findByRole("group", { name: "Split between pools" });
    await waitFor(() => expect(within(group).getByRole("textbox", { name: "Product" })).toHaveValue("50 %"));
    expect(within(group).getByText("Total: 50 %")).toBeInTheDocument();
    const productInput = within(group).getByRole("textbox", { name: "Product" });
    await userEvent.clear(productInput);
    await userEvent.type(productInput, "50");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(saved).toEqual([{ effectiveFrom: "2027-05-03", mdPerWeek: 10, wipLimit: null }]);
  });
});
