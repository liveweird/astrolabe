// The capacity pool registry (Teams and capacity > Capacity pools): an administrator adds a pool, meets the taken-name message, renames it and
// deletes it; meets the refusal to delete the CURRENT default pool; a regular user reads the list with none of the
// controls. Owns: ALL writes to the capacity pool registry (it is global state, like the holiday dictionary: this spec is the only one that writes
// pools). Every pool it creates carries a unique `e2e-pool-*` name and is deleted by the afterEach. No e2e ever moves the default pool (Make default is pinned by the
// unit tests), and no assertion reads the registry's size or relies on a pool this spec did not create (the default is read when needed, never assumed).
// Also one throwaway user (the reader), removed through the Users page.
import type { Page } from "@playwright/test";
import { apiAsAdmin, axeViolations, createUserViaUi, deleteUserRow, deleteViaApi, expect, login, rowOperation, signOut, test, uniqueText } from "./helpers";

interface Pool {
  id: number;
  name: string;
  isDefault: boolean;
}

// Registered in creation order, torn down in reverse by the afterEach.
const teardown: string[] = [];

test.afterEach(async () => {
  await deleteViaApi(teardown.splice(0).reverse());
});

/** The registry's current default pool, read when a test needs it: nothing here ever moves it. */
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
    teardown.push(`/api/v1/capacity-pools/${id}`);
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
  teardown.push(`/api/v1/capacity-pools/${((await created.json()) as { id: number }).id}`);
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
