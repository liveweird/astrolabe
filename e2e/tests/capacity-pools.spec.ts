// Capacity pools (2.0), end to end. The registry page (Teams and capacity > Capacity pools): an administrator adds a pool, meets the taken-name message, renames it and
// deletes it; meets the refusal to delete the CURRENT default pool; a regular user reads the list with none of the controls. The pools across the app, with two pools in play:
// a team's capacity split set in the capacity editor (a new period inherits it), a project's pool and a milestone's override set in their editors (the Gantt's Pool column),
// the team page's Load picker and the pool-over mark of a week over in one pool and not in total, a schedule proposal that places each milestone against its own pool's lane,
// and the Prioritization pool filter.
// Owns: the pool registry's writes that other specs could see: this spec is the only one that creates or edits pools in a way another spec's rows may meet (any other spec may
// create and delete its own non-default pools, e.g. `accessibility.spec.ts`'s `e2e-axe-pool-*`). NO spec in the parallel project moves the default pool: that one test lives in
// `capacity-pools-default.spec.ts`, which runs alone after every other file. Every pool this spec creates carries a unique `e2e-pool-*` name and is deleted by the afterEach, AFTER
// the rows that name it (a pool in use answers 409, which fails the teardown: it would be this spec's own leak). No assertion reads the registry's size or relies on a pool this spec did not create (the original default
// is read when needed, never assumed; the worlds name their pools explicitly, so the default is in no split or project of theirs except where the test says so). The proposal and the
// figures are dated in 2051 (a team from Monday 2051-01-02; no spec writes a holiday there; a proposal is only previewed, never accepted, so no holiday lock is needed). Also one
// throwaway user (the reader), removed through the Users page.
import type { APIRequestContext, Page } from "@playwright/test";
import { apiAsAdmin, axeViolations, createUserViaUi, deleteUserRow, deleteViaApi, expect, fillDate, login, openFilters, rowOperation, signOut, test, uniqueText } from "./helpers";

interface Pool {
  id: number;
  name: string;
  isDefault: boolean;
}

interface Share {
  poolId: number;
  percent: number;
}

// Registered in creation order, torn down in reverse by the afterEach: the plan rows, the teams and the people first, the pools after them.
const teardown: string[] = [];
const poolTeardown: string[] = [];
/** The admin request contexts the worlds opened (the tests read through them too), disposed after the teardown. */
const contexts: APIRequestContext[] = [];

test.afterEach(async () => {
  try {
    await deleteViaApi(teardown.splice(0).reverse());
  } finally {
    try {
      await deleteViaApi(poolTeardown.splice(0).reverse());
    } finally {
      await Promise.all(contexts.splice(0).map((context) => context.dispose()));
    }
  }
});

/** The registry's current default pool, read when a test needs it: nothing here assumes which pool it is. */
async function currentDefault(): Promise<Pool> {
  const { api } = await apiAsAdmin();
  try {
    const listed = await api.get("/api/v1/capacity-pools");
    expect(listed.ok(), await listed.text()).toBeTruthy();
    const found = ((await listed.json()) as { items: Pool[] }).items.find((pool) => pool.isDefault);
    expect(found, "the registry always has a default pool").toBeDefined();
    return found!;
  } finally {
    await api.dispose();
  }
}

