// Axe accessibility smoke, part 2 of 4 (see accessibility.spec.ts): the detail pages of one API-seeded fixture team and plan, the overlays (a registry editor modal) and the timeline views that
// read that fixture, then the open schedule proposal scans; light and dark.
// Owns: the fixture team and the fixture plan (a person, work stream, program and project with two milestones, one scheduled past the
// project's target end and one in the Unscheduled tray, plus a second project with one milestone linked as the fixture milestone's
// violated predecessor, plus a chain project of two back-to-back milestones whose second one drives the fixture milestone (the zero-slack
// links of the critical path) and a milestone of another team (its own team and project) that drives the first one back to back, so the fixture
// team's critical chain has a member of another team (the team page's ghost row); unique `e2e-axe-*` names), created and deleted via the API. The fixture team carries one capacity period with a
// WIP limit of 1 (deleted with the team), so its page shows the strip's overload and WIP marks. The open-schedule-proposal scans (the last describe)
// own their own team pair and plan (unique `e2e-axe-prop-*` names, all dated in 2042), created and deleted via the API.
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { apiAsAdmin, deleteViaApi, expect, expectScheme, login, rowOperation, type Scheme, test, uniqueText, updateRankingViaApi } from "./helpers";
import { scan } from "./accessibilityShared";
import { seedFixtureWorld, seedProposalWorld } from "./accessibilityWorld";

/**
 * Waits for a program's row on the Plan page, pins it from its row menu and waits for the pinned section (the menu is closed again by then): the scan then covers the
 * pinned section too - the same rows once more, every name wrapped "(pinned)", its own scroll region.
 */
