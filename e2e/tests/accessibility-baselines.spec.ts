// Axe accessibility smoke, part 4 of 4 (see accessibility.spec.ts): the baseline scans, the capacity pools scans and the project outline scans, each describe on a world of its own; light and dark.
// The baseline scans own a team, a plan and one baseline of their own (unique `e2e-axe-bl-*` names, dated in 2026), created and deleted via the API; the baseline is soft-deleted FIRST in the
// afterAll, so the stack holds none of it afterwards. The capacity pools describe owns two pools (`e2e-axe-pool-*`, created and deleted via the API; its own non-default pools, which any spec
// may create and delete; only the capacity-pools specs move the default) and a team, a plan and one milestone of their own, dated in 2026. The project outline describe owns a world of its own (a team,
// a plan and one project with two milestones, a draft outline applied once and edited again; unique `e2e-axe-outline-*` names, no dates), created through the API in the beforeAll and deleted in its afterAll.
import type { APIRequestContext, Page } from "@playwright/test";
import { apiAsAdmin, deleteViaApi, expect, expectScheme, login, openFilters, rowOperation, type Scheme, test, uniqueText, updateRankingViaApi } from "./helpers";
import { createTracked, scan } from "./accessibilityShared";
import { type OutlineWorld, saveDraft, seedAppliedOutline, seedOutlineWorld } from "./outlineWorld";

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