async function createPoolViaApi(name: string): Promise<number> {
  const { api } = await apiAsAdmin();
  try {
    const created = await api.post("/api/v1/capacity-pools", { data: { name } });
    expect(created.status(), await created.text()).toBe(201);
    const id = ((await created.json()) as { id: number }).id;
    poolTeardown.push(`/api/v1/capacity-pools/${id}`);
    return id;
  } finally {
    await api.dispose();
  }
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rowOf = (page: Page, name: string) => page.getByRole("row", { name: new RegExp(escapeRegExp(name)) });
/** The gray "Default" badge of a pool's row (not any text of the row that happens to say Default). */
const defaultBadge = (page: Page, name: string) => rowOf(page, name).locator(".mantine-Badge-root", { hasText: "Default" });

async function openRegistry(page: Page): Promise<void> {
  await page.goto("/capacity-pools");
  await expect(page.getByRole("heading", { level: 2, name: "Capacity pools", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Capacity pools", exact: true })).toBeVisible();
}

test("an administrator adds a pool, meets the taken-name message, renames it and deletes it", async ({ page }) => {
  const name = uniqueText("e2e-pool");
  await login(page);
  await openRegistry(page);

  // Create from the header button; the new pool is not the default.
  await page.getByRole("button", { name: "New pool", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New capacity pool" });
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Description").fill("Created by the end-to-end suite");
  const [created] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/v1/capacity-pools") && r.status() === 201),
    dialog.getByRole("button", { name: "Create", exact: true }).click(),
  ]);
  poolTeardown.push(`/api/v1/capacity-pools/${((await created.json()) as { id: number }).id}`);
  await expect(page.getByText("Capacity pool created", { exact: true })).toBeVisible();
  await expect(rowOf(page, name)).toContainText("Created by the end-to-end suite");
  await expect(defaultBadge(page, name)).toHaveCount(0);

  // The same name again, in other letters, is refused on the name field (409): the message, no second row.
  await page.getByRole("button", { name: "New pool", exact: true }).click();
  const again = page.getByRole("dialog", { name: "New capacity pool" });
  await again.getByLabel("Name").fill(name.toUpperCase());
  await again.getByRole("button", { name: "Create", exact: true }).click();
  await expect(again.getByText("A capacity pool with this name already exists")).toBeVisible();
  await expect(rowOf(page, name)).toHaveCount(1);
  await again.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(again).toHaveCount(0);

  // Rename from the row menu.
  const renamed = `${name}-renamed`;
  await rowOperation(page, name, `Edit ${name}`);
  const editor = page.getByRole("dialog", { name: "Edit capacity pool" });
  await editor.getByLabel("Name").fill(renamed);
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/v1\/capacity-pools\/\d+$/.test(r.url()) && r.status() === 204),
    editor.getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  await expect(rowOf(page, renamed)).toBeVisible();

  // Delete behind the confirmation.
  await rowOperation(page, renamed, `Delete ${renamed}`);
  const confirm = page.getByRole("dialog", { name: "Delete this capacity pool?" });
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "DELETE" && /\/api\/v1\/capacity-pools\/\d+$/.test(r.url()) && r.status() === 204),
    confirm.getByRole("button", { name: "Delete", exact: true }).click(),
  ]);
  await expect(page.getByText("Capacity pool deleted", { exact: true })).toBeVisible();
  await expect(rowOf(page, renamed)).toHaveCount(0);
});

test("the current default pool's delete is refused inline and the pool stays the default", async ({ page }) => {
  const original = await currentDefault();
  await login(page);
  await openRegistry(page);
  await expect(defaultBadge(page, original.name)).toBeVisible();

  // The default pool cannot be deleted: the dialog stays open and says why.
  await rowOperation(page, original.name, `Delete ${original.name}`);
  const confirm = page.getByRole("dialog", { name: "Delete this capacity pool?" });
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().endsWith(`/api/v1/capacity-pools/${original.id}`) && r.status() === 409),
    confirm.getByRole("button", { name: "Delete", exact: true }).click(),
  ]);
  await expect(confirm.getByText("This is the default pool. Make another pool the default first.")).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(confirm).toHaveCount(0);

  // Nothing moved: the pool is still listed and still the default.
  await expect(defaultBadge(page, original.name)).toBeVisible();
  expect((await currentDefault()).id).toBe(original.id);
});

test("a regular user reads the pools but cannot change them", async ({ page }) => {
  const name = uniqueText("e2e-pool-read");
  await createPoolViaApi(name);
  const original = await currentDefault();
  await login(page);
  const reader = await createUserViaUi(page, "E2E Pool Reader");
  await signOut(page);

  await login(page, reader.email, reader.password);
  // Any signed-in user finds the page in the Teams and capacity section, after Teams.
  await page.getByRole("group", { name: "Teams and capacity" }).getByRole("link", { name: "Capacity pools", exact: true }).click();
  await expect(page).toHaveURL(/\/capacity-pools$/);
  await expect(page.getByRole("heading", { level: 2, name: "Capacity pools", exact: true })).toBeVisible();
  await expect(rowOf(page, name)).toBeVisible();
  await expect(defaultBadge(page, original.name)).toBeVisible();
  await expect(page.getByRole("button", { name: "New pool", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Operations for/ })).toHaveCount(0);
  expect(await axeViolations(page)).toEqual([]);
  await signOut(page);

  // Cleanup as the administrator (the pool is removed by the afterEach).
  await login(page);
  await deleteUserRow(page, reader.name);
});

