// Axe accessibility smoke: WCAG 2.0/2.1 A+AA scans over the login screen, the authenticated list
// and form pages, the detail pages of one API-seeded fixture team, and the overlays (a registry
// editor modal) — where focus traps, aria-modal and labels actually live, and the app shell at a
// phone width (the burger); the page sets run in the light scheme and again in the dark one.
// Owns: the fixture team and the fixture plan (a person, work stream, program and project with two milestones, one scheduled past the
// project's target end and one in the Unscheduled tray, plus a second project with one milestone linked as the fixture milestone's
// violated predecessor, plus a chain project of two back-to-back milestones whose second one drives the fixture milestone (the zero-slack
// links of the critical path) and a milestone of another team (its own team and project) that drives the first one back to back, so the fixture
// team's critical chain has a member of another team (the team page's ghost row); unique `e2e-axe-*` names), created and deleted via the API. The fixture team carries one capacity period with a
// WIP limit of 1 (deleted with the team), so its page shows the strip's overload and WIP marks. The open-schedule-proposal scans (the last describe)
// own their own team pair and plan (unique `e2e-axe-prop-*` names, all dated in 2042), created and deleted via the API. The baseline scans (the very last
// describe) own a team, a plan and one baseline of their own (unique `e2e-axe-bl-*` names, dated in 2026), created and deleted via the API; the
// baseline is soft-deleted FIRST in the afterAll, so the stack holds none of it afterwards.
// The person page (the describe before the baselines) owns a person with a team they manage and a plan below them (unique `e2e-axe-person-*` names), created and deleted via the API.
// The Jira pages (the very last describe) own a team, a plan, a Jira connection scoped to the stub's `E2E` project and one binding of their own (unique
// `e2e-axe-jira-*` names, dated in 2044), created and deleted via the API; the connection is deleted FIRST in the afterAll (its binding goes with it).
// The connection is manual-only and refreshed once through the API in the beforeAll (one manual run: its status reads Current), and the Deviations scans
// that acknowledge the world's one item withdraw the acknowledgement again in a finally.
// The project outline describe (the very last) owns a world of its own (a team, a plan and one project with two milestones, a draft outline applied once and edited again; unique `e2e-axe-outline-*` names, no dates), created through the API in the beforeAll and deleted in its afterAll.
// The capacity pools describe owns two pools (`e2e-axe-pool-*`, created and deleted via the API; its own non-default pools, which any spec may create and delete; only the capacity-pools specs move the default) and a team, a plan and one milestone of their own, dated in 2026.
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import {
  accountMenu,
  ADMIN,
  apiAsAdmin,
  apiAsThrowawayAdmin,
  axeViolations,
  bindFlowTeamViaApi,
  deleteViaApi,
  expect,
  expectScheme,
  flowStub,
  login,
  openFilters,
  refreshFlowConnectionViaApi,
  refreshJiraConnectionViaApi,
  rowOperation,
  seedFlowConnection,
  type Scheme,
  test,
  testFlowConnectionViaApi,
  testJiraConnectionViaApi,
  type ThrowawayAdmin,
  uniqueText,
  updateRankingViaApi,
} from "./helpers";
import { type OutlineWorld, saveDraft, seedAppliedOutline, seedOutlineWorld } from "./outlineWorld";

// No waivers: the theme's text/dimmed/ink tokens are AA-tested in web/src/theme.test.ts, so
// the color-contrast rule runs for real here . Fix a
// finding at the token level — never by patching single elements.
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

async function scan(page: Page, include?: string): Promise<void> {
  // Keep the assert readable on failure: one line per violation with the offending nodes.
  expect(await axeViolations(page, include)).toEqual([]);
}

/**
 * A chain project of two milestones back to back (c0 2026-01-26..30, c1 2026-02-02..06) and finish-to-start links c0 -> c1 -> the fixture
 * milestone (which starts the next Monday): every link holds with no spare day, so the fixture project's critical path has a driving
 * neighbour (c1, a ghost row) and a member beyond it (c0, the Critical chain list) - the violated link of the fixture stays off the path.
 * Also (1.27) a milestone of ANOTHER team that drives c0 back to back, so the fixture team's critical chain has a member of another team: on the team
 * page with the critical path on it is a dimmed ghost row. Answers that milestone's name; `track` is told each delete path the moment the row exists
 * (a project's milestones and links go with it), so a failure further down still leaves the caller something to clean up.
 */
