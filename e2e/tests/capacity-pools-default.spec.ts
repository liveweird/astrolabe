// Moving the default capacity pool (Teams and capacity > Capacity pools): an administrator makes a second pool the default and puts the original back.
// The default is GLOBAL state that every project and capacity period another file creates reads, so no spec in the parallel `chromium` project moves it: this file is
// the only one that does, and `playwright.config.ts` runs it in its own project (`chromium-default-pool`) that depends on `chromium`, i.e. alone, after every other file has
// finished. Owns: the default pool itself (moved to one `e2e-pool-default-*` pool and back inside the one test; the afterEach restores it through the API whatever failed and
// then deletes the pool). The original default is read from the API, never assumed.
import type { Page } from "@playwright/test";
import { apiAsAdmin, deleteViaApi, expect, login, rowOperation, test, uniqueText } from "./helpers";

interface Pool {
  id: number;
  name: string;
  isDefault: boolean;
}

/** The default to put back (set once the test has read it, cleared once the test has put it back itself) and the throwaway pool to delete. */
let restoreDefault: number | null = null;
let throwawayPath: string | null = null;

test.afterEach(async () => {
  try {
    if (restoreDefault !== null) {
      const { api } = await apiAsAdmin();
      try {
        const moved = await api.put(`/api/v1/capacity-pools/${restoreDefault}/default`);
        expect(moved.status(), await moved.text()).toBe(204);
      } finally {
        await api.dispose();
      }
    }
  } finally {
    restoreDefault = null;
    await deleteViaApi(throwawayPath === null ? [] : [throwawayPath]);
    throwawayPath = null;
  }
});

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

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rowOf = (page: Page, name: string) => page.getByRole("row", { name: new RegExp(escapeRegExp(name)) });
/** The gray "Default" badge of a pool's row (not any text of the row that happens to say Default). */
const defaultBadge = (page: Page, name: string) => rowOf(page, name).locator(".mantine-Badge-root", { hasText: "Default" });

test("an administrator makes a second pool the default and puts the original back", async ({ page }) => {
  const second = uniqueText("e2e-pool-default");
  const { api } = await apiAsAdmin();
  try {
    const created = await api.post("/api/v1/capacity-pools", { data: { name: second } });
    expect(created.status(), await created.text()).toBe(201);
    throwawayPath = `/api/v1/capacity-pools/${((await created.json()) as { id: number }).id}`;
  } finally {
    await api.dispose();
  }
  const original = await currentDefault();
  // The afterEach puts the original back whatever fails below.
  restoreDefault = original.id;
  await login(page);
  await page.goto("/capacity-pools");
  await expect(page.getByRole("table", { name: "Capacity pools", exact: true })).toBeVisible();
  await expect(defaultBadge(page, original.name)).toBeVisible();
  await expect(defaultBadge(page, second)).toHaveCount(0);

  const makeDefault = async (name: string) => {
    const [moved] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/v1\/capacity-pools\/\d+\/default$/.test(r.url())),
      rowOperation(page, name, `Make default: ${name}`),
    ]);
    expect(moved.status(), await moved.text()).toBe(204);
  };

  // The second pool takes the badge; the original loses it (the registry has exactly one default).
  await makeDefault(second);
  await expect(page.getByText("Default capacity pool changed", { exact: true }).first()).toBeVisible();
  await expect(defaultBadge(page, second)).toBeVisible();
  await expect(defaultBadge(page, original.name)).toHaveCount(0);
  expect((await currentDefault()).id).not.toBe(original.id);

  // And back.
  await makeDefault(original.name);
  await expect(defaultBadge(page, original.name)).toBeVisible();
  await expect(defaultBadge(page, second)).toHaveCount(0);
  expect((await currentDefault()).id).toBe(original.id);
  restoreDefault = null;
});
