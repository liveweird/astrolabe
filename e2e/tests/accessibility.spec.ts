// Axe accessibility smoke, part 1 of 4 (the others: accessibility-detail, accessibility-integrations, accessibility-baselines; `accessibilityShared.ts` holds what they share). WCAG 2.0/2.1 A+AA scans over the
// login screen, the authenticated list and form pages, the open account menu and page description, the app shell at a phone width (the burger) and the person page; each in the light scheme and again in the dark one.
// Owns: nothing for the list, form and shell scans (read-only). The person page describe owns a person with a team they manage and a plan below them (unique `e2e-axe-person-*` names), created and deleted via the API.
import type { APIRequestContext, Page } from "@playwright/test";
import { accountMenu, ADMIN, apiAsAdmin, deleteViaApi, expect, expectScheme, login, type Scheme, test, uniqueText } from "./helpers";
import { createTracked, scan } from "./accessibilityShared";

test("login screen has no WCAG A/AA violations", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await scan(page);
});

// A page's data state: what the scan waits for between the heading and the scan, so it meets the page with its data (or its empty state)
// and not the shared loader. A body row of the page's own table is a data row or the empty-state row, after the loader.
type Settled = (page: Page) => Promise<void>;

/** A list page: a body row of the table named `name` (a data row, or the empty-state row once the loader is gone). */
function tableRow(name: string | RegExp): Settled {
  return async (page) => {
    await expect(page.getByRole("table", { name, exact: typeof name === "string" }).locator("tbody tr").first()).toBeVisible();
  };
}

/** The Home page has no loader: its two figure groups are in the DOM empty until the read answers. */
const homeFigures: Settled = async (page) => {
  for (const name of ["The plan in figures", "The roadmap in figures"]) {
    await expect(page.getByRole("group", { name, exact: true })).not.toBeEmpty();
  }
};

// One test per page keeps the report line-per-page. `settled` is the page's data state; a form or static page names none (the heading and
// the loader check are all there is to wait for).
const AUTHED_PAGES: { path: string; heading: string; settled?: Settled }[] = [
  { path: "/", heading: "Home", settled: homeFigures },
  // 1.29: the bare Projects page with its picker (nothing is remembered in a fresh browser): the empty state of a plan with projects or without.
  {
    path: "/projects",
    heading: "Projects",
    settled: async (page) => {
      await expect(page.getByText(/^(No project picked|No projects yet)$/)).toBeVisible();
    },
  },
  {
    path: "/teams",
    heading: "Teams",
    // 1.32 (Team load folded in): the table, or the sentence a plan without teams says.
    settled: async (page) => {
      await expect(page.getByRole("table", { name: "Teams", exact: true }).or(page.getByText("No teams yet", { exact: true }))).toBeVisible();
    },
  },
  {
    path: "/capacity-pools",
    heading: "Capacity pools",
    // The registry always holds its default pool, so the table is there (a read: only the capacity-pools specs touch pools other specs could see).
    settled: async (page) => {
      await expect(page.getByRole("table", { name: "Capacity pools", exact: true })).toBeVisible();
    },
  },
  { path: "/people", heading: "People", settled: tableRow("People") },
  {
    path: "/public-holidays",
    heading: "Public holidays",
    // The year's table, or the empty sentence (a year without a holiday shows no table at all).
    settled: async (page) => {
      await expect(page.getByRole("table", { name: /^Public holidays of \d{4}$/ }).or(page.getByText(/^There are no public holidays in \d{4}\./))).toBeVisible();
    },
  },
  { path: "/users", heading: "Users", settled: tableRow("Users") },
  { path: "/users/new", heading: "New user" },
  { path: "/feature-flags", heading: "Feature flags", settled: tableRow("Feature flags") },
  { path: "/change-password", heading: "Change password" },
  { path: "/changelog", heading: "Changelog" },
];

