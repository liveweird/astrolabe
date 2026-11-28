import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import CapacityPools from "./CapacityPools";
import type { CapacityPool } from "../api/capacityPools";
import { headingOutline } from "../test/headings";
import { jsonResponse, routeFetch } from "../test/http";
import { openPageInfo } from "../test/pageInfo";
import { renderWithProviders } from "../test/render";

const TOKEN_KEY = "astrolabe.auth.token";
const ROLES_KEY = "astrolabe.auth.roles";

const pool = (id: number, name: string, isDefault = false, description: string | null = null): CapacityPool => ({ id, name, description, isDefault, createdAt: 1, updatedAt: 2 });

/** The problem body the server answers a 409 with. */
const problem = (type: string, detail: string) => jsonResponse(409, { type, title: "Conflict", status: 409, detail, instance: "/api/v1/capacity-pools" });

/** An in-memory registry the routes read and write, so a write's refetch shows its effect. */
function registry(initial: CapacityPool[], extra: Record<string, Parameters<typeof routeFetch>[0][string]> = {}) {
  const rows = initial.map((row) => ({ ...row }));
  const fetch = routeFetch({
    "GET /api/v1/capacity-pools": () => ({ items: rows.map((row) => ({ ...row })) }),
    "POST /api/v1/capacity-pools": (call) => {
      const body = call.json() as { name: string; description?: string | null };
      const created = pool(100 + rows.length, body.name, false, body.description ?? null);
      rows.push(created);
      return jsonResponse(201, created);
    },
    "PUT /api/v1/capacity-pools/:id": (call) => {
      const body = call.json() as { name: string; description?: string | null };
      const row = rows.find((candidate) => String(candidate.id) === call.params.id)!;
      row.name = body.name;
      row.description = body.description ?? null;
      return new Response(null, { status: 204 });
    },
    "PUT /api/v1/capacity-pools/:id/default": (call) => {
      for (const row of rows) row.isDefault = String(row.id) === call.params.id;
      return new Response(null, { status: 204 });
    },
    "DELETE /api/v1/capacity-pools/:id": (call) => {
      rows.splice(rows.findIndex((row) => String(row.id) === call.params.id), 1);
      return new Response(null, { status: 204 });
    },
    ...extra,
  });
  return { rows, fetch };
}

const writes = (fetch: ReturnType<typeof routeFetch>) => fetch.mock.calls.filter(([, init]) => ((init as RequestInit | undefined)?.method ?? "GET") !== "GET");
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string) as unknown;

function signIn(role: "ADMIN" | "USER") {
  localStorage.setItem(TOKEN_KEY, "fake-token");
  localStorage.setItem(ROLES_KEY, JSON.stringify([role]));
}

const PRODUCT = pool(1, "Product", true, "Feature work");
const MAINTENANCE = pool(2, "Maintenance");

