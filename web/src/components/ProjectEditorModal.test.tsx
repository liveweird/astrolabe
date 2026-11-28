import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { POOLS_QUERY_KEY } from "../hooks/usePools";
import type { ProjectEditTarget } from "../utils/planForm";
import { routeFetch } from "../test/http";
import { renderWithProviders } from "../test/render";
import ProjectEditorModal from "./ProjectEditorModal";

// The project editor's capacity pool (2.0): shown only while the registry holds two or more pools, the default preselected on a create, sent on an edit only when changed.

const pool = (id: number, name: string, isDefault: boolean) => ({ id, name, description: null, isDefault, createdAt: 1, updatedAt: 1 });
const ONE = [pool(1, "Product", true)];
const TWO = [pool(1, "Product", true), pool(2, "Maintenance", false)];
const PEOPLE = { items: [{ id: 4, name: "Ola Owner", email: "ola@example.com", userId: null, userEmail: null, createdAt: 1, updatedAt: 2 }], page: 1, pageSize: 50, total: 1 };
const TARGET: ProjectEditTarget = {
  id: 9,
  name: "Invoices",
  description: null,
  ownerPersonId: 4,
  ownerName: "Ola Owner",
  targetStart: null,
  targetEnd: null,
  poolId: 2,
  can: { edit: true, editTargetWindow: true },
};

let posted: unknown[];
let put: unknown[];

function serve(items: ReturnType<typeof pool>[]) {
  vi.stubGlobal(
    "fetch",
    routeFetch({
      "GET /api/v1/capacity-pools": { items },
      "GET /api/v1/people": PEOPLE,
      "POST /api/v1/programs/3/projects": (call) => {
        posted.push(call.json());
        return new Response(JSON.stringify({ id: 10 }), { status: 201, headers: { "Content-Type": "application/json" } });
      },
      "PUT /api/v1/projects/9": (call) => {
        put.push(call.json());
        return new Response(null, { status: 204 });
      },
    }),
  );
}

const editorOf = (target: ProjectEditTarget | null) => (
  <ProjectEditorModal program={{ id: 3, name: "Billing" }} target={target} onClose={vi.fn()} onSaved={vi.fn(async () => undefined)} />
);

function renderEditor(target: ProjectEditTarget | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { ...renderWithProviders(editorOf(target), { queryClient }), queryClient };
}

/** The registry has answered: an absent Pool field is then the rule's doing, not a read still on its way. */
const registryAnswered = (queryClient: QueryClient) => waitFor(() => expect(queryClient.getQueryData(POOLS_QUERY_KEY)).toBeDefined());

async function pickOwner(user: ReturnType<typeof userEvent.setup>) {
  const owner = await screen.findByRole("combobox", { name: "Owner" });
  await user.click(owner);
  await user.type(owner, "ola");
  await user.click(await screen.findByRole("option", { name: "Ola Owner (ola@example.com)" }));
}

describe("the project editor's pool", () => {
  beforeEach(() => {
    posted = [];
    put = [];
    localStorage.setItem("astrolabe.auth.token", "fake-token");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("with one pool in the registry there is no Pool field and a create names no pool", async () => {
    serve(ONE);
    const user = userEvent.setup();
    const { queryClient } = renderEditor(null);
    await user.type(await screen.findByRole("textbox", { name: /^Name/ }), "Billing run");
    await pickOwner(user);
    await registryAnswered(queryClient);
    expect(screen.queryByRole("combobox", { name: "Pool" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).not.toHaveProperty("poolId");
  });

  test("with two pools a create preselects the default and saves exactly that pool", async () => {
    serve(TWO);
    const user = userEvent.setup();
    renderEditor(null);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await waitFor(() => expect(select).toHaveValue("Product"));
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Billing run");
    await pickOwner(user);
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ name: "Billing run", poolId: 1 });
  });

  test("another pool picked on a create is the one sent", async () => {
    serve(TWO);
    const user = userEvent.setup();
    renderEditor(null);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await waitFor(() => expect(select).toHaveValue("Product"));
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "Maintenance" }));
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Billing run");
    await pickOwner(user);
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ poolId: 2 });
  });

  test("an edit shows the project's pool and leaves it out of the PUT until it is changed", async () => {
    serve(TWO);
    const user = userEvent.setup();
    renderEditor(TARGET);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await waitFor(() => expect(select).toHaveValue("Maintenance"));
    const name = screen.getByRole("textbox", { name: /^Name/ });
    await user.clear(name);
    await user.type(name, "Invoices 2");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).toEqual({ name: "Invoices 2", description: null, ownerPersonId: 4 });
  });

  test("changing only the pool of an edit is a write of its own, carrying the new pool", async () => {
    serve(TWO);
    const user = userEvent.setup();
    renderEditor(TARGET);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await waitFor(() => expect(select).toHaveValue("Maintenance"));
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "Product" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).toEqual({ name: "Invoices", description: null, ownerPersonId: 4, poolId: 1 });
  });

  test("a name edit never writes back over a pool another session changed while the editor was open", async () => {
    serve(TWO);
    const user = userEvent.setup();
    const { rerender } = renderEditor(TARGET);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await waitFor(() => expect(select).toHaveValue("Maintenance"));
    // a refetch hands the editor the project as another session changed it (pool 2 -> 1)
    rerender(editorOf({ ...TARGET, poolId: 1 }));
    const name = screen.getByRole("textbox", { name: /^Name/ });
    await user.clear(name);
    await user.type(name, "Invoices 2");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).toEqual({ name: "Invoices 2", description: null, ownerPersonId: 4 });
  });

  test("whoever may not edit the fields sees the pool read-only", async () => {
    serve(TWO);
    renderEditor({ ...TARGET, can: { edit: false, editTargetWindow: true } });
    const select = await screen.findByRole("combobox", { name: "Pool" });
    expect(select).toBeDisabled();
    expect(within(screen.getByRole("dialog")).getByRole("combobox", { name: "Pool" })).toHaveValue("Maintenance");
  });
});