async function pinProgram(page: Page, name: string): Promise<void> {
  await expect(page.locator(`tr[data-scope="tree"][data-kind="program"]`).filter({ hasText: name })).toBeVisible();
  await page.getByRole("button", { name: `Operations for ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: `Pin: ${name}` }).click();
  await expect(page.getByRole("region", { name: "Pinned rows of the plan" })).toBeVisible();
  await expect(page.getByRole("menuitem")).toHaveCount(0);
}

// The team page with the critical path ON (1.27): the fixture team's chain brings the other team's milestone in as a dimmed ghost row (its team link, "0 critical
// path", a read-only bar naming the chain it is on), the heavier critical arrows between rows, the Critical chain section and - opened - its table of critical arrows.
function registerTeamChainScan(scheme: Scheme, fixture: () => { teamId: number; teamName: string; ghostName: string }): void {
  const suffix = scheme === "dark" ? " in the dark scheme" : "";
  test(`/teams/:id with the critical chain on has no WCAG A/AA violations${suffix}`, async ({ page }) => {
    await login(page);
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), ["astrolabe.viewSettings.timeline.criticalPath", "true"]);
    const { teamId, teamName, ghostName } = fixture();
    await page.goto(`/teams/${teamId}`);
    await expect(page.getByRole("heading", { level: 2, name: teamName })).toBeVisible();
    const timeline = page.getByRole("grid", { name: "Team milestone timeline" });
    await expect(page.getByRole("button", { name: "Critical path", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(timeline.getByRole("columnheader", { name: "Slack" })).toBeVisible();
    await expect(timeline.getByRole("rowheader").filter({ hasText: new RegExp(`^${ghostName}`) })).toBeVisible();
    await expect(timeline.getByRole("img", { name: new RegExp(`^${ghostName}, .*on the critical chain of .*, read-only$`) })).toHaveAttribute("data-critical", "true");
    await expect(page.locator('[data-arrow][data-critical="true"]').first()).toBeAttached();
    await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toBeVisible();
    await page.getByRole("button", { name: "Show the critical arrows" }).click();
    await expect(page.getByRole("table", { name: "Critical arrows on this page" })).toBeVisible();
    await expectScheme(page, scheme);
    await scan(page);
  });
}

/** The Roadmap's two disclosure panels, open with their tables on screen: the flags (its table of severities) and, since 1.29, the dependency list (the violated fixture link). */
async function openRoadmapPanels(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Show the \d+ flags?$/ }).click();
  await expect(page.getByRole("table", { name: "Flags of the projects shown" })).toBeVisible();
  await page.getByRole("button", { name: "Show the dependency list", exact: true }).click();
  await expect(page.getByRole("table", { name: "Dependencies of the plan", exact: true })).toBeVisible();
}

test.describe("detail pages and overlays", () => {
  let api: APIRequestContext;
  let adminId: number;
  let teamId: number;
  let teamName: string;
  let programName: string;
  let otherProgramName: string;
  // The fixture's delete paths in CREATION order, each registered the moment its row exists (a failing beforeAll still cleans up what it made);
  // the afterAll deletes them in reverse, children first (a parent with active children answers 409).
  const fixturePaths: string[] = [];
  let projectId: number;
  let projectName: string;
  let linkedProjectId: number;
  let linkedProjectName: string;
  let fixtureProgramId: number;
  let ghostName: string; // the other team's milestone on the fixture team's critical chain (seedChain)
  let proposalTeamId: number; // the open-proposal world (seedProposalWorld), for the hovered-row scan
  let proposalTeamName: string;

  test.beforeAll(async () => {
    ({ api, userId: adminId } = await apiAsAdmin());
    ({
      teamId, teamName, programName, otherProgramName, projectId, projectName, linkedProjectId, linkedProjectName, fixtureProgramId, ghostName, proposalTeamId, proposalTeamName,
    } = await seedFixtureWorld(api, (path) => fixturePaths.push(path)));
  });
  test.afterAll(async () => {
    try {
      await deleteViaApi(fixturePaths.splice(0).reverse());
    } finally {
      await api?.dispose();
    }
  });

  const DETAIL_PAGES: { name: string; path: () => string; settled: (page: Page) => Locator }[] = [
    { name: "the team page", path: () => `/teams/${teamId}`, settled: (p) => p.getByRole("heading", { name: teamName }) },
    { name: "the edit-user page", path: () => `/users/${adminId}/edit`, settled: (p) => p.getByRole("heading", { name: "Edit user" }) },
    { name: "the user-features page", path: () => `/users/${adminId}/features`, settled: (p) => p.getByRole("heading", { name: "Feature flags" }) },
  ];
  for (const { name, path, settled } of DETAIL_PAGES) {
    test(`${name} has no WCAG A/AA violations`, async ({ page }) => {
      await login(page);
      await page.goto(path());
      await expect(settled(page)).toBeVisible();
      await scan(page);
    });
  }

  // The Plan page with a work stream, a program and a project rendered (the empty page is a subset), light and dark.
  function registerPlanScan(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/plan with a work stream, a program and a project has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto("/plan");
      await pinProgram(page, programName);
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerPlanScan("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerPlanScan("dark");
  });

  // The project view: the shared timeline grid (bars with handles, the window band, the orange drift badge, the weekend hatch), the
  // dependencies (a red arrow, a ghost row, the red conflicts badge, the Dependencies table with a violated row), and the tray, light and dark.
  function registerProjectViewScan(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/projects/:id with a scheduled milestone, the drift and the tray has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/projects/${projectId}`);
      await expect(page.getByRole("heading", { level: 2, name: projectName })).toBeVisible();
      await expect(page.getByRole("grid", { name: "Milestone timeline" })).toBeVisible();
      await expect(page.getByText("Ends 10 days after the target")).toBeVisible();
      await expect(page.getByText("1 conflict", { exact: true })).toBeVisible();
      await expect(page.getByRole("table", { name: "Dependencies of the project" }).getByRole("row")).toHaveCount(3); // the header, the violated link and the chain link
      await expect(page.locator('[data-arrow][data-violated="true"]')).toHaveCount(1);
      await expect(page.getByRole("link", { name: new RegExp(`in project ${linkedProjectName}$`) })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerProjectViewScan("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerProjectViewScan("dark");
  });

  // The project view with the critical-path toggle ON: the pressed toggle, the Slack column (a critical row, the ghost rows), the emphasised
  // bars and the three heavier arrows (the whole chain is drawn, 2.4.0), the gray "Critical path" badge, the Critical chain section with its table of critical
  // arrows (opened) and the Idle gaps section's closed disclosure, light and dark. The toggle is a browser setting, so the stored flag is set before the page loads.
  function registerCriticalPathScan(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/projects/:id with the critical path on has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), ["astrolabe.viewSettings.timeline.criticalPath", "true"]);
      await page.goto(`/projects/${projectId}`);
      await expect(page.getByRole("heading", { level: 2, name: projectName })).toBeVisible();
      await expect(page.getByRole("button", { name: "Critical path", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("grid", { name: "Milestone timeline" }).getByRole("columnheader", { name: "Slack" })).toBeVisible();
      await expect(page.locator('[data-arrow][data-critical="true"]')).toHaveCount(3); // c1 -> the fixture milestone, c0 -> c1 and the other team's milestone -> c0
      await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toBeVisible();
      await page.getByRole("button", { name: "Show the critical arrows" }).click();
      await expect(page.getByRole("table", { name: "Critical arrows on this page" })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerCriticalPathScan("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerCriticalPathScan("dark");
  });

  registerTeamChainScan("light", () => ({ teamId, teamName, ghostName }));
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerTeamChainScan("dark", () => ({ teamId, teamName, ghostName }));
  });

  // The team view: the sticky load strip with both marks (the overloaded column, the dashed WIP chip), the orange and red badges on the facts
  // line, the Capacity table (with its WIP limit), the EXPANDED weekly table with its status badges, the arrows, light and dark.
  function registerTeamViewScan(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/teams/:id with the weekly load strip, both warnings and the weekly table has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/teams/${teamId}`);
      await expect(page.getByRole("heading", { level: 2, name: teamName })).toBeVisible();
      await expect(page.getByRole("grid", { name: "Team milestone timeline" })).toBeVisible();
      const facts = page.getByRole("group", { name: "Team facts" });
      await expect(facts).toContainText(/weeks? overloaded/);
      await expect(facts).toContainText(/weeks? over WIP limit/);
      await expect(facts).toContainText("1 conflict");
      await expect(page.locator('[data-week][data-overloaded="true"]').first()).toBeAttached();
      await expect(page.locator('[data-week][data-wip-exceeded="true"]').first()).toBeAttached();
      await expect(page.getByRole("table", { name: "Capacity periods of the team" }).getByRole("row")).toHaveCount(2);
      await page.getByRole("button", { name: "Show the weekly figures" }).click();
      await expect(page.getByRole("table", { name: "Weekly load of the team" })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerTeamViewScan("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerTeamViewScan("dark");
  });

  // The hovered-row scans (registerHoveredRowScan, below) ride this fixture.
  const hoverFixture = (): HoverFixture => ({ projectId, teamId, teamName, proposalTeamId, proposalTeamName });
  registerHoveredRowScan("light", hoverFixture);
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerHoveredRowScan("dark", hoverFixture);
  });

  // The Roadmap timeline with the fixture project and the linked one in the ranked rows (row handles and menus, the drift flag icon, the
  // violated milestone link's bundle arrow) and the flag panel open, light and dark. The projects are ranked only for the scan and unranked
  // again, so the shared ranking is as the other specs expect it.
  function registerRoadmapScan(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/roadmap with a ranked project has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await updateRankingViaApi(api, (ranked) => [...ranked, projectId, linkedProjectId]);
      try {
        await login(page);
        // The program pick (a browser setting) narrows the page to the fixture program: a stack that holds more than 80 projects (the sample
        // plan) virtualises the grid, and the fixture rows - ranked last - would not be mounted.
        await page.evaluate(([key, value]) => localStorage.setItem(key, value), ["astrolabe.viewSettings.planning.programPick", JSON.stringify([fixtureProgramId])]);
        await page.goto("/roadmap");
        await expect(page.getByRole("link", { name: `Open project ${projectName}`, exact: true })).toBeVisible();
        await expect(page.getByRole("grid", { name: "Roadmap timeline" })).toBeVisible();
        await openRoadmapPanels(page);
        await expectScheme(page, scheme);
        await scan(page);
      } finally {
        await updateRankingViaApi(api, (ranked) => ranked.filter((id) => id !== projectId && id !== linkedProjectId));
      }
    });
  }
  registerRoadmapScan("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerRoadmapScan("dark");
  });

  // The Roadmap overview (1.29: the former Programs page, `?mode=overview`) with the fixture program opened (the chevron buttons with aria-expanded, a program's summary bar and roll-up count, the
  // project rows with their bars, the drift flag icon, the row menus and the bundle arrow between the two fixture projects), light and dark.
  function registerProgramsScan(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/roadmap overview with a program opened has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      // The program pick (a browser setting) narrows the page to the fixture program: a stack that holds the sample plan has hundreds of nodes
      // and an unfolded grid over 80 rows virtualises.
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), ["astrolabe.viewSettings.planning.programPick", JSON.stringify([fixtureProgramId])]);
      await page.goto("/roadmap?mode=overview");
      await expect(page.getByRole("grid", { name: "Programs timeline" })).toBeVisible();
      await page.getByRole("button", { name: `Program ${programName}`, exact: true }).click();
      await expect(page.getByRole("link", { name: `Open project ${projectName}`, exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: `Open project ${linkedProjectName}`, exact: true })).toBeVisible();
      await expect(page.locator('[data-arrow][data-violated="true"]')).toHaveCount(1);
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerProgramsScan("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerProgramsScan("dark");
  });

  test("the reset-password page has no WCAG A/AA violations", async ({ page }) => {
    await page.goto("/reset-password");
    await expect(page.getByRole("heading", { name: "Reset password" })).toBeVisible();
    await scan(page);
    // The emailed link's page (the form state of a well-formed token; nothing is submitted, so nothing is consumed).
    await page.goto(`/reset-password/confirm#token=${"a".repeat(43)}`);
    await expect(page.getByRole("button", { name: "Set new password" })).toBeVisible();
    await scan(page);
  });

  test("the not-found page has no WCAG A/AA violations", async ({ page }) => {
    await login(page);
    await page.goto(`/${uniqueText("nowhere")}`);
    await expect(page.getByRole("heading").first()).toBeVisible();
    await scan(page);
  });

  // Overlays are scanned scoped to the dialog: the page behind them is inert, and the dialog is
  // where a missing label, a broken focus trap or a contrast slip would hide from the page sweep.
  // `toBeVisible` passes mid-transition; axe measures contrast against the fade-in's partial
  // opacity, so the scan waits for the dialog to settle at full opacity.
  async function settledDialog(page: Page): Promise<Locator> {
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS("opacity", "1");
    return dialog;
  }

  test("a team editor modal has no WCAG A/AA violations", async ({ page }) => {
    await login(page);
    await page.goto("/teams");
    await page.getByRole("button", { name: "New team" }).click();
    const modal = await settledDialog(page);
    await expect(modal.getByRole("heading", { name: "New team" })).toBeVisible();
    await scan(page, '[role="dialog"]');
  });

  test("a milestone editor modal (team picker, estimate) has no WCAG A/AA violations", async ({ page }) => {
    await login(page);
    await page.goto(`/projects/${projectId}`);
    await page.getByRole("button", { name: "New milestone" }).click();
    const modal = await settledDialog(page);
    await expect(modal.getByRole("heading", { name: "New milestone" })).toBeVisible();
    await scan(page, '[role="dialog"]');
  });

  test("a dependency editor modal (successor, kind toggle, predecessor picker, type, lag) has no WCAG A/AA violations", async ({ page }) => {
    await login(page);
    await page.goto(`/projects/${projectId}`);
    await page.getByRole("button", { name: "Add dependency", exact: true }).click();
    const modal = await settledDialog(page);
    await expect(modal.getByRole("heading", { name: "Add dependency" })).toBeVisible();
    await scan(page, '[role="dialog"]');
    // The predecessor picker's open option list (the milestones of every project).
    await modal.getByRole("combobox", { name: "Predecessor" }).click();
    await expect(page.getByRole("option").first()).toBeVisible();
    await scan(page, '[role="listbox"]');
  });

  test("a capacity period modal (date, man-days, WIP limit) has no WCAG A/AA violations", async ({ page }) => {
    await login(page);
    await page.goto(`/teams/${teamId}`);
    await page.getByRole("button", { name: "Add period" }).click();
    const modal = await settledDialog(page);
    await expect(modal.getByRole("heading", { name: "Add a capacity period" })).toBeVisible();
    await scan(page, '[role="dialog"]');
  });

  test("a plan project editor modal (dates, fieldset, owner picker) has no WCAG A/AA violations", async ({ page }) => {
    await login(page);
    await page.goto("/plan");
    await page.getByRole("button", { name: `New project in ${programName}` }).click();
    const modal = await settledDialog(page);
    await expect(modal.getByRole("heading", { name: "New project" })).toBeVisible();
    await scan(page, '[role="dialog"]');
  });

  test("a plan move modal (grouped program select, open options) has no WCAG A/AA violations", async ({ page }) => {
    await login(page);
    await page.goto("/plan");
    await rowOperation(page, projectName, `Move ${projectName} to another program`);
    const modal = await settledDialog(page);
    await expect(modal.getByRole("heading", { name: "Move project" })).toBeVisible();
    await scan(page, '[role="dialog"]');
    await modal.getByRole("combobox", { name: "New program" }).click();
    await expect(page.getByRole("option", { name: otherProgramName })).toBeVisible();
    await scan(page, '[role="listbox"]');
  });
});