async function seedChain(
  api: APIRequestContext,
  fixture: { programId: number; personId: number; teamId: number; projectId: number; scheduledId: number },
  track: (deletePath: string) => void,
): Promise<string> {
  async function create(path: string, data: object): Promise<number> {
    const created = await api.post(path, { data });
    expect(created.status(), await created.text()).toBe(201);
    return ((await created.json()) as { id: number }).id;
  }
  const chainProjectId = await create(`/api/v1/programs/${fixture.programId}/projects`, { name: uniqueText("e2e-axe-chain"), ownerPersonId: fixture.personId });
  track(`/api/v1/projects/${chainProjectId}`);
  const chainStart = await create(`/api/v1/projects/${chainProjectId}/milestones`, { name: uniqueText("e2e-axe-chain-a"), teamId: fixture.teamId, estimateMd: 1 });
  const chainEnd = await create(`/api/v1/projects/${chainProjectId}/milestones`, { name: uniqueText("e2e-axe-chain-b"), teamId: fixture.teamId, estimateMd: 1 });
  for (const [id, startDate, endDate] of [[chainStart, "2026-01-26", "2026-01-30"], [chainEnd, "2026-02-02", "2026-02-06"]] as const) {
    const view = (await (await api.get(`/api/v1/views/project/${chainProjectId}`)).json()) as { revision: number };
    const placed = await api.put(`/api/v1/milestones/${id}/schedule`, { data: { expectedRevision: view.revision, startDate, endDate } });
    expect(placed.status(), await placed.text()).toBe(200);
  }
  await create(`/api/v1/projects/${chainProjectId}/dependencies`, { predecessor: { kind: "MILESTONE", id: chainStart }, successor: { kind: "MILESTONE", id: chainEnd }, type: "FS", lagDays: 0 });
  await create(`/api/v1/projects/${fixture.projectId}/dependencies`, { predecessor: { kind: "MILESTONE", id: chainEnd }, successor: { kind: "MILESTONE", id: fixture.scheduledId }, type: "FS", lagDays: 0 });
  // The other team's milestone g (2026-01-19..23, the Friday before c0's Monday) and its link g -> c0, no spare day: the team and its project are tracked
  // in creation order, so the delete runs the project first and the team after it.
  const ghostTeamId = await create("/api/v1/teams", { name: uniqueText("e2e-axe-ghost-team") });
  track(`/api/v1/teams/${ghostTeamId}`);
  const ghostProjectId = await create(`/api/v1/programs/${fixture.programId}/projects`, { name: uniqueText("e2e-axe-ghost-project"), ownerPersonId: fixture.personId });
  track(`/api/v1/projects/${ghostProjectId}`);
  const ghostName = uniqueText("e2e-axe-ghost");
  const ghostId = await create(`/api/v1/projects/${ghostProjectId}/milestones`, { name: ghostName, teamId: ghostTeamId, estimateMd: 1 });
  const ghostView = (await (await api.get(`/api/v1/views/project/${ghostProjectId}`)).json()) as { revision: number };
  const ghostPlaced = await api.put(`/api/v1/milestones/${ghostId}/schedule`, { data: { expectedRevision: ghostView.revision, startDate: "2026-01-19", endDate: "2026-01-23" } });
  expect(ghostPlaced.status(), await ghostPlaced.text()).toBe(200);
  await create(`/api/v1/projects/${chainProjectId}/dependencies`, { predecessor: { kind: "MILESTONE", id: ghostId }, successor: { kind: "MILESTONE", id: chainStart }, type: "FS", lagDays: 0 });
  return ghostName;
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
  { path: "/", heading: "Astrolabe", settled: homeFigures },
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
    await expect(page.getByRole("heading", { name: "Astrolabe" }).first()).toBeVisible();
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
    await expect(page.getByRole("heading", { name: "Astrolabe" }).first()).toBeVisible();
    await expectScheme(page, scheme);
    const button = page.getByRole("button", { name: "About this page: Astrolabe" });
    await button.click();
    const dialog = page.getByRole("dialog", { name: "About this page: Astrolabe" });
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
    await expect(page.getByRole("heading", { name: "Astrolabe" }).first()).toBeVisible();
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
  let streamName: string;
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

  /** POST a row; `tear` is its collection path when the row needs its own delete (a milestone, capacity period or link goes with its parent). */
  async function create(path: string, data: object, tear?: string): Promise<number> {
    const created = await api.post(path, { data });
    expect(created.status(), await created.text()).toBe(201);
    const id = (await created.json() as { id: number }).id;
    if (tear !== undefined) fixturePaths.push(`${tear}/${id}`);
    return id;
  }

  test.beforeAll(async () => {
    ({ api, userId: adminId } = await apiAsAdmin());
    teamName = uniqueText("e2e-axe-team");
    teamId = await create("/api/v1/teams", { name: teamName }, "/api/v1/teams");
    // A capacity period with a WIP limit of 1 (and a capacity far below the load): the team page's strip then carries both warnings
    // wherever the fixture milestones overlap (the team's two milestones below sit on the same days in March), and the team's
    // delete takes the period with it.
    await create(`/api/v1/teams/${teamId}/capacity`, { effectiveFrom: "2026-02-02", mdPerWeek: 0.5, wipLimit: 1 });
    // One of each plan level so the Plan page renders a work stream, a program and a project row.
    streamName = uniqueText("e2e-axe-stream");
    programName = uniqueText("e2e-axe-program");
    const personId = await create("/api/v1/people", { name: uniqueText("e2e-axe-owner") }, "/api/v1/people");
    const streamId = await create("/api/v1/work-streams", { name: streamName, ownerPersonId: personId, startDate: "2026-01-05" }, "/api/v1/work-streams");
    const programId = await create(`/api/v1/work-streams/${streamId}/programs`, { name: programName, ownerPersonId: personId }, "/api/v1/programs");
    fixtureProgramId = programId;
    // A second program, so the "Move to…" dialog has a target to offer.
    otherProgramName = uniqueText("e2e-axe-program-other");
    await create(`/api/v1/work-streams/${streamId}/programs`, { name: otherProgramName, ownerPersonId: personId }, "/api/v1/programs");
    projectName = uniqueText("e2e-axe-project");
    projectId = await create(`/api/v1/programs/${programId}/projects`, {
      name: projectName,
      ownerPersonId: personId,
      targetStart: "2026-02-02",
      targetEnd: "2026-03-31",
    }, "/api/v1/projects");
    // The project view's richest state: a scheduled bar (editable for the admin) running past the target end (the orange drift) and a tray row.
    const scheduledId = await create(`/api/v1/projects/${projectId}/milestones`, { name: uniqueText("e2e-axe-milestone"), teamId, estimateMd: 3 });
    await create(`/api/v1/projects/${projectId}/milestones`, { name: uniqueText("e2e-axe-tray"), teamId, estimateMd: 0.5 });
    const view = (await (await api.get(`/api/v1/views/project/${projectId}`)).json()) as { revision: number };
    const scheduled = await api.put(`/api/v1/milestones/${scheduledId}/schedule`, {
      data: { expectedRevision: view.revision, startDate: "2026-02-09", endDate: "2026-04-10" },
    });
    expect(scheduled.status(), await scheduled.text()).toBe(200);
    // A second project whose milestone ends AFTER the fixture milestone starts, and a finish-to-start link from it: the fixture project
    // then shows the dependencies in their richest state (a violated row, the red conflicts badge, a ghost row and a red arrow).
    linkedProjectName = uniqueText("e2e-axe-linked");
    linkedProjectId = await create(`/api/v1/programs/${programId}/projects`, { name: linkedProjectName, ownerPersonId: personId }, "/api/v1/projects");
    const linkedId = await create(`/api/v1/projects/${linkedProjectId}/milestones`, { name: uniqueText("e2e-axe-predecessor"), teamId, estimateMd: 1 });
    const linkedView = (await (await api.get(`/api/v1/views/project/${linkedProjectId}`)).json()) as { revision: number };
    const linkedScheduled = await api.put(`/api/v1/milestones/${linkedId}/schedule`, {
      data: { expectedRevision: linkedView.revision, startDate: "2026-03-02", endDate: "2026-03-06" },
    });
    expect(linkedScheduled.status(), await linkedScheduled.text()).toBe(200);
    await create(`/api/v1/projects/${projectId}/dependencies`, {
      predecessor: { kind: "MILESTONE", id: linkedId },
      successor: { kind: "MILESTONE", id: scheduledId },
      type: "FS",
      lagDays: 0,
    });
    ghostName = await seedChain(api, { programId, personId, teamId, projectId, scheduledId }, (path) => fixturePaths.push(path));
    ({ teamId: proposalTeamId, teamName: proposalTeamName } = await seedProposalWorld(api, (path) => fixturePaths.push(path)));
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

  // The project view with the critical-path toggle ON: the pressed toggle, the Slack column (a critical row, a ghost row's "—"), the emphasised
  // bars and the heavier arrow, the gray "Critical path" badge, the Critical chain table (the chain member beyond the neighbour) and the
  // Idle gaps section's closed disclosure, light and dark. The toggle is a browser setting, so the stored flag is set before the page loads.
  function registerCriticalPathScan(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/projects/:id with the critical path on has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), ["astrolabe.viewSettings.timeline.criticalPath", "true"]);
      await page.goto(`/projects/${projectId}`);
      await expect(page.getByRole("heading", { level: 2, name: projectName })).toBeVisible();
      await expect(page.getByRole("button", { name: "Critical path", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("grid", { name: "Milestone timeline" }).getByRole("columnheader", { name: "Slack" })).toBeVisible();
      await expect(page.locator('[data-arrow][data-critical="true"]')).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toBeVisible();
      await expect(page.getByRole("table", { name: "Critical chain members in other projects" })).toBeVisible();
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

/** The open-proposal world (below): both teams, the plan and the links; every delete path is handed to `track` the moment its row exists. */
async function seedProposalWorld(api: APIRequestContext, track: (deletePath: string) => void): Promise<{ teamId: number; teamName: string; programId: number }> {
  async function create(path: string, data: object, tear?: string): Promise<number> {
    const created = await api.post(path, { data });
    expect(created.status(), await created.text()).toBe(201);
    const id = ((await created.json()) as { id: number }).id;
    if (tear !== undefined) track(`${tear}/${id}`);
    return id;
  }

  async function schedule(milestoneId: number, ofTeamId: number, startDate: string, endDate: string): Promise<void> {
    const view = (await (await api.get(`/api/v1/views/team/${ofTeamId}`)).json()) as { revision: number };
    const written = await api.put(`/api/v1/milestones/${milestoneId}/schedule`, { data: { expectedRevision: view.revision, startDate, endDate } });
    expect(written.status(), await written.text()).toBe(200);
  }

  const teamName = uniqueText("e2e-axe-prop-team");
  const teamId = await create("/api/v1/teams", { name: teamName }, "/api/v1/teams");
  const otherTeamId = await create("/api/v1/teams", { name: uniqueText("e2e-axe-prop-other") }, "/api/v1/teams");
  await create(`/api/v1/teams/${teamId}/capacity`, { effectiveFrom: "2042-01-06", mdPerWeek: 10, wipLimit: 2 });
  const personId = await create("/api/v1/people", { name: uniqueText("e2e-axe-prop-owner") }, "/api/v1/people");
  const streamId = await create("/api/v1/work-streams", { name: uniqueText("e2e-axe-prop-stream"), ownerPersonId: personId, startDate: "2026-01-05" }, "/api/v1/work-streams");
  const programId = await create(`/api/v1/work-streams/${streamId}/programs`, { name: uniqueText("e2e-axe-prop-program"), ownerPersonId: personId }, "/api/v1/programs");
  const projectId = await create(`/api/v1/programs/${programId}/projects`, { name: uniqueText("e2e-axe-prop-project"), ownerPersonId: personId }, "/api/v1/projects");
  const milestone = (label: string, owningTeamId: number, estimateMd: number) =>
    create(`/api/v1/projects/${projectId}/milestones`, { name: uniqueText(`e2e-axe-prop-${label}`), teamId: owningTeamId, estimateMd });
  const p1 = await milestone("p1", teamId, 6);
  const p2 = await milestone("p2", teamId, 2);
  const w = await milestone("w", otherTeamId, 1);
  const x = await milestone("x", otherTeamId, 1);
  await schedule(p2, teamId, "2042-03-03", "2042-03-04");
  await schedule(w, otherTeamId, "2042-01-12", "2042-01-13");
  await schedule(x, otherTeamId, "2042-03-10", "2042-03-11");
  for (const [from, to] of [[p1, w], [x, p2]]) {
    await create(`/api/v1/projects/${projectId}/dependencies`, {
      predecessor: { kind: "MILESTONE", id: from },
      successor: { kind: "MILESTONE", id: to },
      type: "FS",
      lagDays: 0,
    });
  }
  return { teamId, teamName, programId };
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

/** POST a row as the admin and register its delete path (`tear` + id) in `paths`, in creation order. */
async function createTracked(api: APIRequestContext, paths: string[], path: string, data: object, tear: string): Promise<number> {
  const created = await api.post(path, { data });
  expect(created.status(), await created.text()).toBe(201);
  const id = ((await created.json()) as { id: number }).id;
  paths.push(`${tear}/${id}`);
  return id;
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

// The baselines (v0.9): the registry with a row, the comparison page and the team page with a baseline picked. One world of its own (the plan is
// copied whole, so the baseline is taken AFTER the world exists, and then the plan moves under it): team T with `s1` 2026-02-02..06 (moves a week
// later: the orange "Later" badge and a +5 figure), `s2` 2026-02-09..13 (is unscheduled afterwards: an appended "unscheduled since the baseline" row
// with its shadow bar only), `s4` 2026-02-16..20 (is deleted: an appended "(removed)" row), and `s3` 2026-02-23..27 created after it ("New"). Three
// shadow bars (`s1`'s own, the two appended rows'), the Movement table open. The pick is a browser setting, set in the test's own browser context.
// Owns: that world (a team, a person, a work stream, a program, a project and four milestones; unique `e2e-axe-bl-*` names) and one baseline
// (`e2e-axe-bl-*`, taken in the beforeAll, soft-deleted first in the afterAll; baselines are shared state, so nothing here counts rows).
test.describe("a baseline on the plan", () => {
  let api: APIRequestContext;
  let teamId: number;
  let teamName: string;
  let projectName: string;
  let projectId: number;
  let programId: number;
  let baselineId: number;
  let baselineName: string;
  let scheduledName: string;
  let removedName: string;
  const paths: string[] = []; // delete paths in creation order (the baseline last); the afterAll deletes them in reverse

  async function create(path: string, data: object, tear?: string): Promise<number> {
    const created = await api.post(path, { data });
    expect(created.status(), await created.text()).toBe(201);
    const id = ((await created.json()) as { id: number }).id;
    if (tear !== undefined) paths.push(`${tear}/${id}`);
    return id;
  }

  async function place(milestoneId: number, startDate: string | null, endDate: string | null): Promise<void> {
    const view = (await (await api.get(`/api/v1/views/team/${teamId}`)).json()) as { revision: number };
    const written = await api.put(`/api/v1/milestones/${milestoneId}/schedule`, { data: { expectedRevision: view.revision, startDate, endDate } });
    expect(written.status(), await written.text()).toBe(200);
  }

  test.beforeAll(async () => {
    ({ api } = await apiAsAdmin());
    teamName = uniqueText("e2e-axe-bl-team");
    teamId = await create("/api/v1/teams", { name: teamName }, "/api/v1/teams");
    const personId = await create("/api/v1/people", { name: uniqueText("e2e-axe-bl-owner") }, "/api/v1/people");
    const streamId = await create("/api/v1/work-streams", { name: uniqueText("e2e-axe-bl-stream"), ownerPersonId: personId, startDate: "2026-01-05" }, "/api/v1/work-streams");
    programId = await create(`/api/v1/work-streams/${streamId}/programs`, { name: uniqueText("e2e-axe-bl-program"), ownerPersonId: personId }, "/api/v1/programs");
    projectName = uniqueText("e2e-axe-bl-project");
    projectId = await create(`/api/v1/programs/${programId}/projects`, { name: projectName, ownerPersonId: personId }, "/api/v1/projects");
    const milestone = (label: string, estimateMd: number) => {
      const name = uniqueText(`e2e-axe-bl-${label}`);
      return create(`/api/v1/projects/${projectId}/milestones`, { name, teamId, estimateMd }).then((id) => ({ id, name }));
    };
    const s1 = await milestone("s1", 3);
    const s2 = await milestone("s2", 2);
    const s4 = await milestone("s4", 1);
    scheduledName = s1.name;
    removedName = s4.name;
    await place(s1.id, "2026-02-02", "2026-02-06");
    await place(s2.id, "2026-02-09", "2026-02-13");
    await place(s4.id, "2026-02-16", "2026-02-20");
    baselineName = uniqueText("e2e-axe-bl-baseline");
    baselineId = await create("/api/v1/baselines", { name: baselineName }, "/api/v1/baselines");
    // The plan moves under the baseline.
    await place(s1.id, "2026-02-09", "2026-02-13");
    await place(s2.id, null, null);
    expect((await api.delete(`/api/v1/milestones/${s4.id}`)).status()).toBe(204);
    const s3 = await milestone("s3", 2);
    await place(s3.id, "2026-02-23", "2026-02-27");
  });
  test.afterAll(async () => {
    try {
      await deleteViaApi(paths.splice(0).reverse());
    } finally {
      await api?.dispose();
    }
  });

  function registerBaselineScans(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    test(`/baselines with a row has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto("/baselines");
      await expect(page.getByRole("heading", { level: 2, name: "Baselines" })).toBeVisible();
      await expect(page.getByRole("link", { name: `Compare ${baselineName} with the plan` })).toBeVisible();
      await expect(page.getByRole("button", { name: "Take baseline", exact: true })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`/baselines/:id has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/baselines/${baselineId}`);
      await expect(page.getByRole("heading", { level: 2, name: baselineName })).toBeVisible();
      // The project filter narrows the table to the fixture project (the stack may hold other specs' rows or the sample plan).
      await page.getByLabel("Project", { exact: true }).fill(projectName);
      const projectRow = page.getByRole("row").filter({ has: page.getByRole("link", { name: `Open project ${projectName}` }) });
      await expect(projectRow).toBeVisible();
      await expect(projectRow).toContainText("Later");
      await expect(page.getByRole("row").filter({ hasText: removedName }).getByText("Removed", { exact: true })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`/teams/:id with a baseline picked has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      // The pick (a browser setting) is stored before the page loads, as the picker would have stored it.
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), ["astrolabe.viewSettings.timeline.baseline", String(baselineId)]);
      await page.goto(`/teams/${teamId}`);
      await expect(page.getByRole("heading", { level: 2, name: teamName })).toBeVisible();
      await expect(page.getByRole("grid", { name: "Team milestone timeline" })).toBeVisible();
      await expect(page.getByLabel("Baseline", { exact: true })).toHaveValue(new RegExp(baselineName));
      // The shadow bars: the moved milestone's own, and the two appended rows' (unscheduled and removed since the baseline).
      await expect(page.locator('[data-tone="baseline"]')).toHaveCount(3);
      await expect(page.getByText("(unscheduled since the baseline)")).toBeVisible();
      await expect(page.getByText("(removed)")).toBeVisible();
      await page.getByRole("button", { name: "Show the movement" }).click();
      const movement = page.getByRole("table", { name: "Movement since the baseline" });
      await expect(movement.getByRole("row").filter({ hasText: scheduledName }).getByText("Later", { exact: true })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });

    // The pick (a browser setting) is stored before the page loads, as the picker would have stored it; the program pick narrows a stack that
    // holds the sample plan (more than 80 projects virtualise the grid) to the fixture program.
    const pickBaselineAndProgram = async (page: Page): Promise<void> => {
      await page.evaluate(
        ([baselineKey, baseline, programKey, program]) => {
          localStorage.setItem(baselineKey, baseline);
          localStorage.setItem(programKey, program);
        },
        ["astrolabe.viewSettings.timeline.baseline", String(baselineId), "astrolabe.viewSettings.planning.programPick", JSON.stringify([programId])],
      );
    };

    test(`/roadmap with a baseline picked has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await pickBaselineAndProgram(page);
      await page.goto("/roadmap");
      await expect(page.getByRole("grid", { name: "Roadmap timeline" })).toBeVisible();
      await expect(page.getByRole("link", { name: `Open project ${projectName}`, exact: true })).toBeVisible();
      await expect(page.getByLabel("Baseline", { exact: true })).toHaveValue(new RegExp(baselineName));
      await expect(page.locator('[data-tone="baseline"]').first()).toBeAttached();
      await expect(page.getByRole("note").first()).toBeVisible(); // the totals line
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`/roadmap overview with a baseline picked has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await pickBaselineAndProgram(page);
      await page.goto("/roadmap?mode=overview");
      await expect(page.getByRole("grid", { name: "Programs timeline" })).toBeVisible();
      await page.getByRole("button", { name: /^Program e2e-axe-bl-program/ }).click();
      await expect(page.getByRole("link", { name: `Open project ${projectName}`, exact: true })).toBeVisible();
      await expect(page.getByLabel("Baseline", { exact: true })).toHaveValue(new RegExp(baselineName));
      await expect(page.locator('[data-tone="baseline"]').first()).toBeAttached();
      await expect(page.getByRole("note").first()).toBeVisible(); // the totals line
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`/projects/:id with a baseline picked has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await pickBaselineAndProgram(page);
      await page.goto(`/projects/${projectId}`);
      await expect(page.getByRole("heading", { level: 2, name: projectName })).toBeVisible();
      await expect(page.getByRole("grid", { name: "Milestone timeline" })).toBeVisible();
      await expect(page.getByLabel("Baseline", { exact: true })).toHaveValue(new RegExp(baselineName));
      await expect(page.locator('[data-tone="baseline"]').first()).toBeAttached();
      await expect(page.getByRole("heading", { level: 3, name: `Movement vs baseline ${baselineName}` })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });

    // The OPEN row menus: a Mantine menu dropdown is a portal'd `role="menu"`, only in the DOM while open, so a page scan with the menus closed
    // never saw it. The Teams list (the fixture team), the Baselines list (the fixture baseline) and the roadmap timeline (the fixture project's
    // row, ranked for the scan and unranked again). One menu at a time: Escape closes it, returns the focus to its kebab, and the next one opens after it has left the DOM.
    test(`the open row menus of the Teams list, the Baselines list and the roadmap timeline have no WCAG A/AA violations${suffix}`, async ({ page }) => {
      async function scanOpenMenu(name: string): Promise<void> {
        const kebab = page.getByRole("button", { name: `Operations for ${name}`, exact: true });
        await kebab.click();
        const menu = page.getByRole("menu");
        await expect(menu).toBeVisible();
        await expect(menu).toHaveCSS("opacity", "1"); // axe measures contrast against the fade-in's partial opacity
        await scan(page);
        await page.keyboard.press("Escape");
        await expect(menu).toHaveCount(0);
        await expect(kebab).toBeFocused(); // Escape gives the focus back to the kebab that opened the menu (it once ended on `body`)
      }
      await updateRankingViaApi(api, (ranked) => [...ranked, projectId]);
      try {
        await login(page);
        await page.goto("/teams");
        await expect(page.getByRole("heading", { level: 2, name: "Teams" })).toBeVisible();
        await openFilters(page);
        await page.getByLabel("Name", { exact: true }).fill(teamName); // the filter narrows a stack of many rows to the fixture
        await expect(page.getByRole("table", { name: "Teams", exact: true }).getByRole("link", { name: `Open team ${teamName}` })).toBeVisible();
        await expectScheme(page, scheme);
        await scanOpenMenu(teamName);

        await page.goto("/baselines");
        await expect(page.getByRole("link", { name: `Compare ${baselineName} with the plan` })).toBeVisible();
        await scanOpenMenu(baselineName);

        await page.evaluate(([key, value]) => localStorage.setItem(key, value), ["astrolabe.viewSettings.planning.programPick", JSON.stringify([programId])]);
        await page.goto("/roadmap");
        await expect(page.getByRole("grid", { name: "Roadmap timeline" })).toBeVisible();
        await expect(page.getByRole("link", { name: `Open project ${projectName}`, exact: true })).toBeVisible();
        await scanOpenMenu(projectName);
      } finally {
        await updateRankingViaApi(api, (ranked) => ranked.filter((id) => id !== projectId));
      }
    });
  }
  registerBaselineScans("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerBaselineScans("dark");
  });
});

// The Jira sync's pages (v1.1), in 2044: the connections registry with a row, a connection's page with every section filled (the facts and the runs
// table, the discovery report, the mapping form and Peek, the Links table with a row), the Deviations page with a deviating row, the connection editor
// modal (new and edit) and the bind dialog. One world of its own: a connection scoped to the stub's `E2E` project (tested once, in the beforeAll: Test
// connection and Peek share a per-IP bucket (10 a minute by default, 30 on the e2e stacks) with the Jira spec, so no scan calls either) and a milestone linked to the stub's E2E-4 (which
// exists in both of the stub's scenario states, so nothing here depends on `jira-sync.spec.ts`'s flips or rows) that ends three working days after
// Jira's end: the orange warning row. The scans never press Test connection or Peek; `jira-sync.spec.ts` axe-scans the result tables.
// Owns: that connection (a unique throwaway site), its binding, and a person, a team, a work stream, a program, a project and one milestone (unique
// `e2e-axe-jira-*` names, dated in 2044), created and deleted via the API in the beforeAll/afterAll (the connection first: its binding goes with it).
test.describe("the Jira pages", () => {
  let api: APIRequestContext;
  let runner: ThrowawayAdmin; // asks for the block's one run: a run rides a per-user bucket, so the block asks as its own administrator
  let connectionId: number;
  let connectionName: string;
  let programId: number;
  let projectId: number;
  let projectName: string;
  let milestoneName: string;
  let bindingId: number;
  const paths: string[] = []; // delete paths in creation order (the connection last); the afterAll deletes them in reverse

  const create = (path: string, data: object, tear: string) => createTracked(api, paths, path, data, tear);

  test.beforeAll(async () => {
    test.setTimeout(180_000); // the Test connection call may wait a 429 out (one minute)
    runner = await apiAsThrowawayAdmin("e2e-axe-jira-runner");
    ({ api } = await apiAsAdmin());
    const teamId = await create("/api/v1/teams", { name: uniqueText("e2e-axe-jira-team") }, "/api/v1/teams");
    const personId = await create("/api/v1/people", { name: uniqueText("e2e-axe-jira-owner") }, "/api/v1/people");
    const streamId = await create("/api/v1/work-streams", { name: uniqueText("e2e-axe-jira-stream"), ownerPersonId: personId, startDate: "2044-01-04" }, "/api/v1/work-streams");
    programId = await create(`/api/v1/work-streams/${streamId}/programs`, { name: uniqueText("e2e-axe-jira-program"), ownerPersonId: personId }, "/api/v1/programs");
    projectName = uniqueText("e2e-axe-jira-project");
    projectId = await create(`/api/v1/programs/${programId}/projects`, { name: projectName, ownerPersonId: personId }, "/api/v1/projects");
    milestoneName = uniqueText("e2e-axe-jira-milestone");
    const milestoneId = await create(`/api/v1/projects/${projectId}/milestones`, { name: milestoneName, teamId, estimateMd: 3 }, "/api/v1/milestones");
    const view = (await (await api.get(`/api/v1/views/team/${teamId}`)).json()) as { revision: number };
    const placed = await api.put(`/api/v1/milestones/${milestoneId}/schedule`, { data: { expectedRevision: view.revision, startDate: "2044-01-04", endDate: "2044-01-13" } });
    expect(placed.status(), await placed.text()).toBe(200);
    connectionName = uniqueText("e2e-axe-jira-connection");
    const site = `https://stub-e2eaxejira${uniqueText("s").replace(/[^a-z0-9]/g, "")}.atlassian.net`;
    connectionId = await create(
      "/api/v1/integrations/jira/connections",
      { name: connectionName, siteUrl: site, email: "e2e-axe-jira@astrolabe.local", apiToken: "e2e-axe-jira-token", authScheme: "BASIC", projectKeys: ["E2E"], enabled: true, pollIntervalMinutes: null },
      "/api/v1/integrations/jira/connections",
    );
    await testJiraConnectionViaApi(api, connectionId);
    const bound = await api.post("/api/v1/integrations/jira/bindings", { data: { connectionId, level: "MILESTONE", nodeId: milestoneId, issueKey: "E2E-4" } });
    expect(bound.status(), await bound.text()).toBe(201);
    bindingId = ((await bound.json()) as { id: number }).id;
    // One manual run, awaited: the connection page, the Deviations page's "Data from Jira" and the telemetry panel then show the status Current.
    await refreshJiraConnectionViaApi(runner.api, connectionId);
  });
  test.afterAll(async () => {
    try {
      await deleteViaApi(paths.splice(0).reverse());
    } finally {
      try {
        await api?.dispose();
      } finally {
        await runner?.dispose();
      }
    }
  });

  function registerJiraScans(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";
    const openRegistry = async (page: Page): Promise<void> => {
      await login(page);
      await page.goto("/integrations/jira");
      await expect(page.getByRole("heading", { level: 2, name: "Jira connections" })).toBeVisible();
      await expect(page.getByRole("link", { name: `Open connection ${connectionName}` })).toBeVisible();
      await expectScheme(page, scheme);
    };
    const openConnection = async (page: Page): Promise<void> => {
      await login(page);
      await page.goto(`/integrations/jira/${connectionId}`);
      await expect(page.getByRole("heading", { level: 2, name: connectionName })).toBeVisible();
      // Every section, filled: the facts and runs, the discovery report with the mapping form and Peek, the Links table with the fixture's row.
      await expect(page.getByRole("heading", { level: 3, name: "Connection" })).toBeVisible();
      await expect(page.getByRole("table", { name: "Recent runs" })).toBeVisible();
      // The status facts, filled by the one manual run: the Current badge, a last success, the polling line.
      const facts = page.getByRole("table", { name: "Connection facts" });
      await expect(facts.getByText("Current", { exact: true })).toBeVisible();
      await expect(facts).toContainText("Manual only");
      await expect(page.getByRole("table", { name: "Recent runs" }).getByText("Succeeded", { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { level: 3, name: "Mapping" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 4, name: "Discovery report" })).toBeVisible();
      await expect(page.getByRole("form", { name: "Field mapping" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 4, name: "Peek at an issue" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 3, name: "Links to plan items" })).toBeVisible();
      await expect(page.getByRole("table", { name: "Links to plan items" }).getByRole("row").filter({ hasText: milestoneName })).toBeVisible();
      await expectScheme(page, scheme);
    };

    test(`/integrations/jira has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await openRegistry(page);
      await scan(page);
    });

    test(`/integrations/jira/:id has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await openConnection(page);
      await scan(page);
    });

    test(`/deviations has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/deviations?projectId=${projectId}`);
      await expect(page.getByRole("heading", { level: 2, name: "Deviations" })).toBeVisible();
      const row = page.getByRole("table", { name: "Differences between the plan and Jira" }).getByRole("row").filter({ hasText: milestoneName });
      await expect(row).toContainText("Ends 3 working days later than Jira");
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`the Jira connection editor modal has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await openRegistry(page);
      await page.getByRole("button", { name: "New connection" }).click();
      await expect(page.getByRole("dialog", { name: "New Jira connection" })).toBeVisible();
      await scan(page, '[role="dialog"]');
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // The edit variant: the site read-only, the token field's "a token is stored" hint.
      await rowOperation(page, connectionName, `Edit ${connectionName}`);
      await expect(page.getByRole("dialog", { name: "Edit Jira connection" })).toBeVisible();
      await expect(page.getByText("A token is stored. Leave blank to keep the current token")).toBeVisible();
      await scan(page, '[role="dialog"]');
    });

    test(`the Jira bind dialog has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await openConnection(page);
      await page.getByRole("button", { name: "Link a node…" }).click();
      const dialog = page.getByRole("dialog", { name: "Link to Jira" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("combobox", { name: "Jira connection" })).toHaveValue(connectionName);
      await expect(dialog.getByRole("textbox", { name: "Jira issue key" })).toBeVisible();
      await scan(page, '[role="dialog"]');
    });

    test(`the Jira connection editor's Polling controls have no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await openConnection(page);
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Edit Jira connection" });
      await expect(dialog).toBeVisible();
      const interval = dialog.getByRole("textbox", { name: "Polling interval (minutes)" });
      const manualOnly = dialog.getByRole("checkbox", { name: "Manual only (no polling)" });
      // The saved state: manual only, so the number is disabled (a disabled control is exempt from the contrast rule, its label is not).
      await expect(manualOnly).toBeChecked();
      await expect(interval).toBeDisabled();
      await scan(page, '[role="dialog"]');
      // The number enabled, with the rule's refusal under it (the red error text on the dialog's surface).
      await manualOnly.uncheck();
      await interval.fill("3");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByText(/from 5 to 1440/)).toBeVisible();
      await expect(dialog).toBeVisible();
      await scan(page, '[role="dialog"]');
    });

    test(`/projects/:id with the Flags column and a Jira bar has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/projects/${projectId}`);
      await expect(page.getByRole("heading", { level: 2, name: projectName })).toBeVisible();
      await expect(page.getByRole("grid", { name: "Milestone timeline" })).toBeVisible();
      await expect(page.getByRole("columnheader", { name: "Flags" })).toBeVisible();
      await expect(page.getByRole("link", { name: "E2E-4 (opens in Jira)" })).toBeVisible();
      await expect(page.locator('[data-flags][title*="Jira E2E-4"]')).toHaveCount(1);
      await expect(page.getByRole("button", { name: "Jira dates" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator('[data-tone="jira"]').first()).toBeAttached();
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`/roadmap with a Jira entry in the open flag panel has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), ["astrolabe.viewSettings.planning.programPick", JSON.stringify([programId])]);
      await page.goto("/roadmap");
      await expect(page.getByRole("grid", { name: "Roadmap timeline" })).toBeVisible();
      await expect(page.getByRole("link", { name: `Open project ${projectName}`, exact: true })).toBeVisible();
      await page.getByRole("button", { name: /^Show the \d+ flags?$/ }).click();
      await expect(page.getByRole("table", { name: "Flags of the projects shown" })).toContainText("1 milestone deviates from Jira");
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`/deviations with the Acknowledge button and the status badges has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/deviations?projectId=${projectId}&all=false`);
      await expect(page.getByRole("heading", { level: 2, name: "Deviations" })).toBeVisible();
      const row = page.getByRole("table", { name: "Differences between the plan and Jira" }).getByRole("row").filter({ hasText: milestoneName });
      // Per line (1.12): the milestone ends later than Jira's (End) and is named differently (Renamed), so each line has its button and the head offers the batch one.
      await expect(row.getByRole("button", { name: "Acknowledge E2E-4: End", exact: true })).toBeVisible();
      await expect(row.getByRole("button", { name: "Acknowledge E2E-4: Renamed", exact: true })).toBeVisible();
      await expect(row.getByRole("button", { name: "Acknowledge all (2) open deviations of E2E-4", exact: true })).toBeVisible();
      // The run-state badge of "Data from Jira" (the one manual run succeeded) and the totals badges.
      // Scoped to the fixture connection's row: the table lists EVERY Jira connection, and parallel specs' connections carry "Succeeded" badges too.
      await expect(page.getByRole("table", { name: "Data from Jira" }).getByRole("row").filter({ hasText: connectionName }).getByText("Succeeded", { exact: true })).toBeVisible();
      await openFilters(page);
      await expect(page.getByRole("combobox", { name: "Status" })).toHaveValue("Open");
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`/deviations with an acknowledged item has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      try {
        await page.goto(`/deviations?projectId=${projectId}&all=false`);
        const table = page.getByRole("table", { name: "Differences between the plan and Jira" });
        await table.getByRole("row").filter({ hasText: milestoneName }).getByRole("button", { name: "Acknowledge all (2) open deviations of E2E-4", exact: true }).click();
        await expect(table.getByRole("row").filter({ hasText: milestoneName })).toHaveCount(0);
        await page.goto(`/deviations?projectId=${projectId}&acknowledged=true`);
        const row = table.getByRole("row").filter({ hasText: milestoneName });
        await expect(row).toContainText("Acknowledged by");
        await expect(row.getByRole("button", { name: "Unacknowledge E2E-4: End", exact: true })).toBeVisible();
        await expect(row.getByRole("button", { name: "Withdraw all (2) acknowledged deviations of E2E-4", exact: true })).toBeVisible();
        await openFilters(page);
        await expect(page.getByRole("combobox", { name: "Status" })).toHaveValue("Acknowledged");
        await expectScheme(page, scheme);
        await scan(page);
      } finally {
        // Withdraw it whatever happened, so the other scans meet the item open (a 404 = it was never acknowledged).
        const withdrawn = await api.delete(`/api/v1/integrations/jira/bindings/${bindingId}/acknowledge`);
        expect([204, 404]).toContain(withdrawn.status());
      }
    });

    test(`the telemetry panel's Sync section has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.getByRole("button", { name: "Account menu" }).click();
      await page.getByRole("menuitem", { name: "Telemetry panel" }).click();
      const panel = page.getByRole("complementary", { name: "Telemetry" });
      await expect(panel).toBeVisible();
      const section = panel.getByRole("button", { name: "Sync", exact: true });
      if ((await section.getAttribute("aria-expanded")) !== "true") await section.click();
      const row = panel.getByRole("table", { name: "Sync status per connection" }).getByRole("row").filter({ hasText: connectionName });
      await expect(row).toContainText("Current");
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerJiraScans("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerJiraScans("dark");
  });
});

// The Flow pages (v1.5): a team linked to the stub's "Axe Flow Team" (2026 dates; three current members and one former) through a Flow connection of its own, so the registry, the connection
// page with the Teams section filled and the team page's Flow section (the link facts and the roster, the former members opened) are scanned with real rows. No scan presses Test connection;
// `flow-sync.spec.ts` axe-scans the result table and the capacity import modal. The connection is manual-only and read once through the API in the beforeAll.
// Owns: that connection (`e2e-axe-flow-connection-*`), the team (`e2e-axe-flow-team-*`) and its link, created and deleted via the API (the connection first: its link goes with it).
test.describe("the Flow pages", () => {
  let api: APIRequestContext;
  let runner: ThrowawayAdmin; // asks for the block's one run (a per-user bucket): the block's own administrator
  let connectionId: number;
  let connectionName: string;
  let teamId: number;
  let teamName: string;
  const paths: string[] = []; // delete paths in creation order (the connection last); the afterAll deletes them in reverse
  const axeTeam = flowStub().axe.team;

  test.beforeAll(async () => {
    test.setTimeout(180_000); // the Test connection call may wait a 429 out (one minute)
    runner = await apiAsThrowawayAdmin("e2e-axe-flow-runner");
    ({ api } = await apiAsAdmin());
    teamName = uniqueText("e2e-axe-flow-team");
    const created = await api.post("/api/v1/teams", { data: { name: teamName } });
    expect(created.status(), await created.text()).toBe(201);
    teamId = ((await created.json()) as { id: number }).id;
    paths.push(`/api/v1/teams/${teamId}`);
    connectionName = uniqueText("e2e-axe-flow-connection");
    connectionId = await seedFlowConnection(api, connectionName, paths);
    await testFlowConnectionViaApi(api, connectionId);
    await refreshFlowConnectionViaApi(runner.api, connectionId);
    await bindFlowTeamViaApi(api, connectionId, teamId, axeTeam);
  });
  test.afterAll(async () => {
    try {
      await deleteViaApi(paths.splice(0).reverse());
    } finally {
      try {
        await api?.dispose();
      } finally {
        await runner?.dispose();
      }
    }
  });

  function registerFlowScans(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";

    test(`/integrations/flow has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto("/integrations/flow");
      await expect(page.getByRole("heading", { level: 2, name: "Flow connections" })).toBeVisible();
      const row = page.getByRole("table", { name: "Flow connections" }).getByRole("row").filter({ hasText: connectionName });
      await expect(row).toContainText("Passed");
      await expect(row).toContainText("Europe/Warsaw");
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`/integrations/flow/:id has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/integrations/flow/${connectionId}`);
      await expect(page.getByRole("heading", { level: 2, name: connectionName })).toBeVisible();
      // Both sections, filled: the facts and the one run, and the Teams section with the stub's teams and the linked one.
      await expect(page.getByRole("heading", { level: 3, name: "Connection" })).toBeVisible();
      await expect(page.getByRole("table", { name: "Recent runs" }).getByText("Succeeded", { exact: true })).toBeVisible();
      await expect(page.getByRole("table", { name: "Connection facts" }).getByText("Current", { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { level: 3, name: "Teams" })).toBeVisible();
      const teams = page.getByRole("table", { name: "Flow teams" });
      const linked = teams.getByRole("row").filter({ has: page.getByText(axeTeam, { exact: true }) });
      await expect(linked.getByRole("link", { name: teamName })).toBeVisible();
      await expect(linked.getByRole("button", { name: `Unlink ${axeTeam}` })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`/teams/:id with the Flow section has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/teams/${teamId}`);
      await expect(page.getByRole("heading", { level: 2, name: teamName })).toBeVisible();
      await expect(page.getByRole("heading", { level: 3, name: "Flow" })).toBeVisible();
      const facts = page.getByRole("table", { name: "Link to Flow" });
      await expect(facts).toContainText(axeTeam);
      await expect(facts).toContainText(connectionName);
      await expect(page.getByRole("button", { name: "Import capacity…" })).toBeVisible();
      await expect(page.getByRole("table", { name: "Current members of the Flow team" })).toBeVisible();
      // The former members' table sits behind its disclosure: open, so it is scanned too.
      await page.getByRole("button", { name: "1 former member" }).click();
      await expect(page.getByRole("table", { name: "Former members of the Flow team" })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerFlowScans("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerFlowScans("dark");
  });
});

// The capacity pools (2.0), with two pools in play: the registry page with a second pool, the capacity period editor with its split between pools, and the team page with the
// Load picker on a pool (pool B's series, the weekly table open with its Pools column and "Pool over its share"). One world of its own, dated in 2026: pools A and B
// (`e2e-axe-pool-*`; pools are global state, so this describe creates only these two, never moves the default, and deletes them LAST in its afterAll), a team with 10 MD/week from
// Monday 2026-02-02 split 60/40, and one 5 MD milestone of a project in pool B scheduled 2026-02-02..06 (B's share is 4: over its share, the total is not). Written through the API
// in the beforeAll; `capacity-pools.spec.ts` drives the same pages through the UI.
test.describe("the capacity pools", () => {
  let api: APIRequestContext;
  let teamId: number;
  let teamName: string;
  let poolA: string;
  let poolB: string;
  const paths: string[] = []; // delete paths in creation order (the pools first, so they go last); the afterAll deletes them in reverse

  test.beforeAll(async () => {
    ({ api } = await apiAsAdmin());
    const create = (path: string, data: object, tear: string) => createTracked(api, paths, path, data, tear);
    poolA = uniqueText("e2e-axe-pool-a");
    poolB = uniqueText("e2e-axe-pool-b");
    const poolAId = await create("/api/v1/capacity-pools", { name: poolA }, "/api/v1/capacity-pools");
    const poolBId = await create("/api/v1/capacity-pools", { name: poolB }, "/api/v1/capacity-pools");
    const personId = await create("/api/v1/people", { name: uniqueText("e2e-axe-pool-owner") }, "/api/v1/people");
    teamName = uniqueText("e2e-axe-pool-team");
    teamId = await create("/api/v1/teams", { name: teamName }, "/api/v1/teams");
    const period = await api.post(`/api/v1/teams/${teamId}/capacity`, {
      data: { effectiveFrom: "2026-02-02", mdPerWeek: 10, pools: [{ poolId: poolAId, percent: 60 }, { poolId: poolBId, percent: 40 }] },
    });
    expect(period.status(), await period.text()).toBe(201);
    const streamId = await create("/api/v1/work-streams", { name: uniqueText("e2e-axe-pool-stream"), ownerPersonId: personId, startDate: "2026-01-05" }, "/api/v1/work-streams");
    const programId = await create(`/api/v1/work-streams/${streamId}/programs`, { name: uniqueText("e2e-axe-pool-program"), ownerPersonId: personId }, "/api/v1/programs");
    const projectId = await create(`/api/v1/programs/${programId}/projects`, { name: uniqueText("e2e-axe-pool-project"), ownerPersonId: personId, poolId: poolBId }, "/api/v1/projects");
    const milestone = await api.post(`/api/v1/projects/${projectId}/milestones`, { data: { name: uniqueText("e2e-axe-pool-ms"), teamId, estimateMd: 5 } });
    expect(milestone.status(), await milestone.text()).toBe(201);
    const milestoneId = ((await milestone.json()) as { id: number }).id;
    const view = (await (await api.get(`/api/v1/views/team/${teamId}`)).json()) as { revision: number };
    const placed = await api.put(`/api/v1/milestones/${milestoneId}/schedule`, { data: { expectedRevision: view.revision, startDate: "2026-02-02", endDate: "2026-02-06" } });
    expect(placed.status(), await placed.text()).toBe(200);
  });
  test.afterAll(async () => {
    await deleteViaApi(paths.splice(0).reverse()).finally(() => api?.dispose());
  });

  function registerPoolScans(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";

    test(`/capacity-pools with two pools has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto("/capacity-pools");
      await expect(page.getByRole("heading", { level: 2, name: "Capacity pools", exact: true })).toBeVisible();
      const table = page.getByRole("table", { name: "Capacity pools", exact: true });
      await expect(table.getByRole("row").filter({ hasText: poolA })).toBeVisible();
      await expect(table.getByRole("row").filter({ hasText: poolB })).toBeVisible();
      await expect(table.locator(".mantine-Badge-root", { hasText: "Default" })).toHaveCount(1);
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`the capacity period modal with the split between pools has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/teams/${teamId}`);
      await expect(page.getByRole("heading", { level: 2, name: teamName })).toBeVisible();
      await rowOperation(page, "2026-02-02", "Edit the period from 2026-02-02");
      const dialog = page.getByRole("dialog", { name: "Edit the capacity period" });
      await expect(dialog).toBeVisible();
      // axe measures contrast against the fade-in's partial opacity, so the scan waits for the dialog to settle.
      await expect(dialog).toHaveCSS("opacity", "1");
      await expect(dialog.getByRole("group", { name: "Split between pools" })).toBeVisible();
      await expect(dialog.getByLabel(poolA, { exact: true })).toHaveValue("60 %");
      await expect(dialog.getByLabel(poolB, { exact: true })).toHaveValue("40 %");
      await expectScheme(page, scheme);
      await scan(page, '[role="dialog"]');
    });

    test(`/teams/:id with the Load picker on a pool has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/teams/${teamId}`);
      await expect(page.getByRole("heading", { level: 2, name: teamName })).toBeVisible();
      const picker = page.getByRole("combobox", { name: "Load", exact: true });
      await picker.click();
      await page.getByRole("option", { name: poolB, exact: true }).click();
      await expect(picker).toHaveValue(poolB);
      await expect(page.locator('[data-week="2026-02-02"]')).toHaveAttribute("data-overloaded", "true");
      await page.getByRole("button", { name: "Show the weekly figures" }).click();
      const weekly = page.getByRole("table", { name: "Weekly load of the team" });
      await expect(weekly.getByRole("columnheader", { name: "Pools", exact: true })).toBeVisible();
      await expect(weekly.getByRole("row").filter({ hasText: "2026-02-02" })).toContainText("Pool over its share");
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerPoolScans("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerPoolScans("dark");
  });
});