// ---- two pools in play: the worlds -----------------------------------------------------------------------------------------------

interface Named {
  id: number;
  name: string;
}

/** What every world below shares: two pools of the test's own (never the default), a lead, a team, a work stream and a program. */
interface Base {
  api: APIRequestContext;
  label: string;
  a: Named;
  b: Named;
  lead: number;
  team: Named;
  programId: number;
}

async function seed(api: APIRequestContext, path: string, data: object, tear: string): Promise<number> {
  const response = await api.post(path, { data });
  expect(response.status(), await response.text()).toBe(201);
  const id = ((await response.json()) as { id: number }).id;
  teardown.push(`${tear}/${id}`);
  return id;
}

async function seedPool(api: APIRequestContext, name: string): Promise<Named> {
  const response = await api.post("/api/v1/capacity-pools", { data: { name } });
  expect(response.status(), await response.text()).toBe(201);
  const id = ((await response.json()) as { id: number }).id;
  poolTeardown.push(`/api/v1/capacity-pools/${id}`);
  return { id, name };
}

/** Pools `a` and `b`, a lead, a team, a work stream and a program: the pools are in `poolTeardown`, so they go after every row that names them. */
async function seedBase(label: string): Promise<Base> {
  const { api } = await apiAsAdmin();
  contexts.push(api);
  const a = await seedPool(api, uniqueText(`e2e-pool-${label}-a`));
  const b = await seedPool(api, uniqueText(`e2e-pool-${label}-b`));
  const lead = await seed(api, "/api/v1/people", { name: uniqueText(`e2e-pool-${label}-lead`) }, "/api/v1/people");
  const teamName = uniqueText(`e2e-pool-${label}-team`);
  const team = { id: await seed(api, "/api/v1/teams", { name: teamName }, "/api/v1/teams"), name: teamName };
  const streamId = await seed(api, "/api/v1/work-streams", { name: uniqueText(`e2e-pool-${label}-stream`), ownerPersonId: lead, startDate: "2026-01-05" }, "/api/v1/work-streams");
  const programId = await seed(api, `/api/v1/work-streams/${streamId}/programs`, { name: uniqueText(`e2e-pool-${label}-program`), ownerPersonId: lead }, "/api/v1/programs");
  return { api, label, a, b, lead, team, programId };
}

/** A project of the base's program; `poolId` omitted = the registry's default pool (the world that cares names the pool). */
async function seedProject(base: Base, label: string, poolId?: number): Promise<Named> {
  const name = uniqueText(`e2e-pool-${base.label}-${label}`);
  const id = await seed(base.api, `/api/v1/programs/${base.programId}/projects`, { name, ownerPersonId: base.lead, ...(poolId === undefined ? {} : { poolId }) }, "/api/v1/projects");
  return { id, name };
}

/** An unscheduled milestone of the base's team (it goes with its project); `poolId` is its override. */
async function seedMilestone(base: Base, project: Named, label: string, estimateMd: number, poolId?: number): Promise<Named> {
  const name = uniqueText(`e2e-pool-${base.label}-${label}`);
  const response = await base.api.post(`/api/v1/projects/${project.id}/milestones`, { data: { name, teamId: base.team.id, estimateMd, ...(poolId === undefined ? {} : { poolId }) } });
  expect(response.status(), await response.text()).toBe(201);
  return { id: ((await response.json()) as { id: number }).id, name };
}

async function scheduleMilestone(base: Base, milestone: Named, startDate: string, endDate: string): Promise<void> {
  const view = await base.api.get(`/api/v1/views/team/${base.team.id}`);
  const { revision } = (await view.json()) as { revision: number };
  const response = await base.api.put(`/api/v1/milestones/${milestone.id}/schedule`, { data: { expectedRevision: revision, startDate, endDate } });
  expect(response.status(), await response.text()).toBe(200);
}

/** A 10 MD/week capacity period of the base's team; `pools` omitted = the split in force before it, else 100 % to the default. */
async function addPeriod(base: Base, effectiveFrom: string, pools?: Share[]): Promise<void> {
  const response = await base.api.post(`/api/v1/teams/${base.team.id}/capacity`, { data: { effectiveFrom, mdPerWeek: 10, ...(pools === undefined ? {} : { pools }) } });
  expect(response.status(), await response.text()).toBe(201);
}

