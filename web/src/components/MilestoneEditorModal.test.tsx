import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { POOLS_QUERY_KEY } from "../hooks/usePools";
import type { ProjectMilestone } from "../api/milestones";
import i18n from "../i18n";
import { routeFetch } from "../test/http";
import { renderWithProviders } from "../test/render";
import MilestoneEditorModal from "./MilestoneEditorModal";

// The milestone editor's capacity pool (2.0): shown only while the registry holds two or more pools; its first option is "Same as the project (X)" = null (inherit);
// the PUT is a full replace, so an edit sends the stored override back.

const pool = (id: number, name: string, isDefault: boolean) => ({ id, name, description: null, isDefault, createdAt: 1, updatedAt: 1 });
const ONE = [pool(1, "Product", true)];
const TWO = [pool(1, "Product", true), pool(2, "Maintenance", false)];
const TEAMS = { items: [{ id: 3, name: "Backend", colour: null }], page: 1, pageSize: 50, total: 1 };
const PROJECT = { id: 7, name: "Invoices", poolId: 1 };
const MILESTONE = {
  id: 5,
  projectId: 7,
  name: "Design",
  description: null,
  teamId: 3,
  teamName: "Backend",
  estimateMd: 4,
  startDate: null,
  endDate: null,
  poolId: null,
  effectivePoolId: 1,
} as ProjectMilestone;

let posted: unknown[];
let put: unknown[];

function serve(items: ReturnType<typeof pool>[]) {
  vi.stubGlobal(
    "fetch",
    routeFetch({
      "GET /api/v1/capacity-pools": { items },
      "GET /api/v1/teams": TEAMS,
      "POST /api/v1/projects/7/milestones": (call) => {
        posted.push(call.json());
        return new Response(JSON.stringify({ id: 6 }), { status: 201, headers: { "Content-Type": "application/json" } });
      },
      "PUT /api/v1/milestones/5": (call) => {
        put.push(call.json());
        return new Response(null, { status: 204 });
      },
    }),
  );
}

function renderEditor(target: ProjectMilestone | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { ...renderWithProviders(<MilestoneEditorModal project={PROJECT} target={target} onClose={vi.fn()} onSaved={vi.fn(async () => undefined)} />, { queryClient }), queryClient };
}

describe("the milestone editor's pool", () => {
  beforeEach(() => {
    posted = [];
    put = [];
    localStorage.setItem("astrolabe.auth.token", "fake-token");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("with one pool in the registry there is no Pool field and an edit sends no override", async () => {
    serve(ONE);
    const user = userEvent.setup();
    const { queryClient } = renderEditor(MILESTONE);
    await screen.findByRole("textbox", { name: /^Name/ });
    // the registry has answered: the absent field is the rule's doing, not a read still on its way
    await waitFor(() => expect(queryClient.getQueryData(POOLS_QUERY_KEY)).toBeDefined());
    expect(screen.queryByRole("combobox", { name: "Pool" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).not.toHaveProperty("poolId");
  });

  test("with two pools a milestone that inherits reads \"Same as the project (Product)\" and saves without an override", async () => {
    serve(TWO);
    const user = userEvent.setup();
    renderEditor(MILESTONE);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await waitFor(() => expect(select).toHaveValue("Same as the project (Product)"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).not.toHaveProperty("poolId");
  });

  test("picking a pool overrides: the PUT carries it, and an edit of an overridden milestone sends the stored one back", async () => {
    serve(TWO);
    const user = userEvent.setup();
    const first = renderEditor(MILESTONE);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await waitFor(() => expect(select).toHaveValue("Same as the project (Product)"));
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "Maintenance" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).toMatchObject({ poolId: 2 });
    first.unmount();

    renderEditor({ ...MILESTONE, poolId: 2, effectivePoolId: 2 });
    const own = await screen.findByRole("combobox", { name: "Pool" });
    await waitFor(() => expect(own).toHaveValue("Maintenance"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveLength(2));
    expect(put[1]).toMatchObject({ poolId: 2 });
  });

  test("choosing \"Same as the project\" again clears the override: the PUT names no pool", async () => {
    serve(TWO);
    const user = userEvent.setup();
    renderEditor({ ...MILESTONE, poolId: 2, effectivePoolId: 2 });
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await waitFor(() => expect(select).toHaveValue("Maintenance"));
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "Same as the project (Product)" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).not.toHaveProperty("poolId");
  });

  test("a create inherits unless a pool is picked", async () => {
    serve(TWO);
    const user = userEvent.setup();
    renderEditor(null);
    const select = await screen.findByRole("combobox", { name: "Pool" });
    await waitFor(() => expect(select).toHaveValue("Same as the project (Product)"));
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Build");
    const team = screen.getByRole("combobox", { name: "Team" });
    await user.click(team);
    await user.click(await screen.findByRole("option", { name: "Backend" }));
    await user.type(screen.getByRole("textbox", { name: /Estimate/ }), "3");
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ name: "Build", teamId: 3, estimateMd: 3 });
    expect(posted[0]).not.toHaveProperty("poolId");
  });
});

describe("the estimate field in Polish: the decimal comma", () => {
  beforeEach(async () => {
    posted = [];
    put = [];
    localStorage.setItem("astrolabe.auth.token", "fake-token");
    await i18n.changeLanguage("pl");
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    localStorage.clear();
    await i18n.changeLanguage("en");
  });

  test("a stored 4.5 reads 4,5; a typed comma sends the JSON number", async () => {
    serve(ONE);
    const user = userEvent.setup();
    renderEditor({ ...MILESTONE, estimateMd: 4.5 });
    const field = await screen.findByRole("textbox", { name: /Szacunek/ });
    expect(field).toHaveValue("4,5");
    await user.clear(field);
    await user.type(field, "7,25");
    expect(field).toHaveValue("7,25");
    await user.click(screen.getByRole("button", { name: "Zapisz" }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).toMatchObject({ estimateMd: 7.25 });
  });

  test("a typed point is accepted too: 2.5 reads 2,5 and sends 2.5", async () => {
    serve(ONE);
    const user = userEvent.setup();
    renderEditor({ ...MILESTONE, estimateMd: 4.5 });
    const field = await screen.findByRole("textbox", { name: /Szacunek/ });
    await user.clear(field);
    await user.type(field, "2.5");
    expect(field).toHaveValue("2,5");
    await user.click(screen.getByRole("button", { name: "Zapisz" }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).toMatchObject({ estimateMd: 2.5 });
  });

  test("English keeps the point (and still takes a comma)", async () => {
    await i18n.changeLanguage("en");
    serve(ONE);
    const user = userEvent.setup();
    renderEditor({ ...MILESTONE, estimateMd: 4.5 });
    const field = await screen.findByRole("textbox", { name: /Estimate/ });
    expect(field).toHaveValue("4.5");
    await user.clear(field);
    await user.type(field, "1,5");
    expect(field).toHaveValue("1.5");
  });
});