// The project outline (2.1): the page in edit mode (the treegrid with its grips, fields and toolbar), the open apply dialog and a frozen version's page. One world of its own, no dates:
// two milestones, a draft applied once through the API (version 1) and edited again, so the dialog has one milestone to create, one to update, one left as it is, one the list does not
// name and the Won't do line, and version 1 has changes since. `outline.spec.ts` drives the same pages through the UI.
test.describe("the project outline", () => {
  const paths: string[] = [];
  let world: OutlineWorld;
  let versionId: number;

  test.beforeAll(async () => {
    world = await seedOutlineWorld("e2e-axe-outline", paths);
    ({ version: { id: versionId } } = await seedAppliedOutline(world));
    await saveDraft(world, {
      newEntries: ["e2e Polish"],
      nodes: [
        { name: "Frame the design", level: 1 },
        { name: "Sketch the screens", level: 2, estimateMd: 5, priority: "MUST", entry: "e2e Alpha" },
        { name: "Review the sketches", level: 2, estimateMd: 1.5, priority: "SHOULD", entry: "e2e Alpha" },
        { name: "Ship the build", level: 1, estimateMd: 2.25, priority: "COULD", entry: "e2e Build" },
        { name: "Polish the edges", level: 1, estimateMd: 1, entry: "e2e Polish" },
        { name: "Retire the old tool", level: 1, estimateMd: 4, wontDo: true },
      ],
    });
  });
  test.afterAll(async () => {
    await deleteViaApi(paths.splice(0).reverse()).finally(() => world?.api.dispose());
  });

  function registerOutlineScans(scheme: Scheme): void {
    const suffix = scheme === "dark" ? " in the dark scheme" : "";

    test(`/projects/:id/outline in edit mode has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/projects/${world.projectId}/outline`);
      await expect(page.getByRole("heading", { level: 2, name: "Outline", exact: true })).toBeVisible();
      await expect(page.getByRole("treegrid", { name: "Outline breakdown" }).getByRole("row").filter({ hasText: "Polish the edges" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Add item", exact: true })).toBeVisible();
      await expect(page.locator("[data-outline-handle]")).not.toHaveCount(0);
      await expect(page.getByRole("table", { name: "Versions of the outline" })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });

    test(`the open outline apply dialog has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/projects/${world.projectId}/outline`);
      await expect(page.getByRole("heading", { level: 2, name: "Outline", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Apply to the plan…", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Apply the outline to the plan" });
      await expect(dialog).toContainText("Milestones to create: 1. To update: 1. To leave as they are: 1.");
      await expect(dialog.getByRole("table", { name: "Milestones the apply would change" })).toBeVisible();
      await expect(dialog.getByRole("list", { name: "Milestones of the project that the list does not name" })).toBeVisible();
      // axe measures contrast against the fade-in's partial opacity, so the scan waits for the dialog to settle.
      await expect(dialog).toHaveCSS("opacity", "1");
      await expectScheme(page, scheme);
      await scan(page, '[role="dialog"]');
    });

    test(`/projects/:id/outline/versions/:id has no WCAG A/AA violations${suffix}`, async ({ page }) => {
      await login(page);
      await page.goto(`/projects/${world.projectId}/outline/versions/${versionId}`);
      await expect(page.getByRole("heading", { level: 2, name: "Version 1", exact: true })).toBeVisible();
      await expect(page.getByRole("table", { name: "Items that differ from this version" })).toBeVisible();
      await expect(page.getByRole("table", { name: "What the apply did to each milestone" })).toBeVisible();
      await expectScheme(page, scheme);
      await scan(page);
    });
  }
  registerOutlineScans("light");
  test.describe("dark scheme", () => {
    test.use({ colorScheme: "dark" });
    registerOutlineScans("dark");
  });
});