/** The team's periods as the server stores them: `{effectiveFrom, shares}` by date, the shares as `poolId:percent` pairs by pool id. */
async function storedSplits(base: Base): Promise<{ effectiveFrom: string; shares: string[] }[]> {
  const response = await base.api.get(`/api/v1/teams/${base.team.id}/capacity`);
  expect(response.ok(), await response.text()).toBeTruthy();
  const { items } = (await response.json()) as { items: { effectiveFrom: string; pools: Share[] }[] };
  return items.map((item) => ({
    effectiveFrom: item.effectiveFrom,
    shares: [...item.pools].sort((x, y) => x.poolId - y.poolId).map((share) => `${share.poolId}:${share.percent}`),
  }));
}

async function openTeam(page: Page, team: Named): Promise<void> {
  await page.goto(`/teams/${team.id}`);
  await expect(page.getByRole("heading", { level: 2, name: team.name })).toBeVisible();
}

const isApi = (method: string, pattern: RegExp) => (r: { request(): { method(): string }; url(): string }) => r.request().method() === method && pattern.test(r.url());

test("the capacity editor splits a period between pools and a new period inherits the split", async ({ page }) => {
  const base = await seedBase("split");
  await addPeriod(base, "2051-01-02");
  const original = await currentDefault();
  await login(page);
  await openTeam(page, base.team);

  // One pool in the stored split: no Split column yet.
  const periods = page.getByRole("table", { name: "Capacity periods of the team" });
  await expect(periods.getByRole("row")).toHaveCount(2);
  await expect(periods.getByRole("columnheader", { name: "Split", exact: true })).toHaveCount(0);

  // The editor opens on the stored split (100 % to the default), one percent field per pool. 70 + 40 is refused in the dialog; 60 + 40 is saved.
  await rowOperation(page, "2051-01-02", "Edit the period from 2051-01-02");
  const editor = page.getByRole("dialog", { name: "Edit the capacity period" });
  await expect(editor.getByLabel(original.name, { exact: true })).toHaveValue("100 %");
  await editor.getByLabel(original.name, { exact: true }).fill("0");
  await editor.getByLabel(base.a.name, { exact: true }).fill("70");
  await editor.getByLabel(base.b.name, { exact: true }).fill("40");
  await expect(editor.getByText("Total: 110 %", { exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByText("The shares must add up to 100 %", { exact: true })).toBeVisible();
  expect(await storedSplits(base)).toEqual([{ effectiveFrom: "2051-01-02", shares: [`${original.id}:100`] }]);
  await editor.getByLabel(base.a.name, { exact: true }).fill("60");
  await expect(editor.getByText("Total: 100 %", { exact: true })).toBeVisible();
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/v1\/capacity-periods\/\d+$/.test(r.url()) && r.ok()),
    editor.getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  await expect(editor).toHaveCount(0);
  expect(await storedSplits(base)).toEqual([{ effectiveFrom: "2051-01-02", shares: [`${base.a.id}:60`, `${base.b.id}:40`] }]);

  // The table now has a Split column with the two shares (the default's 0 % is not listed).
  await expect(periods.getByRole("columnheader", { name: "Split", exact: true })).toBeVisible();
  const row = periods.getByRole("row").filter({ hasText: "2051-01-02" });
  await expect(row).toContainText(new RegExp(`${escapeRegExp(base.a.name)} 60 %`));
  await expect(row).toContainText(new RegExp(`${escapeRegExp(base.b.name)} 40 %`));
  await expect(row).not.toContainText(original.name);

  // A new period opens on the split in force before its date, and, left untouched, stores it.
  await page.getByRole("button", { name: "Add period", exact: true }).click();
  const added = page.getByRole("dialog", { name: "Add a capacity period" });
  await fillDate(added, "Effective from", "2051-02-06");
  await expect(added.getByLabel(base.a.name, { exact: true })).toHaveValue("60 %");
  await expect(added.getByLabel(base.b.name, { exact: true })).toHaveValue("40 %");
  await added.getByLabel("Man-days per week").fill("10");
  await Promise.all([
    page.waitForResponse(isApi("POST", /\/api\/v1\/teams\/\d+\/capacity$/)),
    added.getByRole("button", { name: "Create", exact: true }).click(),
  ]);
  await expect(added).toHaveCount(0);
  const stored = await storedSplits(base);
  expect(stored.map((period) => period.effectiveFrom)).toEqual(["2051-01-02", "2051-02-06"]);
  expect(stored[1].shares).toEqual(stored[0].shares);
});

test("a project is given a pool in its editor and one of its milestones overrides it", async ({ page }) => {
  const base = await seedBase("own");
  const original = await currentDefault();
  const project = await seedProject(base, "project"); // no pool named: it lands in the default
  const first = await seedMilestone(base, project, "m1", 2);
  const second = await seedMilestone(base, project, "m2", 2);
  await scheduleMilestone(base, first, "2051-01-02", "2051-01-04");
  await scheduleMilestone(base, second, "2051-01-09", "2051-01-11");
  await login(page);

  // Plan > Edit project: the Pool field opens on the default and is changed to pool A.
  await page.goto(`/plan?q=${project.name}`);
  await rowOperation(page, project.name, `Edit ${project.name}`);
  const editor = page.getByRole("dialog", { name: "Edit project" });
  const pool = editor.getByRole("combobox", { name: "Pool", exact: true });
  await expect(pool).toHaveValue(original.name);
  await pool.click();
  await page.getByRole("option", { name: base.a.name, exact: true }).click();
  await Promise.all([
    // Only a field changed (the pool), so the editor writes `PUT /projects/{id}`; the `/details` route is for a changed target window too.
    page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/v1\/projects\/\d+$/.test(r.url()) && r.ok()),
    editor.getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  await expect(editor).toHaveCount(0);
  const stored = await base.api.get(`/api/v1/projects/${project.id}`);
  expect(((await stored.json()) as { poolId: number }).poolId).toBe(base.a.id);

  // The project page names the pool; both milestones inherit it, so the Gantt has no Pool column.
  await page.goto(`/projects/${project.id}`);
  await expect(page.getByRole("heading", { level: 2, name: project.name })).toBeVisible();
  await expect(page.getByRole("group", { name: "Project facts" })).toContainText(`Pool: ${base.a.name}`);
  const grid = page.getByRole("grid", { name: "Milestone timeline" });
  await expect(grid.getByRole("rowheader", { name: new RegExp(escapeRegExp(second.name)) })).toBeVisible();
  await expect(grid.getByRole("columnheader", { name: "Pool", exact: true })).toHaveCount(0);

  // The second milestone overrides the project's pool: its editor opens on "Same as the project (A)" and is changed to pool B.
  await rowOperation(page, second.name, `Edit ${second.name}`);
  const milestone = page.getByRole("dialog", { name: "Edit milestone" });
  const override = milestone.getByRole("combobox", { name: "Pool", exact: true });
  await expect(override).toHaveValue(`Same as the project (${base.a.name})`);
  await override.click();
  await page.getByRole("option", { name: base.b.name, exact: true }).click();
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/v1\/milestones\/\d+$/.test(r.url()) && r.ok()),
    milestone.getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  await expect(milestone).toHaveCount(0);
  const overridden = (await (await base.api.get(`/api/v1/milestones/${second.id}`)).json()) as { poolId: number | null; effectivePoolId: number };
  expect(overridden).toMatchObject({ poolId: base.b.id, effectivePoolId: base.b.id });
  const inheriting = (await (await base.api.get(`/api/v1/milestones/${first.id}`)).json()) as { poolId: number | null; effectivePoolId: number };
  expect(inheriting).toMatchObject({ poolId: null, effectivePoolId: base.a.id });

  // Two effective pools among the scheduled rows: the Pool column appears; the override says "own", the inheriting row does not.
  await expect(grid.getByRole("columnheader", { name: "Pool", exact: true })).toBeVisible();
  const cells = (name: string) => grid.getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(escapeRegExp(name)) }) }).getByRole("gridcell");
  const ownNote = "This milestone has its own pool, not its project's";
  await expect(cells(first.name).filter({ hasText: base.a.name })).toHaveCount(1);
  await expect(cells(first.name).filter({ hasText: ownNote })).toHaveCount(0);
  await expect(cells(second.name).filter({ hasText: base.b.name })).toHaveCount(1);
  await expect(cells(second.name).filter({ hasText: ownNote })).toHaveCount(1);

  // Choosing "Same as the project" again clears the override and the column goes with it.
  await rowOperation(page, second.name, `Edit ${second.name}`);
  const again = page.getByRole("dialog", { name: "Edit milestone" });
  await again.getByRole("combobox", { name: "Pool", exact: true }).click();
  await page.getByRole("option", { name: `Same as the project (${base.a.name})`, exact: true }).click();
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/v1\/milestones\/\d+$/.test(r.url()) && r.ok()),
    again.getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  await expect(grid.getByRole("columnheader", { name: "Pool", exact: true })).toHaveCount(0);
  const cleared = (await (await base.api.get(`/api/v1/milestones/${second.id}`)).json()) as { poolId: number | null };
  expect(cleared.poolId).toBeNull();
});

