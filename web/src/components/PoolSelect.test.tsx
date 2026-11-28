import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen } from "@testing-library/react";
import { jsonResponse, routeFetch } from "../test/http";
import { renderWithProviders } from "../test/render";
import PoolSelect from "./PoolSelect";

const pools = [
  { id: 1, name: "Product", description: null, isDefault: true, createdAt: 1, updatedAt: 1 },
  { id: 2, name: "Maintenance", description: null, isDefault: false, createdAt: 1, updatedAt: 1 },
];

describe("PoolSelect", () => {
  beforeEach(() => {
    localStorage.setItem("astrolabe.auth.token", "fake-token");
    vi.stubGlobal("fetch", routeFetch({ "GET /api/v1/capacity-pools": { items: pools } }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("lists the registry's pools and hands back the picked id", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<PoolSelect label="Pool" value={1} onChange={onChange} />);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await vi.waitFor(() => expect(select).toHaveValue("Product"));
    await user.click(select);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Product", "Maintenance"]);
    await user.click(screen.getByRole("option", { name: "Maintenance" }));
    expect(onChange).toHaveBeenCalledWith(2);
  });

  test("an empty option makes the pick optional: it reads as the given words and hands back null", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<PoolSelect label="Pool" value={2} onChange={onChange} emptyLabel="Same as the project (Product)" />);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await vi.waitFor(() => expect(select).toHaveValue("Maintenance"));
    await user.click(select);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Same as the project (Product)", "Product", "Maintenance"]);
    await user.click(screen.getByRole("option", { name: "Same as the project (Product)" }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  test("a null value with an empty option shows the empty option's words", async () => {
    renderWithProviders(<PoolSelect label="Pool" value={null} onChange={vi.fn()} emptyLabel="Same as the project (Product)" />);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await vi.waitFor(() => expect(select).toHaveValue("Same as the project (Product)"));
  });

  test("a failed read says so with a Try again link instead of staying disabled, and the link reads again", async () => {
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      routeFetch({ "GET /api/v1/capacity-pools": () => (++reads === 1 ? jsonResponse(500, { title: "x", status: 500 }) : { items: pools }) }),
    );
    const user = userEvent.setup();
    renderWithProviders(<PoolSelect label="Pool" value={1} onChange={vi.fn()} />);
    expect(await screen.findByText("Could not load the capacity pools")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Pool" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(screen.getByRole("combobox", { name: "Pool" })).toHaveValue("Product"));
    expect(screen.queryByText("Could not load the capacity pools")).not.toBeInTheDocument();
  });
});