// The row under the pointer: Mantine's hover tint replaces the row background, and axe measures the computed styles, so the scan of a hovered
// row checks every ink of that row on the theme's tint (web/src/theme.test.ts chooses it). One row per table kind: the Users list (body and
// dimmed text), the project's Dependencies table (the violated row: a red badge, dimmed text), the team's expanded Weekly load table (an
// orange "Overloaded" verdict) and the Proposed schedule table of an open proposal (the checkbox column, the badges, the links column).
interface HoverFixture {
  projectId: number;
  teamId: number;
  teamName: string;
  proposalTeamId: number;
  proposalTeamName: string;
}

function registerHoveredRowScan(scheme: Scheme, fixture: () => HoverFixture): void {
  const suffix = scheme === "dark" ? " in the dark scheme" : "";
  test(`the hovered rows of the Users, Dependencies, Weekly load and Proposed schedule tables have no WCAG A/AA violations${suffix}`, async ({ page }) => {
    const { projectId, teamId, teamName, proposalTeamId, proposalTeamName } = fixture();
    await login(page);
    await page.goto("/users");
    const users = page.getByRole("table", { name: "Users", exact: true });
    const adminRow = users.getByRole("row").filter({ hasText: "admin@astrolabe.local" }); // a real data row, not a loading skeleton
    await expect(adminRow).toBeVisible();
    await adminRow.hover();
    await expectScheme(page, scheme);
    await scan(page);

    await page.goto(`/projects/${projectId}`);
    const dependencies = page.getByRole("table", { name: "Dependencies of the project" });
    await expect(dependencies.getByRole("row")).toHaveCount(3); // the header, the violated link and the chain link
    await dependencies.getByRole("row").nth(1).hover(); // violated links come first
    await scan(page);

    await page.goto(`/teams/${teamId}`);
    await expect(page.getByRole("heading", { level: 2, name: teamName })).toBeVisible();
    await page.getByRole("button", { name: "Show the weekly figures" }).click();
    const weekly = page.getByRole("table", { name: "Weekly load of the team" });
    const overloaded = weekly.getByRole("row").filter({ hasText: "Overloaded" }).first();
    await expect(overloaded).toBeVisible();
    await overloaded.hover();
    await scan(page);

    await page.goto(`/teams/${proposalTeamId}`);
    await expect(page.getByRole("heading", { level: 2, name: proposalTeamName })).toBeVisible();
    await page.getByRole("button", { name: "Propose schedule" }).click();
    const proposed = page.getByRole("table", { name: "Proposed schedule moves" });
    await expect(proposed.getByRole("row")).toHaveCount(3); // the header and the two moves
    // The row whose Links cell says "would violate" (the red ink of the table): the scan must hover THAT row.
    const violating = proposed.getByRole("row").filter({ hasText: "would violate" });
    await expect(violating).toHaveCount(1);
    await violating.hover();
    await expect(violating.getByText(/would violate/)).toBeVisible();
    await scan(page);
  });
}