/**
 * The load world, counted by hand: a team with 10 MD/week from Monday 2051-01-02 split 60/40 between pools A and B (A 6 a week, B 4), and ONE milestone of 5 MD in a project of pool B
 * scheduled Monday 2051-01-02 to Friday 01-06 (no holiday in 2051 on this stack). The week of 01-02 loads 5 of 10 in total (not over), 5 of B's 4 (over by 1.00) and 0 of A's 6.
 */
async function seedLoadWorld(): Promise<Base> {
  const base = await seedBase("load");
  await addPeriod(base, "2051-01-02", [
    { poolId: base.a.id, percent: 60 },
    { poolId: base.b.id, percent: 40 },
  ]);
  const project = await seedProject(base, "project", base.b.id);
  const milestone = await seedMilestone(base, project, "ms", 5);
  await scheduleMilestone(base, milestone, "2051-01-02", "2051-01-06");
  return base;
}

test("the Load picker switches the team page to one pool, and a week over in one pool only carries the pool-over mark", async ({ page }) => {
  const base = await seedLoadWorld();
  await login(page);
  await openTeam(page, base.team);

  // The Total: within capacity (5 of 10), yet the week carries the diamond of a pool over its share (data-pool-overloaded, the pool-over part).
  const week = page.locator('[data-week="2051-01-02"]');
  await expect(week).toHaveAttribute("data-overloaded", "false");
  await expect(week).toHaveAttribute("data-pool-overloaded", "true");
  await expect(week.locator('[data-part="pool-over"]')).toHaveCount(1);
  await expect(week).toHaveAttribute("title", /5 of 10 man-days/);

  // Pool B's series: 5 of ITS 4 is an overload, drawn as one, and the diamond belongs to the Total only.
  const picker = page.getByRole("combobox", { name: "Load", exact: true });
  await picker.click();
  await page.getByRole("option", { name: base.b.name, exact: true }).click();
  await expect(week).toHaveAttribute("data-overloaded", "true");
  await expect(week).not.toHaveAttribute("data-pool-overloaded", /.*/);
  await expect(week.locator('[data-part="pool-over"]')).toHaveCount(0);
  await expect(week).toHaveAttribute("title", /5 of 4 man-days/);

  // Pool A's series: nothing of A's own is over.
  await picker.click();
  await page.getByRole("option", { name: base.a.name, exact: true }).click();
  await expect(week).toHaveAttribute("data-overloaded", "false");
  await expect(week.locator('[data-part="pool-over"]')).toHaveCount(0);

  // Back to the Total: the diamond is back. The weekly table says the same in words: a Pools column and "Pool over its share" rather than "Overloaded".
  await picker.click();
  await page.getByRole("option", { name: "Total", exact: true }).click();
  await expect(week).toHaveAttribute("data-pool-overloaded", "true");
  await page.getByRole("button", { name: "Show the weekly figures" }).click();
  const weekly = page.getByRole("table", { name: "Weekly load of the team" });
  await expect(weekly.getByRole("columnheader", { name: "Pools", exact: true })).toBeVisible();
  const figures = weekly.getByRole("row").filter({ hasText: "2051-01-02" });
  await expect(figures).toContainText("Pool over its share");
  await expect(figures).toContainText("over its share by 1.00");
  await expect(figures).not.toContainText("Overloaded");
});