// The light pass keeps its original titles; the dark pass (Playwright's `colorScheme: "dark"`, which
// the app's `auto` default follows) repeats the set under a suffix, so a finding names its scheme.
function registerAuthedPageScans(scheme: Scheme): void {
  const suffix = scheme === "dark" ? " in the dark scheme" : "";
  for (const { path, heading, settled } of AUTHED_PAGES) {
    test(`${path} has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(path);
      // The page title is the first heading.
      await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
      await expectScheme(page, scheme);
      // The data state: no shared loader is left (every list page shows one while its first read runs), then the page's own settled marker.
      await expect(page.getByRole("status", { name: "Loading…", exact: true })).toHaveCount(0);
      await settled?.(page);
      await scan(page);
    });
  }
}
registerAuthedPageScans("light");
test.describe("dark scheme", () => {
  test.use({ colorScheme: "dark" });
  registerAuthedPageScans("dark");
  test("login screen has no WCAG A/AA violations in the dark scheme", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expectScheme(page, "dark");
    await scan(page);
  });
});

// The OPEN account menu: a portal'd `role="menu"` that exists only while open (like the row menus below), holding the identity block, the
// language items, the theme items, the Changelog link, the ADMIN telemetry toggle and the destructive Sign out; it opens with the focus on
// its first item (English). Escape closes it and gives the focus back to its trigger.
function registerAccountMenuScan(scheme: Scheme): void {
  const suffix = scheme === "dark" ? " in the dark scheme" : "";
  test(`the open account menu has no WCAG A/AA violations${suffix}`, async ({ page }) => {
    await login(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Home" }).first()).toBeVisible();
    await expectScheme(page, scheme);
    const trigger = accountMenu(page);
    await trigger.click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(menu).toHaveCSS("opacity", "1"); // axe measures contrast against the fade-in's partial opacity
    await expect(menu.getByRole("menuitem", { name: "English" })).toBeFocused();
    await expect(menu.getByText(ADMIN, { exact: true })).toBeVisible(); // the identity query has landed: no "—" placeholders in the scan
    await scan(page);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}
registerAccountMenuScan("light");
test.describe("dark scheme", () => {
  test.use({ colorScheme: "dark" });
  registerAccountMenuScan("dark");
});

// The OPEN page description: the header's info button ("About this page: <title>") opens a portal'd `role="dialog"` named by it, with the focus moved inside; it
// exists only while open (like the menus above). Escape closes it and gives the focus back to the button.
function registerPageInfoScan(scheme: Scheme): void {
  const suffix = scheme === "dark" ? " in the dark scheme" : "";
  test(`the open page description has no WCAG A/AA violations${suffix}`, async ({ page }) => {
    await login(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Home" }).first()).toBeVisible();
    await expectScheme(page, scheme);
    const button = page.getByRole("button", { name: "About this page: Home" });
    await button.click();
    const dialog = page.getByRole("dialog", { name: "About this page: Home" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS("opacity", "1"); // axe measures contrast against the fade-in's partial opacity
    await scan(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
  });
}
registerPageInfoScan("light");
test.describe("dark scheme", () => {
  test.use({ colorScheme: "dark" });
  registerPageInfoScan("dark");
});

// The app shell at a phone width (390x844): the desktop rail toggle gives way to the burger — the
// one control that opens the nav drawer — so the shell is scanned with it present, light and dark.
function registerMobileShellScan(scheme: Scheme): void {
  const suffix = scheme === "dark" ? " in the dark scheme" : "";
  test(`the app shell at a mobile width has no WCAG A/AA violations${suffix}`, async ({ page }) => {
    await login(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Home" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Toggle navigation" })).toBeVisible();
    await expectScheme(page, scheme);
    await scan(page);
  });
}
test.describe("mobile width", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  registerMobileShellScan("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerMobileShellScan("dark");
  });
});

interface PersonFixture {
  ownerId: number;
  ownerName: string;
  managedTeamName: string;
  streamName: string;
  programName: string;
  projectName: string;
}

/**
 * The person page (1.37), light and dark: the fixture person manages a team and owns a work stream, programs and projects, so every list has rows and links
 * (the lists, the team swatch, the links and the dimmed parent tail are scanned).
 */
function registerPersonScan(scheme: Scheme, fixture: () => PersonFixture): void {
  const suffix = scheme === "dark" ? " in the dark scheme" : "";
  test(`/people/:id with the team they manage and what they own has no WCAG A/AA violations${suffix}`, async ({ page }) => {
    const { ownerId, ownerName, managedTeamName, streamName, programName, projectName } = fixture();
    await login(page);
    await page.goto(`/people/${ownerId}`);
    await expect(page.getByRole("heading", { level: 2, name: ownerName })).toBeVisible();
    await expect(page.getByRole("list", { name: "Teams managed" }).getByRole("link", { name: `Open team ${managedTeamName}` })).toBeVisible();
    await expect(page.getByRole("list", { name: "Work streams owned" }).getByRole("link", { name: `Open work stream ${streamName}` })).toBeVisible();
    await expect(page.getByRole("list", { name: "Programs owned" }).getByRole("link", { name: `Open program ${programName}` })).toBeVisible();
    await expect(page.getByRole("list", { name: "Projects owned" }).getByRole("link", { name: `Open project ${projectName}` })).toBeVisible();
    await expectScheme(page, scheme);
    await scan(page);
  });
}


// The person page owns a tiny world of its own (unique `e2e-axe-person-*` names): one person who manages a team and owns a work stream, a program and a project,
// created and deleted via the API (children first).
test.describe("the person page", () => {
  let api: APIRequestContext;
  let world: PersonFixture;
  const paths: string[] = []; // delete paths in creation order, registered the moment each row exists; the afterAll deletes them in reverse

  test.beforeAll(async () => {
    ({ api } = await apiAsAdmin());
    const create = (path: string, data: object, tear: string) => createTracked(api, paths, path, data, tear);
    const ownerName = uniqueText("e2e-axe-person");
    const ownerId = await create("/api/v1/people", { name: ownerName }, "/api/v1/people");
    const managedTeamName = uniqueText("e2e-axe-person-team");
    await create("/api/v1/teams", { name: managedTeamName, managerPersonId: ownerId }, "/api/v1/teams");
    const streamName = uniqueText("e2e-axe-person-stream");
    const streamId = await create("/api/v1/work-streams", { name: streamName, ownerPersonId: ownerId, startDate: "2026-01-05" }, "/api/v1/work-streams");
    const programName = uniqueText("e2e-axe-person-program");
    const programId = await create(`/api/v1/work-streams/${streamId}/programs`, { name: programName, ownerPersonId: ownerId }, "/api/v1/programs");
    const projectName = uniqueText("e2e-axe-person-project");
    await create(`/api/v1/programs/${programId}/projects`, { name: projectName, ownerPersonId: ownerId }, "/api/v1/projects");
    world = { ownerId, ownerName, managedTeamName, streamName, programName, projectName };
  });
  test.afterAll(async () => {
    await deleteViaApi(paths.splice(0).reverse()).finally(() => api?.dispose());
  });

  registerPersonScan("light", () => world);
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerPersonScan("dark", () => world);
  });
});