// The team page with an OPEN schedule proposal (v0.8): the dashed proposal bars, the Proposed schedule section (the summary line, the table with its
// checkboxes and the select-all, the badges, the links column with a conflict and a resolved link, the Accept/Discard buttons), light and dark.
// Its own world, in 2042 (no other spec writes a holiday there; the page's range stretches to it, which is why it does not ride the fixture team):
// team T (the one proposed for) has its first capacity period on Monday 2042-01-06 (10 MD/week, WIP limit 2), `p1` 6 MD unscheduled and `p2` 2 MD
// at 2042-03-03..04; team X (fixed for the proposal) holds `w` 2042-01-12..13 and `x` 2042-03-10..11. Links `p1 -> w` and `x -> p2` (finish-to-start):
// p1 lands on 01-06..01-13 and ends after w starts (a link the proposal would violate), p2 waits for x and moves to 03-12..03-13 (a violated link it resolves).
// Owns: that team pair, a person, a work stream, a program, a project, four milestones and two links (unique `e2e-axe-prop-*` names), created and deleted via the API.
test.describe("an open schedule proposal", () => {
  let api: APIRequestContext;
  let teamId: number;
  let teamName: string;
  let programId: number;
  const paths: string[] = []; // delete paths in creation order, registered the moment each row exists; the afterAll deletes them in reverse

  test.beforeAll(async () => {
    ({ api } = await apiAsAdmin());
    ({ teamId, teamName, programId } = await seedProposalWorld(api, (path) => paths.push(path)));
  });
  test.afterAll(async () => {
    try {
      await deleteViaApi(paths.splice(0).reverse());
    } finally {
      await api?.dispose();
    }
  });

  function registerProposalScan(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/teams/:id with an open schedule proposal has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/teams/${teamId}`);
      await expect(page.getByRole("heading", { level: 2, name: teamName })).toBeVisible();
      await expect(page.getByRole("grid", { name: "Team milestone timeline" })).toBeVisible();
      await page.getByRole("button", { name: "Propose schedule" }).click();
      const table = page.getByRole("table", { name: "Proposed schedule moves" });
      await expect(table).toBeVisible();
      await expect(table.getByRole("row")).toHaveCount(3); // the header and the two moves
      await expect(table.getByRole("checkbox", { name: "Accept all" })).toBeChecked();
      await expect(page.locator('[data-tone="proposal"]')).toHaveCount(2);
      // The badges and the links column say it in words: one link the proposal would violate, one violated link it resolves.
      await expect(page.getByText("1 link would be violated")).toBeVisible();
      await expect(table.getByText("Conflict", { exact: true })).toBeVisible();
      await expect(table.getByText(/^resolves: link with /)).toBeVisible();
      await expect(page.getByRole("button", { name: "Accept selected (2)" })).toBeEnabled();
      await expect(page.getByRole("button", { name: "Discard" })).toBeEnabled();
      // The pointer still rests where the Propose button was, over the section: hover a table row on purpose, so the scan covers the row the
      // pointer sits on (the theme's hover tint once dropped the "would violate" red below AA).
      await table.getByRole("row").nth(1).hover();
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerProposalScan("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerProposalScan("dark");
  });

  // The Roadmap overview (1.33) narrowed to the world's program with an open cross-team proposal over its two teams (the administrator may accept both): the dashed
  // bars of the work stream and the program, the "Projects whose dates would move" table, the run's sections with their ticks, and Save / Accept / Propose again / Discard.
  function registerOverviewProposalScan(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/roadmap overview with an open schedule proposal has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/roadmap?mode=overview&programId=${programId}`);
      await expect(page.getByRole("grid", { name: "Programs timeline" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Propose schedule", exact: true })).toBeEnabled();
      await page.getByRole("button", { name: "Propose schedule", exact: true }).click();
      const heading = page.getByRole("heading", { level: 3, name: "Schedule proposal", exact: true });
      await expect(heading).toBeVisible();
      await expect(page.getByRole("table", { name: "Projects whose dates would move", exact: true })).toBeVisible();
      await expect(page.getByRole("table", { name: `Proposed moves of ${teamName}` })).toBeVisible();
      await expect(page.locator('[data-tone="proposal"]').first()).toBeVisible();
      await expect(page.getByRole("button", { name: /^Accept selected \(\d+\)$/ })).toBeEnabled();
      // The pointer still rests where Propose was: park it on the section heading so no row is hover-tinted.
      await heading.hover();
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerOverviewProposalScan("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerOverviewProposalScan("dark");
  });

  // Prioritization (1.39) narrowed to the same program with an open cross-team proposal: the project rows' dashed bars (no row handle, no rank or window item while it is open),
  // the section under the timeline (no Save), and its Accept / Propose again / Discard buttons.
  function registerPrioritizationProposalScan(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/roadmap Prioritization with an open schedule proposal has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/roadmap?mode=prioritization&programId=${programId}`);
      await expect(page.getByRole("grid", { name: "Roadmap timeline" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Propose schedule", exact: true })).toBeEnabled();
      await page.getByRole("button", { name: "Propose schedule", exact: true }).click();
      const heading = page.getByRole("heading", { level: 3, name: "Schedule proposal", exact: true });
      await expect(heading).toBeVisible();
      await expect(page.getByRole("table", { name: "Projects whose dates would move", exact: true })).toBeVisible();
      await expect(page.getByRole("table", { name: `Proposed moves of ${teamName}` })).toBeVisible();
      await expect(page.locator('[data-tone="proposal"]').first()).toBeVisible();
      await expect(page.getByRole("button", { name: /^Accept selected \(\d+\)$/ })).toBeEnabled();
      // The pointer still rests where Propose was: park it on the section heading so no row is hover-tinted.
      await heading.hover();
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerPrioritizationProposalScan("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerPrioritizationProposalScan("dark");
  });
});