/**
 * The placement world, counted by hand: the team has 10 MD/week from Monday 2051-01-02 for pool A alone (A's lane 2 MD a day) and, from Monday 2051-02-06, 50/50 between A and B (1 MD a day each); no WIP limit.
 * Project P is in pool A: `x` 4 MD inherits it, `y` 2 MD overrides it with pool B. x takes two days at 2 MD from the first day: 2051-01-02 to 01-03. B has no share before 02-06
 * (no borrowing, though the team's total has room all January), so y waits: two days at 1 MD from 2051-02-06 to 02-07.
 */
async function seedPlacementWorld(): Promise<{ base: Base; x: Named; y: Named }> {
  const base = await seedBase("place");
  await addPeriod(base, "2051-01-02", [{ poolId: base.a.id, percent: 100 }]);
  await addPeriod(base, "2051-02-06", [
    { poolId: base.a.id, percent: 50 },
    { poolId: base.b.id, percent: 50 },
  ]);
  const project = await seedProject(base, "project", base.a.id);
  const x = await seedMilestone(base, project, "x", 4);
  const y = await seedMilestone(base, project, "y", 2, base.b.id);
  return { base, x, y };
}

test("a schedule proposal places each milestone against its own pool's capacity", async ({ page }) => {
  const { base, x, y } = await seedPlacementWorld();
  await login(page);
  await openTeam(page, base.team);
  const timeline = page.getByRole("grid", { name: "Team milestone timeline" });
  await expect(timeline).toBeVisible();

  const propose = page.getByRole("button", { name: "Propose schedule", exact: true });
  await expect(propose).toBeEnabled();
  const [response] = await Promise.all([page.waitForResponse(isApi("POST", /\/api\/v1\/teams\/\d+\/schedule-proposal$/)), propose.click()]);
  expect(response.status(), await response.text()).toBe(200);
  await expect(page.getByRole("heading", { level: 3, name: "Proposed schedule" })).toBeVisible();

  // The moves: x on the first day, y not before B's own share starts (a month later, though January has room in total).
  await expect(page.getByText("2 moves · 2 newly scheduled · 0 stay · 0 could not be placed")).toBeVisible();
  const table = page.getByRole("table", { name: "Proposed schedule moves" });
  const rowX = table.getByRole("row").filter({ hasText: x.name });
  await expect(rowX).toContainText("Unscheduled → 2051-01-02 to 2051-01-03, 2 working days");
  await expect(rowX).toContainText(`Pool: ${base.a.name}`);
  const rowY = table.getByRole("row").filter({ hasText: y.name });
  await expect(rowY).toContainText("Unscheduled → 2051-02-06 to 2051-02-07, 2 working days");
  await expect(rowY).toContainText(`Pool: ${base.b.name}`);
  await expect(page.getByRole("img", { name: `Proposed: ${y.name}, 2051-02-06 to 2051-02-07, read-only` })).toBeVisible();
  await expect(page.locator('[data-tone="proposal"]')).toHaveCount(2);
});

