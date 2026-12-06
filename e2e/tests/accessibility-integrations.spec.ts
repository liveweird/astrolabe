// Axe accessibility smoke, part 3 of 4 (see accessibility.spec.ts): the Jira pages and the Flow pages, each on a world of its own; light and dark.
// The Jira pages own a team, a plan, a Jira connection scoped to the stub's `E2E` project and one binding of their own (unique `e2e-axe-jira-*` names, dated in 2044), created and deleted via
// the API; the connection is deleted FIRST in the afterAll (its binding goes with it). The connection is manual-only and refreshed once through the API in the beforeAll (one manual run: its
// status reads Current), and the Deviations scans that acknowledge the world's one item withdraw the acknowledgement again in a finally.
// The Flow pages own a team (`e2e-axe-flow-team-*`) and a Flow connection (`e2e-axe-flow-connection-*`) with the team linked to the stub's "Axe Flow Team", created and deleted via the API.
import type { APIRequestContext, Page } from "@playwright/test";
import {
  apiAsAdmin,
  apiAsThrowawayAdmin,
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
} from "./helpers";
import { createTracked, scan } from "./accessibilityShared";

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
