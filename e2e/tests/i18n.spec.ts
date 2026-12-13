import type { APIRequestContext } from "@playwright/test";
import { accountMenu, addDays, apiAsAdmin, createUserViaUi, deleteUserRow, deleteViaApi, expect, login, loginViaForm, signOut, test, uniqueText } from "./helpers";

// Registered in creation order; torn down in reverse (the project before its program before its stream before the team and the person).
const teardown: string[] = [];
test.afterEach(async () => {
  await deleteViaApi(teardown.splice(0).reverse());
});

async function seed(api: APIRequestContext, path: string, data: object, tear?: string): Promise<number> {
  const response = await api.post(path, { data });
  expect(response.status(), await response.text()).toBe(201);
  const id = ((await response.json()) as { id: number }).id;
  if (tear !== undefined) teardown.push(`${tear}/${id}`);
  return id;
}

/**
 * A team of its own (7.5 man-days a week from Monday 2027-04-05, ISO week 14) with ONE milestone of 1.5 man-days scheduled Monday to Friday of that week, so the team page's
 * weekly table has a week that reads "W14" (Polish "T14") and a load of 1.5 (Polish "1,5"); answers the team's id. Unique `e2e-i18n-*` names, removed in `afterEach`.
 */
async function seedTeamWithDecimalWeek(): Promise<number> {
  const { api } = await apiAsAdmin();
  try {
    const person = await seed(api, "/api/v1/people", { name: uniqueText("e2e-i18n-person") }, "/api/v1/people");
    const teamId = await seed(api, "/api/v1/teams", { name: uniqueText("e2e-i18n-team") }, "/api/v1/teams");
    await seed(api, `/api/v1/teams/${teamId}/capacity`, { effectiveFrom: "2027-04-05", mdPerWeek: 7.5 });
    const stream = await seed(api, "/api/v1/work-streams", { name: uniqueText("e2e-i18n-stream"), ownerPersonId: person, startDate: "2026-01-05" }, "/api/v1/work-streams");
    const program = await seed(api, `/api/v1/work-streams/${stream}/programs`, { name: uniqueText("e2e-i18n-program"), ownerPersonId: person }, "/api/v1/programs");
    const projectId = await seed(api, `/api/v1/programs/${program}/projects`, { name: uniqueText("e2e-i18n-project"), ownerPersonId: person }, "/api/v1/projects");
    const milestoneId = await seed(api, `/api/v1/projects/${projectId}/milestones`, { name: uniqueText("e2e-i18n-milestone"), teamId, estimateMd: 1.5 }, "/api/v1/milestones");
    const view = (await (await api.get(`/api/v1/views/project/${projectId}`)).json()) as { revision: number };
    const put = await api.put(`/api/v1/milestones/${milestoneId}/schedule`, { data: { expectedRevision: view.revision, startDate: "2027-04-05", endDate: addDays("2027-04-05", 4) } });
    expect(put.status(), await put.text()).toBe(200);
    return teamId;
  } finally {
    await api.dispose();
  }
}

// The ONE synced per-user language (V18): the header switcher saves it server-side, and a
// fresh device restores it at sign-in. Runs ENTIRELY on a throwaway user — seeded accounts
// must stay English, because every login applies the stored language to that session's UI
// and parallel specs assert English labels.
test("a language switch persists across reload and re-login on a fresh device", async ({ page }) => {
  const teamId = await seedTeamWithDecimalWeek();
  await login(page);
  const throwaway = await createUserViaUi(page, "E2E I18n");
  await signOut(page);

  // The throwaway signs in through the real form and switches to Polish in the account
  // menu — the UI follows and the choice saves server-side (the fire-and-forget PUT).
  await loginViaForm(page, throwaway.email, throwaway.password);
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith(`/api/v1/users/${throwaway.id}/language`) &&
        r.request().method() === "PUT" &&
        r.ok(),
    ),
    (async () => {
      await accountMenu(page).click();
      await page.getByRole("menuitem", { name: "Polski" }).click();
    })(),
  ]);
  await expect(page.getByRole("link", { name: "Strona główna" })).toBeVisible();

  // Survives a reload (the device caches the choice).
  await page.reload();
  await expect(page.getByRole("link", { name: "Strona główna" })).toBeVisible();

  // The tab title is localized too: a non-home page reads "<Polish page> · Astrolabe".
  await page.getByRole("link", { name: "Zespoły" }).click();
  await expect(page).toHaveTitle("Zespoły · Astrolabe");

  // Figures and week labels follow the language (2.7.0): the team page's weekly table names the week "T14" (tydzień, English "W14") and reads the 1.5 man-days of load with
  // a decimal comma. A holiday in the week would change the capacity, never the week or the load.
  await page.goto(`/teams/${teamId}`);
  await page.getByRole("button", { name: "Pokaż liczby tygodniowe", exact: true }).click();
  const week = page.getByRole("table", { name: "Obciążenie tygodniowe zespołu", exact: true }).getByRole("row").filter({ hasText: "T14 · 2027-04-05" });
  await expect(week).toHaveCount(1);
  await expect(week.getByRole("cell", { name: "1,5", exact: true })).toHaveCount(1);

  // The sync proof: wipe ALL device state and sign in afresh — the UI comes up Polish
  // purely from the server-stored value riding the login response.
  await page.evaluate(() => localStorage.clear());
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Email" }).fill(throwaway.email);
  await page.getByRole("textbox", { name: "Password" }).fill(throwaway.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("link", { name: "Strona główna" })).toBeVisible();

  // Signing back in as the (English-language) seed admin flips the UI back to English the
  // same way — the sync works in both directions. Cleanup: delete the throwaway user.
  await page.getByRole("button", { name: "Menu konta" }).click();
  await page.getByRole("menuitem", { name: "Wyloguj" }).click();
  await loginViaForm(page);
  await deleteUserRow(page, throwaway.name);
});