test("the Prioritization pool filter narrows the rows to the projects in that pool", async ({ page }) => {
  const base = await seedBase("filter");
  const inA = await seedProject(base, "in-a", base.a.id);
  const inB = await seedProject(base, "in-b", base.b.id);
  await login(page);
  await page.goto(`/roadmap?mode=prioritization&programId=${base.programId}`);
  await expect(page.getByRole("heading", { level: 2, name: "Roadmap", exact: true })).toBeVisible();
  const grid = page.getByRole("grid", { name: "Roadmap timeline" });
  const rowOfProject = (name: string) => grid.getByRole("row").filter({ has: page.getByRole("link", { name: `Open project ${name}`, exact: true }) });
  await expect(rowOfProject(inA.name)).toHaveCount(1);
  await expect(rowOfProject(inB.name)).toHaveCount(1);

  // The filter lists the registry's pools (the project's own pool is what it reads); pool A keeps its project and drops the other.
  await openFilters(page);
  const pool = page.getByRole("combobox", { name: "Pool", exact: true });
  await pool.click();
  await page.getByRole("option", { name: base.a.name, exact: true }).click();
  await expect(rowOfProject(inA.name)).toHaveCount(1);
  await expect(rowOfProject(inB.name)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`[?&]poolId=${base.a.id}(&|$)`));

  // Pool B the other way round; clearing the filter brings both back.
  await pool.click();
  await page.getByRole("option", { name: base.b.name, exact: true }).click();
  await expect(rowOfProject(inB.name)).toHaveCount(1);
  await expect(rowOfProject(inA.name)).toHaveCount(0);
  // Mantine's clear button is `aria-hidden`, so it is found by its label, not its role.
  await page.getByLabel("Clear pool filter", { exact: true }).click();
  await expect(rowOfProject(inA.name)).toHaveCount(1);
  await expect(rowOfProject(inB.name)).toHaveCount(1);
  await expect(page).not.toHaveURL(/[?&]poolId=/);
});