async function openMenuItem(user: ReturnType<typeof userEvent.setup>, rowName: string, item: string) {
  await user.click(await screen.findByRole("button", { name: `Operations for ${rowName}` }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

describe("CapacityPools page", () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("a USER reads the pools with the Default badge and has no New pool button and no row menu", async () => {
    signIn("USER");
    vi.stubGlobal("fetch", registry([PRODUCT, MAINTENANCE]).fetch);
    renderWithProviders(<CapacityPools />);

    const table = await screen.findByRole("table", { name: "Capacity pools" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("Product")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Default")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Feature work")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Maintenance")).toBeInTheDocument();
    expect(within(rows[1]).queryByText("Default")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New pool" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Operations for/ })).not.toBeInTheDocument();
    // The name is plain text: a pool has no page.
    expect(screen.queryByRole("link", { name: /Product/ })).not.toBeInTheDocument();
    expect(headingOutline()).toEqual([[2, "Capacity pools"]]);
    expect(within(await openPageInfo(userEvent.setup())).getByText(/The list is maintained by administrators/)).toBeInTheDocument();
  });

  test("a failed read shows the load failure inline", async () => {
    signIn("USER");
    vi.stubGlobal("fetch", registry([], { "GET /api/v1/capacity-pools": jsonResponse(500, { title: "x", status: 500 }) }).fetch);
    renderWithProviders(<CapacityPools />);
    expect(await screen.findByText("Could not load the capacity pools")).toBeInTheDocument();
    expect(screen.getByText("Load failed (500)")).toBeInTheDocument();
  });

  test("an admin creates a pool: POST with the trimmed name and description, a toast-free refetch showing the new row", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT]);
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await user.click(await screen.findByRole("button", { name: "New pool" }));
    const dialog = await screen.findByRole("dialog", { name: "New capacity pool" });
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByText("Name must be 1–100 characters")).toBeInTheDocument();
    expect(writes(fetch)).toHaveLength(0);

    await user.type(within(dialog).getByRole("textbox", { name: /^Name/ }), "  Maintenance ");
    await user.type(within(dialog).getByRole("textbox", { name: /^Description/ }), " Keeping the lights on ");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(writes(fetch)).toHaveLength(1));
    expect(bodyOf(writes(fetch)[0])).toEqual({ name: "Maintenance", description: "Keeping the lights on" });
    expect(await screen.findByRole("cell", { name: "Maintenance" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("a taken name marks the name field and keeps the dialog open", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT], {
      "POST /api/v1/capacity-pools": problem("urn:astrolabe:problem:capacity-pool-name-taken", "An active capacity pool already has this name"),
    });
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await user.click(await screen.findByRole("button", { name: "New pool" }));
    const dialog = await screen.findByRole("dialog", { name: "New capacity pool" });
    await user.type(within(dialog).getByRole("textbox", { name: /^Name/ }), "product");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    expect(await within(dialog).findByText("A capacity pool with this name already exists")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "New capacity pool" })).toBeInTheDocument();
  });

  test("the cap of 20 pools reads inline in the editor, not as a field error", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT], {
      "POST /api/v1/capacity-pools": problem("urn:astrolabe:problem:capacity-pool-limit", "At most 20 active capacity pools"),
    });
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await user.click(await screen.findByRole("button", { name: "New pool" }));
    const dialog = await screen.findByRole("dialog", { name: "New capacity pool" });
    await user.type(within(dialog).getByRole("textbox", { name: /^Name/ }), "Twenty-first");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    expect(await within(dialog).findByText("There are already 20 capacity pools. Delete one first.")).toBeInTheDocument();
    expect(within(dialog).queryByText("At most 20 active capacity pools")).not.toBeInTheDocument();
  });

  test("an admin edits a pool: the PUT is a full replace and a cleared description travels as null", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT, MAINTENANCE]);
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await openMenuItem(user, "Product", "Edit Product");
    const dialog = await screen.findByRole("dialog", { name: "Edit capacity pool" });
    expect(within(dialog).getByRole("textbox", { name: /^Name/ })).toHaveValue("Product");
    await user.clear(within(dialog).getByRole("textbox", { name: /^Name/ }));
    await user.type(within(dialog).getByRole("textbox", { name: /^Name/ }), "Delivery");
    await user.clear(within(dialog).getByRole("textbox", { name: /^Description/ }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(writes(fetch)).toHaveLength(1));
    expect(writes(fetch)[0][0]).toBe("/api/v1/capacity-pools/1");
    expect(bodyOf(writes(fetch)[0])).toEqual({ name: "Delivery", description: null });
    expect(await screen.findByRole("cell", { name: "Delivery Default" })).toBeInTheDocument();
  });

  test("Make default moves the badge; the default row offers no Make default", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT, MAINTENANCE]);
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await user.click(await screen.findByRole("button", { name: "Operations for Product" }));
    await screen.findByRole("menuitem", { name: "Edit Product" });
    expect(screen.queryByRole("menuitem", { name: /^Make default/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    await openMenuItem(user, "Maintenance", "Make default: Maintenance");
    await waitFor(() => expect(writes(fetch)).toHaveLength(1));
    expect(writes(fetch)[0][0]).toBe("/api/v1/capacity-pools/2/default");
    expect(await screen.findByRole("cell", { name: "Maintenance Default" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Product" })).toBeInTheDocument();
  });

  test("a failed Make default reads inline, never as a toast", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT, MAINTENANCE], { "PUT /api/v1/capacity-pools/:id/default": jsonResponse(404, { title: "x", status: 404 }) });
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await openMenuItem(user, "Maintenance", "Make default: Maintenance");
    expect(await screen.findByText("This capacity pool no longer exists — reload the page")).toBeInTheDocument();
  });

  test("a Make default on a pool someone deleted reads inline and reads the list again", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT, MAINTENANCE], { "PUT /api/v1/capacity-pools/:id/default": jsonResponse(404, { title: "x", status: 404 }) });
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await openMenuItem(user, "Maintenance", "Make default: Maintenance");
    expect(await screen.findByText("This capacity pool no longer exists — reload the page")).toBeInTheDocument();
    const lists = () => fetch.mock.calls.filter(([url, init]) => url === "/api/v1/capacity-pools" && ((init as RequestInit | undefined)?.method ?? "GET") === "GET");
    await waitFor(() => expect(lists()).toHaveLength(2));
  });

  test("an admin deletes a pool behind a confirmation", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT, MAINTENANCE]);
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await openMenuItem(user, "Maintenance", "Delete Maintenance");
    const dialog = await screen.findByRole("dialog", { name: "Delete this capacity pool?" });
    expect(within(dialog).getByText(/"Maintenance" will be deleted\./)).toBeInTheDocument();
    expect(writes(fetch)).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(writes(fetch)).toHaveLength(1));
    expect(writes(fetch)[0][0]).toBe("/api/v1/capacity-pools/2");
    await waitFor(() => expect(screen.queryByRole("cell", { name: "Maintenance" })).not.toBeInTheDocument());
  });

  test("a pool still in use is refused inline in the confirm dialog, with the counts, and stays listed", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT, MAINTENANCE], {
      "DELETE /api/v1/capacity-pools/:id": problem(
        "urn:astrolabe:problem:capacity-pool-in-use",
        "Capacity pool is still in use by 3 project(s), 1 milestone override(s) and 2 capacity period(s)",
      ),
    });
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await openMenuItem(user, "Maintenance", "Delete Maintenance");
    const dialog = await screen.findByRole("dialog", { name: "Delete this capacity pool?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByText(/Something still uses this pool: projects 3, milestone overrides 1, capacity periods 2\./)).toBeInTheDocument();
    expect(within(dialog).getByText("Could not delete the capacity pool")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Delete this capacity pool?" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Maintenance" })).toBeInTheDocument();
  });

  test("an in-use refusal whose sentence has an unexpected shape still reads, without numbers", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT, MAINTENANCE], { "DELETE /api/v1/capacity-pools/:id": problem("urn:astrolabe:problem:capacity-pool-in-use", "in use") });
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await openMenuItem(user, "Maintenance", "Delete Maintenance");
    await user.click(within(await screen.findByRole("dialog", { name: "Delete this capacity pool?" })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/A project, a milestone override or a capacity period still uses this pool/)).toBeInTheDocument();
  });

  test("the default pool's delete is refused inline in the confirm dialog", async () => {
    signIn("ADMIN");
    const { fetch } = registry([PRODUCT, MAINTENANCE], {
      "DELETE /api/v1/capacity-pools/:id": problem("urn:astrolabe:problem:capacity-pool-default", "The default capacity pool cannot be deleted"),
    });
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    renderWithProviders(<CapacityPools />);

    await openMenuItem(user, "Product", "Delete Product");
    const dialog = await screen.findByRole("dialog", { name: "Delete this capacity pool?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByText("This is the default pool. Make another pool the default first.")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Product Default" })).toBeInTheDocument();
  });
});
