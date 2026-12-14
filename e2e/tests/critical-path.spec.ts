// The critical path and the idle gaps (v0.7) on the project and team pages: the owner of a project that depends on a two-project chain
// X -> Y -> P turns the "Critical path" toggle on and reads the server's figures - the zero-slack milestone and the neighbouring ghost row
// emphasised, the critical arrow and badge, the Slack column, and the Critical chain list naming the member BEYOND the neighbour (x1, two
// hops away, a milestone with no row on P's timeline); the toggle survives a reload and takes everything away when it goes off. The same
// world has a five-working-day hole in P's schedule: the hatched idle band, the Idle gaps table and the badge on P's page and on the page of
// P's team. 1.7 adds the same figures on the team page (the Slack column and the critical bars, the toggle shared with the project page) and 1.27 the whole chain
// there (the other team's x1 and y1 as dimmed rows with their critical arrows, the Critical chain section and its table of arrows); 1.7 also adds the
// roadmap's critical path TO P (the row menu, the emphasised span bars and bundle arrows, the chain panel with its hops); 1.16 adds the same question on the
// programs page (the folded program that stands for the chain is outlined, opening it outlines X, Y and P and their arrows); 2.5.0 adds, on the team page, the milestone that drives
// ANOTHER project's end (a fourth project Z fed by p2: outlined, named under its slack and in its bar's name, listed in the Critical chain section, drawn as a ghost row on Z's page); 2.6.0 adds the same on the driving project's page and the Roadmap's critical path panel; 2.8.0 the project's own START as the driver (a link out of the whole project); 2.9.0 the WAY to a driven end (a driven project with a middle step, so the path has two links: dimmed rows, heavy arrows and Critical arrows rows on both pages). Owns: its throwaway
// user, people, two teams, plan nodes (unique `e2e-cp-*` names), all seeded through the API and deleted by
// the afterEach below (the projects first - their milestones and links go with them - then program, work stream, teams, people, user).
// Every date is in 2041 and nothing else in the suite touches that year: the holiday dictionary is global, and `public-holidays.spec.ts`
// owns 2040, so the working-day figures asserted here (slack, idle gaps) can never see a holiday.
import { randomUUID } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";
import { apiAsAdmin, deleteViaApi, expect, login, rowOperation, test, uniqueText } from "./helpers";

// Registered in creation order; torn down in reverse (the projects before their program before its stream before the teams and the people).
const teardown: string[] = [];
test.afterEach(async () => {
  await deleteViaApi(teardown.splice(0).reverse());
});

// Three consecutive Monday-to-Friday weeks of 2041 (2041-01-07 is a Monday).
const WEEK_1 = { start: "2041-01-07", end: "2041-01-11" };
const WEEK_2 = { start: "2041-01-14", end: "2041-01-18" };
const WEEK_3 = { start: "2041-01-21", end: "2041-01-25" };

interface Account {
  email: string;
  password: string;
}

interface Named {
  id: number;
  name: string;
}

interface World {
  owner: Account;
  x: Named;
  y: Named;
  p: Named;
  /** Milestones by name: x1 (X, week 1), y1 (Y, week 2), p1 (P, week 3), p2 (P, week 1). */
  x1: Named;
  y1: Named;
  p1: Named;
  p2: Named;
  /** The team of p1 and p2: its own schedule has the same hole as P's. */
  teamP: Named;
  /** The team of x1 and y1: the other team, whose milestones are the dimmed rows of the chain on P's team page. */
  teamX: Named;
  /** The program all three projects sit in (the roadmap test narrows the page to it with the program pick). */
  program: Named;
  /** The person who owns the program and the projects (the "drives" test seeds a fourth project under the same owner). */
  ownerPersonId: number;
}

async function seed(api: APIRequestContext, path: string, data: object, tear: string): Promise<number> {
  const response = await api.post(path, { data });
  expect(response.status(), await response.text()).toBe(201);
  const id = ((await response.json()) as { id: number }).id;
  teardown.push(`${tear}/${id}`);
  return id;
}

/** A schedule write as the ADMIN, with the project view's current revision (a client that has just read the view). */
async function schedule(api: APIRequestContext, projectId: number, milestoneId: number, week: { start: string; end: string }): Promise<void> {
  const view = await api.get(`/api/v1/views/project/${projectId}`);
  const { revision } = (await view.json()) as { revision: number };
  const response = await api.put(`/api/v1/milestones/${milestoneId}/schedule`, { data: { expectedRevision: revision, startDate: week.start, endDate: week.end } });
  expect(response.status(), await response.text()).toBe(200);
}

/** A milestone of `owning` for `team`, scheduled in `week` (the 2.9.0 seeds below; seedWorld has its own inline copy). */
async function addMilestone(api: APIRequestContext, owning: Named, label: string, team: Named, week: { start: string; end: string }): Promise<Named> {
  const name = uniqueText(`e2e-cp-${label}`);
  const created = await api.post(`/api/v1/projects/${owning.id}/milestones`, { data: { name, teamId: team.id, estimateMd: 3 } });
  expect(created.status(), await created.text()).toBe(201);
  const id = ((await created.json()) as { id: number }).id;
  await schedule(api, owning.id, id, week);
  return { id, name };
}

/** A dependency posted under the successor's project; answers its id (the arrow's `data-arrow`). */
async function addLink(api: APIRequestContext, successorProject: Named, predecessor: { kind: "MILESTONE" | "PROJECT"; id: number }, successor: { kind: "MILESTONE" | "PROJECT"; id: number }, type: "FS" | "SS"): Promise<number> {
  const linked = await api.post(`/api/v1/projects/${successorProject.id}/dependencies`, { data: { predecessor, successor, type, lagDays: 0 } });
  expect(linked.status(), await linked.text()).toBe(201);
  return ((await linked.json()) as { id: number }).id;
}

/**
 * A project OWNER login (the person who owns the program, so all three projects), two teams (X's and Y's milestones on one, P's on the
 * other) and three projects with finish-to-start links x1 -> y1 -> p1, each back to back with the next so every link has no spare day:
 * x1 week 1, y1 week 2, p1 week 3, plus an unlinked p2 in P on week 1. P's span is weeks 1 to 3, so p2 has 10 working days of slack
 * (it could slip to the end of week 3 before P's end moves), p1 and the whole chain have none, and week 2 is a five-day hole in P's
 * own schedule (p2 ends before it, p1 starts after it; y1 belongs to Y).
 */
async function seedWorld(): Promise<World> {
  const { api } = await apiAsAdmin();
  try {
    const name = uniqueText("e2e-cp-owner");
    const owner = { email: `${name.toLowerCase()}@astrolabe.local`, password: randomUUID().replace(/-/g, "") };
    const userId = await seed(api, "/api/v1/users", { name, email: owner.email, password: owner.password }, "/api/v1/users");
    const ownerPerson = await seed(api, "/api/v1/people", { name: uniqueText("e2e-cp-ownerperson"), userId }, "/api/v1/people");
    const teamX = { id: 0, name: uniqueText("e2e-cp-team-x") };
    teamX.id = await seed(api, "/api/v1/teams", { name: teamX.name }, "/api/v1/teams");
    const teamP = { id: 0, name: uniqueText("e2e-cp-team-p") };
    teamP.id = await seed(api, "/api/v1/teams", { name: teamP.name }, "/api/v1/teams");
    const streamId = await seed(api, "/api/v1/work-streams", { name: uniqueText("e2e-cp-stream"), ownerPersonId: ownerPerson, startDate: "2041-01-01" }, "/api/v1/work-streams");
    const program = { id: 0, name: uniqueText("e2e-cp-program") };
    program.id = await seed(api, `/api/v1/work-streams/${streamId}/programs`, { name: program.name, ownerPersonId: ownerPerson }, "/api/v1/programs");

    async function project(label: string): Promise<Named> {
      const projectName = uniqueText(`e2e-cp-proj-${label}`);
      return { id: await seed(api, `/api/v1/programs/${program.id}/projects`, { name: projectName, ownerPersonId: ownerPerson }, "/api/v1/projects"), name: projectName };
    }
    async function milestone(owning: Named, label: string, team: Named, week: { start: string; end: string }): Promise<Named> {
      const milestoneName = uniqueText(`e2e-cp-${label}`);
      const response = await api.post(`/api/v1/projects/${owning.id}/milestones`, { data: { name: milestoneName, teamId: team.id, estimateMd: 3 } });
      expect(response.status(), await response.text()).toBe(201);
      const id = ((await response.json()) as { id: number }).id;
      await schedule(api, owning.id, id, week);
      return { id, name: milestoneName };
    }
    async function link(successorProject: Named, predecessor: Named, successor: Named): Promise<void> {
      const response = await api.post(`/api/v1/projects/${successorProject.id}/dependencies`, {
        data: { predecessor: { kind: "MILESTONE", id: predecessor.id }, successor: { kind: "MILESTONE", id: successor.id }, type: "FS", lagDays: 0 },
      });
      expect(response.status(), await response.text()).toBe(201);
    }

    const x = await project("x");
    const y = await project("y");
    const p = await project("p");
    const x1 = await milestone(x, "x1", teamX, WEEK_1);
    const y1 = await milestone(y, "y1", teamX, WEEK_2);
    const p1 = await milestone(p, "p1", teamP, WEEK_3);
    const p2 = await milestone(p, "p2", teamP, WEEK_1);
    await link(y, x1, y1);
    await link(p, y1, p1);
    return { owner, x, y, p, x1, y1, p1, p2, teamP, teamX, program, ownerPersonId: ownerPerson };
  } finally {
    await api.dispose();
  }
}

async function openProject(page: Page, project: Named): Promise<void> {
  await page.goto(`/projects/${project.id}`);
  await expect(page.getByRole("heading", { level: 2, name: project.name })).toBeVisible();
  await expect(page.getByRole("grid", { name: "Milestone timeline" })).toBeVisible();
}

const toggle = (page: Page) => page.getByRole("button", { name: "Critical path", exact: true });
const grid = (page: Page) => page.getByRole("grid", { name: "Milestone timeline" });
const arrows = (page: Page) => page.locator("[data-arrow]");
const dependenciesTable = (page: Page) => page.getByRole("table", { name: "Dependencies of the project" });
const chainTable = (page: Page) => page.getByRole("table", { name: "Critical chain members in other projects" });
const arrowsTable = (page: Page) => page.getByRole("table", { name: "Critical arrows on this page" });
/** A timeline row's Slack cell text: the third grid cell after the name (team, estimate, slack), the hidden words included. */
const slackOf = (page: Page, name: RegExp) => grid(page).getByRole("row").filter({ has: page.getByRole("rowheader", { name }) }).getByRole("gridcell").nth(2);

test("the critical path: the owner turns it on and reads the whole chain, the neighbour and the member two links away, as dimmed rows with their arrows; it survives a reload and goes away when off", async ({ page }) => {
  const world = await seedWorld();
  const { x, y, p, x1, y1, p1, p2 } = world;

  await login(page, world.owner.email, world.owner.password);
  await openProject(page, p);

  // Off by default: not pressed, and nothing of the critical path is in the page.
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Slack" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toHaveCount(0);
  await expect(dependenciesTable(page).getByText("Critical path", { exact: true })).toHaveCount(0);
  // The direct neighbour y1 is a ghost row (the link y1 -> p1); x1, two hops away, is not (until the toggle is on).
  await expect(grid(page).getByRole("rowheader", { name: new RegExp(`${y.name} › ${y1.name}`) })).toBeVisible();
  await expect(grid(page).getByRole("rowheader", { name: new RegExp(x1.name) })).toHaveCount(0);
  await expect(arrows(page)).toHaveCount(1);

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");

  // The whole chain is drawn (2.4.0): x1, two links away, is a dimmed ghost row too, in ONE group with y1 by start (x1 is a week earlier).
  const ghostRows = grid(page).getByRole("rowheader", { name: /›/ });
  await expect(ghostRows).toHaveText([`${x.name} › ${x1.name}`, `${y.name} › ${y1.name}`]);

  // The Slack column: p1 drives P's end (0, with the hidden words), p2 could slip 10 working days (weeks 2 and 3), and the ghost rows x1 and y1 read
  // their own slack (0: they drive p1 through the links).
  await expect(grid(page).getByRole("columnheader", { name: "Slack" })).toBeVisible();
  await expect(slackOf(page, new RegExp(`^${p1.name}`))).toHaveText("0 critical path");
  await expect(slackOf(page, new RegExp(`^${p2.name}`))).toHaveText("10 working days");
  await expect(slackOf(page, new RegExp(`${y.name} › ${y1.name}`))).toHaveText("0 critical path");
  await expect(slackOf(page, new RegExp(`${x.name} › ${x1.name}`))).toHaveText("0 critical path");

  // The emphasis (the owner is not the team's manager, so the bars are read-only images): p1 and the ghosts x1 and y1 carry the flag and say so in their names, p2 does not; the two arrows
  // x1 -> y1 (the chain's own link) and y1 -> p1 (the page's link) are critical.
  await expect(page.getByRole("img", { name: new RegExp(`^${p1.name}, .*on the critical path, read-only$`) })).toHaveAttribute("data-critical", "true");
  await expect(page.getByRole("img", { name: new RegExp(`^${p2.name}, `) })).not.toHaveAttribute("data-critical", "true");
  await expect(page.getByRole("img", { name: new RegExp(`^${y1.name}, .*from project ${y.name}, on the critical path, read-only$`) })).toHaveAttribute("data-critical", "true");
  await expect(page.getByRole("img", { name: new RegExp(`^${x1.name}, .*from project ${x.name}, on the critical path, read-only$`) })).toHaveAttribute("data-critical", "true");
  await expect(page.locator('[data-critical="true"]')).toHaveCount(5); // exactly the bar p1, the ghost bars x1 and y1 and the two arrows
  await expect(arrows(page)).toHaveCount(2);
  await expect(page.locator('[data-arrow][data-critical="true"][data-violated="false"]')).toHaveCount(2);

  // The Dependencies row of that link carries the gray badge.
  const linkRow = dependenciesTable(page).getByRole("row").filter({ hasText: y1.name });
  await expect(linkRow).toContainText("OK");
  await expect(linkRow.getByText("Critical path", { exact: true })).toBeVisible();

  // The Critical chain section: every member is drawn, so "On the chain" lists none (a sentence says so), and the critical arrows' text equivalent (opened) has the
  // chain's link x1 -> y1 and the page's link y1 -> p1, in chain order. "Upstream with slack" reads "None.".
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toBeVisible();
  await expect(chainTable(page)).toHaveCount(0);
  await expect(page.getByText("Every member of the chain is drawn on the timeline.", { exact: true })).toBeVisible();
  await expect(arrowsTable(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Show the critical arrows" }).click();
  const arrowRows = arrowsTable(page).getByRole("row");
  await expect(arrowRows).toHaveCount(3); // the header and the two links
  await expect(arrowRows.nth(1)).toContainText(x1.name);
  await expect(arrowRows.nth(1)).toContainText(y1.name);
  await expect(arrowRows.nth(2)).toContainText(y1.name);
  await expect(arrowRows.nth(2)).toContainText(p1.name);
  await expect(page.getByText("None.", { exact: true })).toBeVisible(); // "Upstream with slack"
  // x1's name is a link to its row on X's page, from the timeline.
  await expect(grid(page).getByRole("link", { name: `${x.name} › ${x1.name} - open the milestone in project ${x.name}` })).toHaveAttribute("href", `/projects/${x.id}?milestone=${x1.id}`);

  // A reload keeps the toggle and the figures.
  await page.reload();
  await expect(grid(page)).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(slackOf(page, new RegExp(`^${p2.name}`))).toHaveText("10 working days");
  await expect(ghostRows).toHaveCount(2);
  await expect(arrows(page)).toHaveCount(2);

  // Off again: the attributes, the column, the badge, the section and the farther row (and its arrow) are gone; the neighbour's row and arrow stay, as before the toggle.
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(grid(page).getByRole("rowheader", { name: new RegExp(x1.name) })).toHaveCount(0);
  await expect(grid(page).getByRole("rowheader", { name: new RegExp(`${y.name} › ${y1.name}`) })).toBeVisible();
  await expect(arrows(page)).toHaveCount(1);
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Slack" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toHaveCount(0);
  await expect(dependenciesTable(page).getByText("Critical path", { exact: true })).toHaveCount(0);
});

test("idle gaps: a five-working-day hole in the schedule is hatched, counted and listed on the project page and on its team's page", async ({ page }) => {
  const world = await seedWorld();
  const { p, teamP } = world;
  const gap = { from: WEEK_2.start, to: WEEK_2.end };
  const bandTitle = `Idle ${gap.from} to ${gap.to}, 5 working days`;

  await login(page, world.owner.email, world.owner.password);
  await openProject(page, p);
  // P's milestones are p2 (week 1) and p1 (week 3): week 2 is the hole. The band is drawn across every row, the badge counts the gap and the
  // table (behind its disclosure) gives the first and last working day and the length.
  await expect(page.locator('[data-band-tone="idle"]').first()).toHaveAttribute("title", bandTitle);
  await expect(page.getByRole("group", { name: "Project facts" }).getByText("1 idle gap", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Idle gaps" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Idle gaps" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show the idle gaps" }).click();
  const projectTable = page.getByRole("table", { name: "Idle gaps" });
  await expect(projectTable.getByRole("row")).toHaveCount(2);
  await expect(projectTable.getByRole("row").nth(1).getByRole("cell")).toHaveText([gap.from, gap.to, "5"]);

  // The page of the team that does the work shows the same hole (its two milestones are P's).
  await page.goto(`/teams/${teamP.id}`);
  await expect(page.getByRole("heading", { level: 2, name: teamP.name })).toBeVisible();
  await expect(page.getByRole("grid", { name: "Team milestone timeline" })).toBeVisible();
  await expect(page.locator('[data-band-tone="idle"]').first()).toHaveAttribute("title", bandTitle);
  await expect(page.getByRole("group", { name: "Team facts" }).getByText("1 idle gap", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show the idle gaps" }).click();
  const teamTable = page.getByRole("table", { name: "Idle gaps" });
  await expect(teamTable.getByRole("row")).toHaveCount(2);
  await expect(teamTable.getByRole("row").nth(1).getByRole("cell")).toHaveText([gap.from, gap.to, "5"]);
});

/** The program pick's ONE shared key (a browser setting, `astrolabe.viewSettings.planning.programPick`): the roadmap then shows only this world's rows. */
const PICK_KEY = "astrolabe.viewSettings.planning.programPick";

/** A timeline row's cell holding the Slack figure of a team-page milestone: the cell whose text is the figure (the other cells never read "critical path" or "working days"). */
const teamSlackOf = (page: Page, name: string) => page.getByRole("grid", { name: "Team milestone timeline" }).getByRole("row").filter({ has: page.getByRole("rowheader").filter({ hasText: new RegExp(`^${name}`) }) });

test("the administrator reads the critical chain on P's team page: x1 and y1 of the other team as dimmed rows with their arrows, p1 critical, a table of the two critical arrows, the toggle shared with the project page", async ({ page }) => {
  const world = await seedWorld();
  const { p, p1, p2, x, y, x1, y1, teamP, teamX } = world;

  // The world has no manager login for P's team, so the administrator (who may schedule it: `can.schedule`) reads the page; the figures are the same for every viewer.
  // Every request for the team view is noted: the chain is asked for only while the toggle is on.
  const viewRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/views/team/")) viewRequests.push(new URL(request.url()).search);
  });
  await login(page);
  await page.goto(`/teams/${teamP.id}`);
  await expect(page.getByRole("heading", { level: 2, name: teamP.name })).toBeVisible();
  const teamGrid = page.getByRole("grid", { name: "Team milestone timeline" });
  await expect(teamGrid).toBeVisible();

  // Off by default (a fresh browser context): not pressed, no Slack column, no emphasis, no section, only the team's own two rows - and the plain request.
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(teamGrid.getByRole("columnheader", { name: "Slack" })).toHaveCount(0);
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toHaveCount(0);
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(2);
  expect(viewRequests.every((search) => !search.includes("criticalChain"))).toBe(true);

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");

  // The Slack column per milestone, toward the milestone's OWN project's end: p1 drives P's end, p2 could slip two weeks.
  await expect(teamGrid.getByRole("columnheader", { name: "Slack" })).toBeVisible();
  await expect(teamSlackOf(page, p1.name).getByRole("gridcell").filter({ hasText: "0 critical path" })).toHaveCount(1);
  await expect(teamSlackOf(page, p2.name).getByRole("gridcell").filter({ hasText: "10 working days" })).toHaveCount(1);
  await expect(page.getByText("Slack and the critical path are measured toward the end of the milestone's own project.", { exact: false })).toBeVisible();
  await expect.poll(() => viewRequests.some((search) => search.includes("criticalChain=true"))).toBe(true);

  // The chain through p1: y1 (the other team's milestone that drives p1) and x1 (two links away, through project Y) are dimmed rows after the team's own, each
  // with its team and project as links and "0 critical path"; p2 is on no chain, so nothing else is added.
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(4);
  for (const [member, project] of [[y1, y], [x1, x]] as const) {
    const row = teamSlackOf(page, member.name);
    await expect(row.getByRole("link", { name: `Open team ${teamX.name}` })).toHaveAttribute("href", `/teams/${teamX.id}`);
    await expect(row.getByRole("link", { name: `Open project ${project.name}` })).toHaveAttribute("href", `/projects/${project.id}`);
    await expect(row.getByRole("gridcell").filter({ hasText: "0 critical path" })).toHaveCount(1);
    await expect(row.getByRole("button")).toHaveCount(1); // read-only: no handle, no draggable bar; the one button is the menu holding "Open milestone" (1.31)
    await expect(row.getByRole("link", { name: `Open milestone ${member.name}` })).toHaveAttribute("href", new RegExp(`^/projects/${project.id}\\?milestone=${member.id}$`));
  }

  // The emphasis: p1's bar is critical and says so, p2's is not; the ghost bars are critical, dimmed (the ghost tone) and name the chain they are on.
  await expect(teamGrid.getByRole("button", { name: new RegExp(`^${p1.name}, .*on the critical path`) })).toHaveAttribute("data-critical", "true");
  await expect(teamGrid.getByRole("button", { name: new RegExp(`^${p2.name}, `) })).not.toHaveAttribute("data-critical", "true");
  for (const member of [y1, x1]) {
    const ghost = teamGrid.getByRole("img", { name: new RegExp(`^${member.name}, ${teamX.name}, .*on the critical chain of ${p.name}, read-only$`) });
    await expect(ghost).toHaveAttribute("data-critical", "true");
    await expect(ghost).toHaveAttribute("data-tone", "ghost");
  }
  // Five critical things in all: p1's bar, the two ghost bars and the two arrows (x1 -> y1 from the chain block, y1 -> p1 the team's own link, drawn to a ghost row now).
  await expect(page.locator('[data-critical="true"]')).toHaveCount(5);
  await expect(arrows(page)).toHaveCount(2);
  for (const arrow of await arrows(page).all()) {
    await expect(arrow).toHaveAttribute("data-critical", "true");
    await expect(arrow).toHaveAttribute("data-violated", "false");
  }

  // The page says once what the chain added.
  await expect(page.getByRole("status").filter({ hasText: "Critical chain shown: 2 rows were added to the timeline." })).toHaveCount(1);

  // The text equivalent of the arrows: the "Critical chain" section with one sentence and, behind its disclosure, one row per critical arrow, in chain order.
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toBeVisible();
  await expect(page.getByText("2 dimmed rows on the timeline", { exact: false })).toBeVisible();
  await expect(page.getByRole("table", { name: "Critical arrows on this page" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show the critical arrows" }).click();
  const critical = page.getByRole("table", { name: "Critical arrows on this page" }).getByRole("row");
  await expect(critical).toHaveCount(3); // the header and the two arrows
  await expect(critical.nth(1).getByRole("cell")).toHaveText([`${x1.name}${x.name}${teamX.name}`, `${y1.name}${y.name}${teamX.name}`, "Finish → Start (FS)", "0 working days"]);
  await expect(critical.nth(2).getByRole("cell")).toHaveText([`${y1.name}${y.name}${teamX.name}`, `${p1.name}${p.name}${teamP.name}`, "Finish → Start (FS)", "0 working days"]);

  // A reload keeps the toggle and the chain.
  await page.reload();
  await expect(teamGrid).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(4);

  // The choice is ONE stored toggle for both pages: P's project page opens with it pressed, the Slack column and the emphasis there.
  await page.goto(`/projects/${p.id}`);
  await expect(grid(page)).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(slackOf(page, new RegExp(`^${p1.name}`))).toHaveText("0 critical path");
  await expect(slackOf(page, new RegExp(`^${p2.name}`))).toHaveText("10 working days");

  // Turned off there, the team page is as it was: its own two rows, no emphasis, no section.
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await page.goto(`/teams/${teamP.id}`);
  await expect(teamGrid).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(teamGrid.getByRole("columnheader", { name: "Slack" })).toHaveCount(0);
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(2);
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(arrows(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toHaveCount(0);
});

/**
 * An extra link the chain does not carry: q1 (project X, the other team, week 1) -> p2 (P's team, week 1), start to start. p2 has ten days of slack, so the link is not critical.
 * q1 and its link are deleted with project X by the afterEach.
 */
async function seedExtraLink({ x, p, p2, teamX }: World): Promise<Named> {
  const { api } = await apiAsAdmin();
  try {
    const name = uniqueText("e2e-cp-q1");
    const created = await api.post(`/api/v1/projects/${x.id}/milestones`, { data: { name, teamId: teamX.id, estimateMd: 3 } });
    expect(created.status(), await created.text()).toBe(201);
    const q1 = { id: ((await created.json()) as { id: number }).id, name };
    await schedule(api, x.id, q1.id, WEEK_1);
    const linked = await api.post(`/api/v1/projects/${p.id}/dependencies`, { data: { predecessor: { kind: "MILESTONE", id: q1.id }, successor: { kind: "MILESTONE", id: p2.id }, type: "SS", lagDays: 0 } });
    expect(linked.status(), await linked.text()).toBe(201);
    return q1;
  } finally {
    await api.dispose();
  }
}

/**
 * A fourth project Z that only P's p2 feeds (2.5.0), through ONE middle step (2.9.0, so the way to Z's end has two links): m1 (Z, team X, week 2) and z1 (Z, team X, week 3) with the finish-to-start links
 * p2 (week 1) -> m1 and m1 -> z1, each back to back. z1 is Z's last milestone, so Z ends with it (2041-01-25, P's own end too). p2 keeps its ten working days of slack toward P's own end but has none toward
 * Z's end, and P's team has no work in Z. Z is registered for teardown AFTER the world, so the afterEach deletes it first and its milestones and links go with it. `toM1` and `toZ1` are the links' ids.
 */
async function seedDrivenProject({ program, ownerPersonId, p2, teamX }: World): Promise<{ z: Named; m1: Named; z1: Named; toM1: number; toZ1: number }> {
  const { api } = await apiAsAdmin();
  try {
    const z = { id: 0, name: uniqueText("e2e-cp-proj-z") };
    z.id = await seed(api, `/api/v1/programs/${program.id}/projects`, { name: z.name, ownerPersonId }, "/api/v1/projects");
    const m1 = await addMilestone(api, z, "m1", teamX, WEEK_2);
    const z1 = await addMilestone(api, z, "z1", teamX, WEEK_3);
    const toM1 = await addLink(api, z, { kind: "MILESTONE", id: p2.id }, { kind: "MILESTONE", id: m1.id }, "FS");
    const toZ1 = await addLink(api, z, { kind: "MILESTONE", id: m1.id }, { kind: "MILESTONE", id: z1.id }, "FS");
    return { z, m1, z1, toM1, toZ1 };
  } finally {
    await api.dispose();
  }
}

/**
 * A fifth project S that only P's whole project feeds (2.8.0), through ONE middle step (2.9.0): s1 (S, team X, week 1) and s2 (S, team X, week 2), the start-to-start link "all of P" -> s1 and the finish-to-start
 * link s1 -> s2, both posted under S. P's span starts on the Monday of week 1 (p2), s1 starts the same day and s2 follows it back to back, so neither link has slack: P's START drives the end of S (s2 is
 * its last milestone), by a path of two links. No milestone of P is linked to anything in S. Registered for teardown AFTER the world, like Z. `toS1` and `toS2` are the links' ids.
 */
async function seedStartDrivenProject({ program, ownerPersonId, p, teamX }: World): Promise<{ s: Named; s1: Named; s2: Named; toS1: number; toS2: number }> {
  const { api } = await apiAsAdmin();
  try {
    const s = { id: 0, name: uniqueText("e2e-cp-proj-s") };
    s.id = await seed(api, `/api/v1/programs/${program.id}/projects`, { name: s.name, ownerPersonId }, "/api/v1/projects");
    const s1 = await addMilestone(api, s, "s1", teamX, WEEK_1);
    const s2 = await addMilestone(api, s, "s2", teamX, WEEK_2);
    const toS1 = await addLink(api, s, { kind: "PROJECT", id: p.id }, { kind: "MILESTONE", id: s1.id }, "SS");
    const toS2 = await addLink(api, s, { kind: "MILESTONE", id: s1.id }, { kind: "MILESTONE", id: s2.id }, "FS");
    return { s, s1, s2, toS1, toS2 };
  } finally {
    await api.dispose();
  }
}

test("linked work: the team page's Linked work toggle adds a dimmed row and a plain arrow for another team's milestone linked to the team's work, beside the critical chain's own; it survives a reload and off takes it away", async ({ page }) => {
  const world = await seedWorld();
  const { x, x1, y1, teamP, teamX } = world;

  const q1 = await seedExtraLink(world);

  await login(page);
  await page.goto(`/teams/${teamP.id}`);
  await expect(page.getByRole("heading", { level: 2, name: teamP.name })).toBeVisible();
  const teamGrid = page.getByRole("grid", { name: "Team milestone timeline" });
  const linkedToggle = page.getByRole("button", { name: "Linked work", exact: true });
  await expect(teamGrid).toBeVisible();

  // Off by default: the team's own two rows, no arrow, the toggle not pressed.
  await expect(linkedToggle).toHaveAttribute("aria-pressed", "false");
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(2);
  await expect(arrows(page)).toHaveCount(0);

  // On: the far ends of the team's two links (y1 -> p1 and q1 -> p2) are dimmed read-only rows after the team's own, each with the other team and project as links;
  // their two arrows are plain (the critical path is off) and nothing carries the critical flag.
  await linkedToggle.click();
  await expect(linkedToggle).toHaveAttribute("aria-pressed", "true");
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(4);
  const q1Row = teamSlackOf(page, q1.name);
  await expect(q1Row.getByRole("link", { name: `Open team ${teamX.name}` })).toHaveAttribute("href", `/teams/${teamX.id}`);
  await expect(q1Row.getByRole("link", { name: `Open project ${x.name}` })).toHaveAttribute("href", `/projects/${x.id}`);
  const ghost = q1Row.getByRole("img", { name: new RegExp(`^${q1.name}, ${teamX.name}, ${x.name}, .*linked to this team's work, read-only$`) });
  await expect(ghost).toHaveAttribute("data-tone", "ghost");
  await expect(ghost).not.toHaveAttribute("data-critical", "true");
  await expect(q1Row.getByRole("button")).toHaveCount(1); // read-only: no handle, no draggable bar; the one button is the row menu
  await expect(arrows(page)).toHaveCount(2);
  await expect(page.locator("[data-critical]")).toHaveCount(0);

  // With Critical path on too: x1 and y1 are the chain's rows ("0 critical path", critical arrows) and q1's row stays a plain linked one - empty Slack cell, its arrow not critical.
  await toggle(page).click();
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(5);
  await expect(teamSlackOf(page, y1.name).getByRole("gridcell").filter({ hasText: "0 critical path" })).toHaveCount(1);
  await expect(teamSlackOf(page, x1.name).getByRole("gridcell").filter({ hasText: "0 critical path" })).toHaveCount(1);
  await expect(q1Row.getByRole("gridcell").filter({ hasText: "critical path" })).toHaveCount(0);
  await expect(q1Row.getByRole("img", { name: new RegExp(`^${q1.name}, `) })).not.toHaveAttribute("data-critical", "true");
  await expect(arrows(page)).toHaveCount(3);
  await expect(page.locator('[data-arrow][data-critical="true"]')).toHaveCount(2);
  await expect(page.locator("[data-arrow]:not([data-critical])")).toHaveCount(1);
  await toggle(page).click();
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(4);

  // The choice is remembered: a reload keeps the toggle and the rows.
  await page.reload();
  await expect(teamGrid).toBeVisible();
  await expect(linkedToggle).toHaveAttribute("aria-pressed", "true");
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(4);

  // Off: the dimmed rows and their arrows are gone, the team's own two remain.
  await linkedToggle.click();
  await expect(linkedToggle).toHaveAttribute("aria-pressed", "false");
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(2);
  await expect(arrows(page)).toHaveCount(0);
  await expect(teamGrid.getByText(q1.name)).toHaveCount(0);
  await expect(teamGrid.getByText(y1.name)).toHaveCount(0);
});

test("drives another project's end: on the team page a milestone critical only for another project's end is outlined and named, the way to that end (two milestones of the driven project) is dimmed rows with heavy arrows and table rows, the Critical chain section links to that project, whose page draws it as a critical ghost row; off takes it away", async ({ page }) => {
  const world = await seedWorld();
  const { p, p1, p2, x1, y1, teamP, teamX } = world;
  const { z, m1, z1, toM1, toZ1 } = await seedDrivenProject(world);

  // The administrator reads the page (the figures are the same for every viewer); p2's bar is a movable button for them.
  await login(page);
  await page.goto(`/teams/${teamP.id}`);
  await expect(page.getByRole("heading", { level: 2, name: teamP.name })).toBeVisible();
  const teamGrid = page.getByRole("grid", { name: "Team milestone timeline" });
  await expect(teamGrid).toBeVisible();
  const p2Bar = teamGrid.getByRole("button", { name: new RegExp(`^${p2.name}, `) });
  const p2Drives = teamSlackOf(page, p2.name).locator("[data-drives]");
  const drivesTable = page.getByRole("table", { name: "Milestones that drive other projects" });
  const showDrives = page.getByRole("button", { name: "Show the milestones that drive other projects" });

  // Off by default: p2's bar is plain, its name and its row say nothing of Z, and there is no section.
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(p2Bar).not.toHaveAttribute("data-critical", "true");
  await expect(p2Bar).not.toHaveAccessibleName(/drives/);
  await expect(teamSlackOf(page, p2.name)).not.toContainText("drives");
  await expect(page.locator("[data-drives]")).toHaveCount(0);
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(2);

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");

  // On: the chain through p1 adds its two dimmed rows as before AND (2.9.0) the way from p2 to the end of Z, which P's team does not work in: m1 (the first step) and z1 (the end) as dimmed rows, the
  // two links p2 -> m1 and m1 -> z1 as heavy arrows - six rows, four arrows, every one critical.
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(6);
  await expect(teamSlackOf(page, y1.name).getByRole("gridcell").filter({ hasText: "0 critical path" })).toHaveCount(1);
  await expect(teamSlackOf(page, x1.name).getByRole("gridcell").filter({ hasText: "0 critical path" })).toHaveCount(1);
  for (const step of [m1, z1]) {
    const row = teamSlackOf(page, step.name);
    await expect(row.getByRole("link", { name: `Open team ${teamX.name}` })).toHaveAttribute("href", `/teams/${teamX.id}`);
    await expect(row.getByRole("link", { name: `Open project ${z.name}` })).toHaveAttribute("href", `/projects/${z.id}`);
    await expect(row.getByRole("gridcell").filter({ hasText: "0 critical path" })).toHaveCount(1);
    await expect(row.getByRole("button")).toHaveCount(1); // read-only like the chain's rows: the one button is the row menu
    const ghost = row.getByRole("img", { name: new RegExp(`^${step.name}, ${teamX.name}, ${z.name}, .*on the critical chain of ${z.name}, read-only$`) });
    await expect(ghost).toHaveAttribute("data-critical", "true");
    await expect(ghost).toHaveAttribute("data-tone", "ghost");
  }
  await expect(arrows(page)).toHaveCount(4);
  for (const id of [toM1, toZ1]) {
    await expect(page.locator(`[data-arrow="${id}"]`)).toHaveAttribute("data-critical", "true");
    await expect(page.locator(`[data-arrow="${id}"]`)).toHaveAttribute("data-violated", "false");
  }
  await expect(page.locator('[data-arrow][data-critical="true"]')).toHaveCount(4);

  // p2 has ten working days toward P's end (weeks 2 and 3) but none toward Z's: its bar is outlined, and its name says what it drives - without "on the critical path", which it is not.
  await expect(p2Bar).toHaveAttribute("data-critical", "true");
  await expect(p2Bar).toHaveAccessibleName(new RegExp(`^${p2.name}, .*, drives the end of ${z.name}`));
  await expect(p2Bar).not.toHaveAccessibleName(/on the critical path/);
  // Its Slack cell keeps its own figure, with the second dimmed line naming Z (the sentence in the title) and no "critical path" reading; p1, which drives P's own end alone, has no such line.
  await expect(p2Drives).toHaveCount(1);
  await expect(p2Drives).toContainText("10 working days");
  await expect(p2Drives).toContainText(`drives ${z.name}`);
  await expect(p2Drives).toHaveAttribute("title", `drives the end of ${z.name}`);
  await expect(teamSlackOf(page, p2.name).getByRole("gridcell").filter({ hasText: "critical path" })).toHaveCount(0);
  await expect(teamGrid.getByRole("button", { name: new RegExp(`^${p1.name}, .*on the critical path`) })).toHaveAttribute("data-critical", "true");
  await expect(page.locator("[data-drives]")).toHaveCount(1);

  // The Critical chain section: its sentence, then - behind its own disclosure - the table of the milestones that drive other projects, one row (p2), linking to the milestone,
  // to P and to Z (the page that draws Z's whole chain), with p2's own slack.
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toBeVisible();
  await expect(page.getByText("1 milestone of this team drives the end of other projects (one or more", { exact: false })).toBeVisible();
  await expect(page.getByText("2 more dimmed rows lie on the way from this team's milestones to the end of a project they drive", { exact: false })).toBeVisible();
  // The way's links are in the Critical arrows table with the chain's: the header and four rows (p2 -> m1 and m1 -> z1 beside x1 -> y1 and y1 -> p1).
  await page.getByRole("button", { name: "Show the critical arrows" }).click();
  const criticalRows = page.getByRole("table", { name: "Critical arrows on this page" }).getByRole("row");
  await expect(criticalRows).toHaveCount(5);
  await expect(criticalRows.filter({ hasText: p2.name }).filter({ hasText: m1.name }).getByRole("cell")).toHaveText([`${p2.name}${p.name}${teamP.name}`, `${m1.name}${z.name}${teamX.name}`, "Finish → Start (FS)", "0 working days"]);
  await expect(criticalRows.filter({ hasText: m1.name }).filter({ hasText: z1.name }).getByRole("cell")).toHaveText([`${m1.name}${z.name}${teamX.name}`, `${z1.name}${z.name}${teamX.name}`, "Finish → Start (FS)", "0 working days"]);
  await expect(drivesTable).toHaveCount(0);
  await showDrives.click();
  await expect(drivesTable.getByRole("row")).toHaveCount(2); // the header and p2
  const drivenRow = drivesTable.getByRole("row").filter({ has: page.getByRole("link", { name: `Open milestone ${p2.name}` }) });
  await expect(drivenRow.getByRole("link", { name: `Open milestone ${p2.name}` })).toHaveAttribute("href", `/projects/${p.id}?milestone=${p2.id}`);
  await expect(drivenRow.getByRole("link", { name: `Open project ${p.name}` })).toHaveAttribute("href", `/projects/${p.id}`);
  await expect(drivenRow).toContainText("10 working days");
  const toZ = drivenRow.getByRole("link", { name: `Open project ${z.name}` });
  await expect(toZ).toHaveAttribute("href", `/projects/${z.id}`);

  // Z's page (the toggle is the one stored choice, so it opens pressed): p2 is a dimmed ghost row, "0 critical path" toward Z's end, its bar critical and named on the critical path.
  await toZ.click();
  await expect(page.getByRole("heading", { level: 2, name: z.name })).toBeVisible();
  await expect(grid(page)).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  const ghostName = new RegExp(`${p.name} › ${p2.name}`);
  await expect(grid(page).getByRole("rowheader", { name: ghostName })).toBeVisible();
  await expect(slackOf(page, ghostName)).toHaveText("0 critical path");
  const ghostBar = page.getByRole("img", { name: new RegExp(`^${p2.name}, .*from project ${p.name}, on the critical path, read-only$`) });
  await expect(ghostBar).toHaveAttribute("data-critical", "true");
  await expect(ghostBar).toHaveAttribute("data-tone", "ghost");

  // Back on the team page with the toggle off: the outline, the second line, the bar's words, the section and the table are all gone; the page is as before.
  await page.goto(`/teams/${teamP.id}`);
  await expect(teamGrid).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(p2Drives).toHaveCount(1);
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(p2Bar).not.toHaveAttribute("data-critical", "true");
  await expect(p2Bar).not.toHaveAccessibleName(/drives/);
  await expect(page.locator("[data-drives]")).toHaveCount(0);
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(teamGrid.getByRole("columnheader", { name: "Slack" })).toHaveCount(0);
  await expect(teamGrid.getByRole("rowheader")).toHaveCount(2);
  await expect(teamGrid.getByText(m1.name)).toHaveCount(0);
  await expect(teamGrid.getByText(z1.name)).toHaveCount(0);
  await expect(arrows(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Critical arrows on this page" })).toHaveCount(0);
  await expect(showDrives).toHaveCount(0);
  await expect(drivesTable).toHaveCount(0);
});

test("the roadmap shows the critical path to P: X and Y emphasised, the chain panel lists them with their hops, None clears everything", async ({ page }) => {
  const world = await seedWorld();
  const { x, y, p, program } = world;

  await login(page, world.owner.email, world.owner.password);
  // The program pick narrows the page to this world's three projects (a browser setting; the roadmap holds every other spec's rows too).
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [PICK_KEY, JSON.stringify([program.id])]);
  await page.goto("/roadmap");
  const roadmap = page.getByRole("grid", { name: "Roadmap timeline" });
  await expect(page.getByRole("heading", { level: 2, name: "Roadmap" })).toBeVisible();
  await expect(roadmap).toBeVisible();
  const picker = page.getByRole("combobox", { name: "Critical path to…" });
  const summaryBar = (name: string) => page.getByRole("img", { name: new RegExp(`^${name}, .*, on the critical path, read-only$`) });

  // Off by default: the picker reads None, nothing is emphasised and there is no panel.
  await expect(picker).toHaveValue("None");
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: /^Critical path to / })).toHaveCount(0);
  await expect(roadmap.getByRole("link", { name: `Open project ${x.name}`, exact: true })).toBeVisible();

  // The row menu of P (any viewer may ask: it is a question, not a write).
  await rowOperation(page, p.name, `Show critical path to this project: ${p.name}`);
  await expect(page.getByRole("heading", { level: 3, name: `Critical path to ${p.name}` })).toBeVisible();
  await expect(picker).toHaveValue(p.name);
  await expect(page.getByRole("status").filter({ hasText: `Showing the critical path to ${p.name}` })).toBeAttached();

  // The chain X -> Y -> P has no spare day anywhere: the target's span bar and its two upstream projects' bars are emphasised and say so, and so are the
  // two bundle arrows (the links are milestone links, drawn as one arrow per project pair); nothing else on the page carries the flag.
  await expect(summaryBar(x.name)).toHaveAttribute("data-critical", "true");
  await expect(summaryBar(y.name)).toHaveAttribute("data-critical", "true");
  await expect(summaryBar(p.name)).toHaveAttribute("data-critical", "true");
  await expect(arrows(page)).toHaveCount(2);
  await expect(page.locator(`[data-arrow="bundle:${x.id}-${y.id}"]`)).toHaveAttribute("data-critical", "true");
  await expect(page.locator(`[data-arrow="bundle:${y.id}-${p.id}"]`)).toHaveAttribute("data-critical", "true");
  await expect(page.locator('[data-critical="true"]')).toHaveCount(5);

  // The panel: Y one hop upstream, X two, both on the chain with no slack, with their program and spans.
  const table = page.getByRole("table", { name: `Projects upstream of ${p.name}` });
  await expect(page.getByText(`Target: ${p.name}, ${WEEK_1.start} to ${WEEK_3.end}.`)).toBeVisible();
  await expect(page.getByText("Projects upstream: 2, on the chain: 2.")).toBeVisible();
  const rows = table.getByRole("row");
  await expect(rows).toHaveCount(3); // the header, Y and X
  await expect(rows.nth(1).getByRole("cell")).toHaveText(["1", y.name, program.name, `${WEEK_2.start} – ${WEEK_2.end}`, "0 working days", "On the chain"]);
  await expect(rows.nth(2).getByRole("cell")).toHaveText(["2", x.name, program.name, `${WEEK_1.start} – ${WEEK_1.end}`, "0 working days", "On the chain"]);
  await expect(table.getByRole("link", { name: `Open project ${x.name}` })).toHaveAttribute("href", `/projects/${x.id}`);

  // None clears the emphasis and the panel.
  await picker.click();
  await page.getByRole("option", { name: "None", exact: true }).click();
  await expect(picker).toHaveValue("None");
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: /^Critical path to / })).toHaveCount(0);
  await expect(table).toHaveCount(0);
});

test("the roadmap overview shows the critical path to P: the folded program is outlined, opening it shows X, Y and P outlined with their arrows, the chain panel lists them, None clears everything", async ({ page }) => {
  const world = await seedWorld();
  const { x, y, p, program } = world;

  await login(page, world.owner.email, world.owner.password);
  // The program pick narrows the page to this world's program (a browser setting; the tree holds every other spec's rows too).
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [PICK_KEY, JSON.stringify([program.id])]);
  await page.goto("/roadmap?mode=overview");
  await expect(page.getByRole("heading", { level: 2, name: "Roadmap", exact: true })).toBeVisible();
  const tree = page.getByRole("grid", { name: "Programs timeline" });
  await expect(tree).toBeVisible();
  const picker = page.getByRole("combobox", { name: "Critical path to…" });
  const programButton = tree.getByRole("button", { name: `Program ${program.name}`, exact: true });
  const programBar = tree.getByRole("img", { name: `${program.name}, program span ${WEEK_1.start} to ${WEEK_3.end}, holds a project on the critical path, read-only`, exact: true });
  const projectBar = (name: string) => tree.getByRole("img", { name: new RegExp(`^${name}, .*on the critical path, read-only$`) });
  const panel = page.getByRole("heading", { level: 3, name: `Critical path to ${p.name}` });
  const table = page.getByRole("table", { name: `Projects upstream of ${p.name}` });

  // Off by default: the program is folded, the picker reads None, nothing is emphasised and there is no panel.
  await expect(programButton).toHaveAttribute("aria-expanded", "false");
  await expect(picker).toHaveValue("None");
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: /^Critical path to / })).toHaveCount(0);

  // Pick P in the picker: the page says so once the chain has arrived.
  await picker.click();
  await picker.fill(p.name);
  await page.getByRole("option", { name: p.name, exact: true }).click();
  await expect(picker).toHaveValue(p.name);
  await expect(page.getByRole("status").filter({ hasText: `Showing the critical path to ${p.name}` })).toBeAttached();
  await expect(panel).toBeVisible();

  // Folded: the one program row stands for X, Y and P, so ITS bar is outlined and says so, no project row exists, and the chain lies inside that one row, so no arrow is drawn.
  await expect(programBar).toHaveAttribute("data-critical", "true");
  await expect(page.locator('[data-critical="true"]')).toHaveCount(1);
  await expect(tree.getByRole("link", { name: /^Open project / })).toHaveCount(0);
  await expect(page.locator("[data-arrow]")).toHaveCount(0);

  // The panel lists Y (1 hop) and X (2 hops), each marked as not on the timeline (folded).
  await expect(page.getByText(`Target: ${p.name}, ${WEEK_1.start} to ${WEEK_3.end}.`)).toBeVisible();
  await expect(page.getByText("Projects upstream: 2, on the chain: 2.")).toBeVisible();
  const rows = table.getByRole("row");
  await expect(rows).toHaveCount(3); // the header, Y and X
  await expect(rows.nth(1).getByRole("cell")).toHaveText(["1", `${y.name} (folded or not picked)`, program.name, `${WEEK_2.start} – ${WEEK_2.end}`, "0 working days", "On the chain"]);
  await expect(rows.nth(2).getByRole("cell")).toHaveText(["2", `${x.name} (folded or not picked)`, program.name, `${WEEK_1.start} – ${WEEK_1.end}`, "0 working days", "On the chain"]);

  // Open the program: the emphasis moves to the project rows X, Y and P and the two bundle arrows; the program's own bar no longer carries it.
  await programButton.click();
  await expect(programButton).toHaveAttribute("aria-expanded", "true");
  await expect(projectBar(x.name)).toHaveAttribute("data-critical", "true");
  await expect(projectBar(y.name)).toHaveAttribute("data-critical", "true");
  await expect(projectBar(p.name)).toHaveAttribute("data-critical", "true");
  await expect(programBar).toHaveCount(0);
  await expect(page.locator("[data-arrow]")).toHaveCount(2);
  await expect(page.locator(`[data-arrow="bundle:${x.id}-${y.id}"]`)).toHaveAttribute("data-critical", "true");
  await expect(page.locator(`[data-arrow="bundle:${y.id}-${p.id}"]`)).toHaveAttribute("data-critical", "true");
  await expect(page.locator('[data-critical="true"]')).toHaveCount(5);
  // The three rows are on the timeline now, so the panel no longer marks them.
  await expect(table.getByText("(folded or not picked)")).toHaveCount(0);

  // None clears the emphasis and the panel, and the page says so at once.
  await picker.click();
  await page.getByRole("option", { name: "None", exact: true }).click();
  await expect(picker).toHaveValue("None");
  await expect(page.getByRole("status").filter({ hasText: "Critical path hidden" })).toBeAttached();
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: /^Critical path to / })).toHaveCount(0);
  await expect(table).toHaveCount(0);
});

test("drives another project's end, 2.6: the driving project's page outlines and names the milestone and, since 2.9, the way to the driven end (the first step and the later one as dimmed rows that say what they drive, heavy arrows, table rows), its Slack cell and the Critical chain section name and link the driven project, the Roadmap and its overview list it in the critical path panel with the milestone count; off takes the marks away", async ({ page }) => {
  const world = await seedWorld();
  const { p, p1, p2, program } = world;
  const { z, m1, z1, toM1, toZ1 } = await seedDrivenProject(world);

  // The owner of the program reads P's page: P is the DRIVING project (its p2 feeds Z's one milestone back to back), Z the driven one.
  await login(page, world.owner.email, world.owner.password);
  await openProject(page, p);
  const p2Row = slackOf(page, new RegExp(`^${p2.name}`));
  const p2Bar = grid(page).getByRole("img", { name: new RegExp(`^${p2.name}, `) });
  const drivesTitle = page.getByText("Drives other projects", { exact: true });
  const drivesTable = page.getByRole("table", { name: "Milestones that drive other projects" });
  const showDrives = page.getByRole("button", { name: "Show the milestones that drive other projects" });

  // Off by default: nothing says p2 drives anything.
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(p2Bar).not.toHaveAttribute("data-critical", "true");
  await expect(p2Bar).not.toHaveAccessibleName(/drives/);
  await expect(page.locator("[data-drives]")).toHaveCount(0);
  await expect(drivesTitle).toHaveCount(0);
  // The first step of the way, m1 (the neighbour p2 links to), is a plain ghost row with its plain arrow; z1, two links away, has no row.
  const stepRow = (name: string) => new RegExp(`${z.name} › ${name}`);
  await expect(grid(page).getByRole("rowheader", { name: stepRow(m1.name) })).toBeVisible();
  await expect(grid(page).getByRole("rowheader", { name: stepRow(z1.name) })).toHaveCount(0);
  await expect(arrows(page)).toHaveCount(2); // y1 -> p1 and p2 -> m1
  await expect(page.locator("[data-critical]")).toHaveCount(0);

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");

  // On: p2 has ten working days toward P's own end but none toward Z's, so its bar is outlined and named after what it drives - without "on the critical path", which it is not - while p1 is still critical.
  await expect(p2Bar).toHaveAttribute("data-critical", "true");
  await expect(p2Bar).toHaveAccessibleName(new RegExp(`^${p2.name}, .*drives the end of ${z.name}`));
  await expect(p2Bar).not.toHaveAccessibleName(/on the critical path/);
  await expect(grid(page).getByRole("img", { name: new RegExp(`^${p1.name}, .*on the critical path`) })).toHaveAttribute("data-critical", "true");
  // Its Slack cell keeps its own figure and adds the dimmed second line naming Z (the sentence in the title), with no "critical path" reading; p1's cell has no such line.
  const p2Drives = p2Row.locator("[data-drives]");
  await expect(p2Drives).toHaveCount(1);
  await expect(p2Drives).toContainText("10 working days");
  await expect(p2Drives).toContainText(`drives ${z.name}`);
  await expect(p2Drives).toHaveAttribute("title", `drives the end of ${z.name}`);
  await expect(p2Row).not.toContainText("critical path");

  // The way to Z's end (2.9.0): m1 (the neighbour that was already a row) and z1 (new, with the toggle) are dimmed ghost rows of Z, each outlined, named "drives the end of Z" in its bar and with the figure
  // "—" (it is not upstream of P) beside the dimmed line "drives Z" - the same line p2's cell has, so three in all.
  for (const step of [m1, z1]) {
    await expect(grid(page).getByRole("rowheader", { name: stepRow(step.name) })).toBeVisible();
    const row = slackOf(page, stepRow(step.name));
    await expect(row).toHaveText(new RegExp(`^—.*drives ${z.name}$`));
    await expect(row.locator("[data-drives]")).toHaveAttribute("title", `drives the end of ${z.name}`);
    const bar = grid(page).getByRole("img", { name: new RegExp(`^${step.name}, .*from project ${z.name}, drives the end of ${z.name}, read-only$`) });
    await expect(bar).toHaveAttribute("data-critical", "true");
    await expect(bar).toHaveAttribute("data-tone", "ghost");
  }
  await expect(page.locator("[data-drives]")).toHaveCount(3);
  // Both links of the way are heavy arrows (p2 -> m1 is the page's own link, named by the server; m1 -> z1 the way's), beside the chain's two: four arrows, all critical.
  await expect(arrows(page)).toHaveCount(4);
  await expect(page.locator(`[data-arrow="${toM1}"]`)).toHaveAttribute("data-critical", "true");
  await expect(page.locator(`[data-arrow="${toZ1}"]`)).toHaveAttribute("data-critical", "true");
  await expect(page.locator('[data-arrow][data-critical="true"]')).toHaveCount(4);

  // The Critical chain section ends with "Drives other projects": the sentence, then - behind its own disclosure - a table with one row (p2), linking to the milestone and to Z.
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toBeVisible();
  // Its Critical arrows table lists the way's links too (the header and four rows), under the sentence that says so; the "Dependencies" row of p2 -> m1 carries no "Critical path" badge (it is not critical toward P's end).
  await expect(page.getByText("The arrows below also include the way from this project to the end of the projects it drives", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Show the critical arrows" }).click();
  const wayRows = arrowsTable(page).getByRole("row");
  await expect(wayRows).toHaveCount(5);
  await expect(wayRows.filter({ hasText: p2.name }).filter({ hasText: m1.name })).toHaveCount(1);
  await expect(wayRows.filter({ hasText: m1.name }).filter({ hasText: z1.name })).toHaveCount(1);
  await expect(dependenciesTable(page).getByRole("row").filter({ hasText: m1.name }).getByText("Critical path", { exact: true })).toHaveCount(0);
  await expect(drivesTitle).toBeVisible();
  await expect(page.getByText("1 milestone of this project drives the end of other projects (one or more", { exact: false })).toBeVisible();
  await expect(drivesTable).toHaveCount(0);
  await showDrives.click();
  await expect(drivesTable.getByRole("row")).toHaveCount(2); // the header and p2
  const drivenRow = drivesTable.getByRole("row").filter({ has: page.getByRole("link", { name: `Open milestone ${p2.name}` }) });
  await expect(drivenRow.getByRole("link", { name: `Open milestone ${p2.name}` })).toHaveAttribute("href", `/projects/${p.id}?milestone=${p2.id}`);
  await expect(drivenRow).toContainText("10 working days");
  const toZ = drivenRow.getByRole("link", { name: `Open project ${z.name}` });
  await expect(toZ).toHaveAttribute("href", `/projects/${z.id}`);
  await toZ.click();
  await expect(page.getByRole("heading", { level: 2, name: z.name })).toBeVisible();

  // Back on P's page the toggle is the stored choice; off takes the outline, the second line, the bar's words and the section away.
  await openProject(page, p);
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(p2Drives).toHaveCount(1);
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(p2Bar).not.toHaveAttribute("data-critical", "true");
  await expect(p2Bar).not.toHaveAccessibleName(/drives/);
  await expect(page.locator("[data-drives]")).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Slack" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toHaveCount(0);
  await expect(drivesTitle).toHaveCount(0);
  await expect(showDrives).toHaveCount(0);
  await expect(drivesTable).toHaveCount(0);
  // The way is gone with it: z1's row and every critical arrow; m1 stays a plain neighbour with its plain arrow, as before the toggle.
  await expect(grid(page).getByRole("rowheader", { name: stepRow(z1.name) })).toHaveCount(0);
  await expect(grid(page).getByRole("rowheader", { name: stepRow(m1.name) })).toBeVisible();
  await expect(arrows(page)).toHaveCount(2);
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(arrowsTable(page)).toHaveCount(0);

  // The Roadmap (narrowed to the world's program): "Critical path to P" ends with "Drives other projects", one row for Z - its link, the program and "1 milestone" - and no outline of its own.
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [PICK_KEY, JSON.stringify([program.id])]);
  await page.goto("/roadmap");
  await expect(page.getByRole("heading", { level: 2, name: "Roadmap" })).toBeVisible();
  await expect(page.getByRole("grid", { name: "Roadmap timeline" })).toBeVisible();
  await expect(page.getByText("Drives other projects", { exact: true })).toHaveCount(0);
  await rowOperation(page, p.name, `Show critical path to this project: ${p.name}`);
  await expect(page.getByRole("heading", { level: 3, name: `Critical path to ${p.name}` })).toBeVisible();
  await expect(page.getByText("Drives other projects", { exact: true })).toBeVisible();
  await expect(page.getByText(`Milestones of ${p.name} also drive the end of 1 other project`, { exact: false })).toBeVisible();
  const roadmapDrives = page.getByRole("table", { name: `Projects whose end ${p.name} drives` });
  await expect(roadmapDrives.getByRole("row")).toHaveCount(2); // the header and Z
  await expect(roadmapDrives.getByRole("row").nth(1).getByRole("cell")).toHaveText([z.name, program.name, "1 milestone"]);
  await expect(roadmapDrives.getByRole("link", { name: `Open project ${z.name}` })).toHaveAttribute("href", `/projects/${z.id}`);
  await expect(roadmapDrives.getByText("(not shown)")).toHaveCount(0);
  await expect(page.locator('[data-critical="true"]')).toHaveCount(5); // X, Y and P and the two bundle arrows, as without Z: the block outlines nothing

  // The overview mode shares the panel: the program is folded, so Z's row is marked as not on the timeline; opening the program takes the mark away.
  await page.goto("/roadmap?mode=overview");
  const tree = page.getByRole("grid", { name: "Programs timeline" });
  await expect(tree).toBeVisible();
  const picker = page.getByRole("combobox", { name: "Critical path to…" });
  await picker.click();
  await picker.fill(p.name);
  await page.getByRole("option", { name: p.name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 3, name: `Critical path to ${p.name}` })).toBeVisible();
  const overviewDrives = page.getByRole("table", { name: `Projects whose end ${p.name} drives` });
  await expect(overviewDrives.getByRole("row").nth(1).getByRole("cell")).toHaveText([`${z.name} (folded or not picked)`, program.name, "1 milestone"]);
  await tree.getByRole("button", { name: `Program ${program.name}`, exact: true }).click();
  await expect(overviewDrives.getByText("(folded or not picked)")).toHaveCount(0);
  await expect(overviewDrives.getByRole("row").nth(1).getByRole("cell")).toHaveText([z.name, program.name, "1 milestone"]);

  // None clears the panel and its Drives block.
  await picker.click();
  await page.getByRole("option", { name: "None", exact: true }).click();
  await expect(picker).toHaveValue("None");
  await expect(page.getByText("Drives other projects", { exact: true })).toHaveCount(0);
  await expect(overviewDrives).toHaveCount(0);
});

test("the project's start drives another project's end, 2.8: the page of P outlines and names its summary bar, says so in its Slack cell and the Critical chain section and, since 2.9, draws the way to that end (both milestones of the driven project as rows that say what they drive, heavy arrows, table rows); the driven project's page draws P as a critical ghost row; the Roadmap panel says so; off takes the marks away", async ({ page }) => {
  const world = await seedWorld();
  const { p, program } = world;
  const { s, s1, s2, toS1, toS2 } = await seedStartDrivenProject(world);

  await login(page, world.owner.email, world.owner.password);
  await openProject(page, p);
  const summaryBar = grid(page).getByRole("img", { name: new RegExp(`^${p.name}, the project's span `) });
  const summarySlack = slackOf(page, new RegExp(`^${p.name} \\(whole project\\)`));
  const startMarks = page.locator("[data-drives-start]");
  const drivesTitle = page.getByText("Drives other projects", { exact: true });

  // Off by default (the toggle is the remembered choice): nothing says P's start drives anything.
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(summaryBar).toBeVisible();
  await expect(summaryBar).not.toHaveAttribute("data-critical", "true");
  await expect(summaryBar).not.toHaveAccessibleName(/drives/);
  await expect(startMarks).toHaveCount(0);
  await expect(drivesTitle).toHaveCount(0);
  // The first step, s1 (the milestone the start links to), is a plain ghost row; s2, a link further, has no row.
  const stepRow = (name: string) => new RegExp(`${s.name} › ${name}`);
  await expect(grid(page).getByRole("rowheader", { name: stepRow(s1.name) })).toBeVisible();
  await expect(grid(page).getByRole("rowheader", { name: stepRow(s2.name) })).toHaveCount(0);
  await expect(page.locator("[data-critical]")).toHaveCount(0);

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");

  // On: the summary bar (the project as a whole, a link end) is outlined and named for its start - without "on the critical path", no link ends on P critically.
  await expect(summaryBar).toHaveAttribute("data-critical", "true");
  await expect(summaryBar).toHaveAccessibleName(new RegExp(`its start drives the end of ${s.name}, read-only$`));
  await expect(summaryBar).not.toHaveAccessibleName(/on the critical path/);
  // Its Slack cell is one dimmed line with the sentence in the title; no milestone cell carries the milestones' own marker.
  await expect(startMarks).toHaveCount(1);
  await expect(summarySlack.locator("[data-drives-start]")).toHaveAttribute("data-drives-start", "1");
  await expect(summarySlack).toHaveText(`start drives ${s.name}`);
  await expect(summarySlack.locator("[data-drives-start]")).toHaveAttribute("title", `its start drives the end of ${s.name}`);

  // The way from the start to S's end (2.9.0): s1 (the neighbour) and s2 (new) are dimmed ghost rows of S, outlined, their bars named "drives the end of S", the figure "—" and the dimmed line "drives S" in
  // their Slack cell. They are the only milestone-style lines (the summary row's is the start's own marker): two `data-drives`.
  for (const step of [s1, s2]) {
    await expect(grid(page).getByRole("rowheader", { name: stepRow(step.name) })).toBeVisible();
    const row = slackOf(page, stepRow(step.name));
    await expect(row).toHaveText(new RegExp(`^—.*drives ${s.name}$`));
    await expect(row.locator("[data-drives]")).toHaveAttribute("title", `drives the end of ${s.name}`);
    const bar = grid(page).getByRole("img", { name: new RegExp(`^${step.name}, .*from project ${s.name}, drives the end of ${s.name}, read-only$`) });
    await expect(bar).toHaveAttribute("data-critical", "true");
    await expect(bar).toHaveAttribute("data-tone", "ghost");
  }
  await expect(page.locator("[data-drives]")).toHaveCount(2);
  await expect(startMarks).toHaveCount(1);
  // Both links of the way (the start's link to s1, s1 -> s2) are heavy arrows, beside the chain's x1 -> y1 and y1 -> p1.
  await expect(page.locator(`[data-arrow="${toS1}"]`)).toHaveAttribute("data-critical", "true");
  await expect(page.locator(`[data-arrow="${toS2}"]`)).toHaveAttribute("data-critical", "true");
  await expect(page.locator('[data-arrow][data-critical="true"]')).toHaveCount(4);

  // The Critical chain section: the title, the sentence and a link to S - no milestone sentence, no disclosure, no table.
  const section = drivesTitle.locator("xpath=..");
  await expect(drivesTitle).toBeVisible();
  const startSentence = section.getByText("The start of this project drives the end of 1 other project (a dependency from the whole project has no slack toward that end):", { exact: true });
  await expect(startSentence).toBeVisible();
  // The links right after the sentence (the section's Stack also holds the Critical arrows table, whose rows link to S too).
  const toS = startSentence.locator("xpath=following-sibling::*[1]").getByRole("link", { name: `Open project ${s.name}`, exact: true });
  await expect(toS).toHaveAttribute("href", `/projects/${s.id}`);
  await expect(page.getByRole("button", { name: "Show the milestones that drive other projects" })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Milestones that drive other projects" })).toHaveCount(0);
  // The Critical arrows table lists the way's two links with the chain's two (the header and four rows).
  await expect(page.getByText("The arrows below also include the way from this project to the end of the projects it drives", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Show the critical arrows" }).click();
  const wayRows = arrowsTable(page).getByRole("row");
  await expect(wayRows).toHaveCount(5);
  await expect(wayRows.filter({ hasText: p.name }).filter({ hasText: s1.name })).toHaveCount(1);
  await expect(wayRows.filter({ hasText: s1.name }).filter({ hasText: s2.name })).toHaveCount(1);

  // S's page, from that link: P is a critical ghost row (its whole project is the link's predecessor, with no slack toward S's end).
  await toS.click();
  await expect(page.getByRole("heading", { level: 2, name: s.name })).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(grid(page).getByRole("img", { name: new RegExp(`^${p.name}, .*from project ${p.name}, on the critical path, read-only$`) })).toHaveAttribute("data-critical", "true");

  // Back on P's page, off takes the outline, the line, the words and the section away.
  await openProject(page, p);
  await expect(startMarks).toHaveCount(1);
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(summaryBar).not.toHaveAttribute("data-critical", "true");
  await expect(summaryBar).not.toHaveAccessibleName(/drives/);
  await expect(startMarks).toHaveCount(0);
  await expect(drivesTitle).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: "Critical chain" })).toHaveCount(0);
  // The way is gone with it: s2's row and every critical element; s1 stays a plain neighbour.
  await expect(grid(page).getByRole("rowheader", { name: stepRow(s2.name) })).toHaveCount(0);
  await expect(grid(page).getByRole("rowheader", { name: stepRow(s1.name) })).toBeVisible();
  await expect(page.locator("[data-critical]")).toHaveCount(0);
  await expect(page.locator("[data-drives]")).toHaveCount(0);

  // The Roadmap (narrowed to the world's program): the start-only intro, one row for S reading "the project's start", no milestone count.
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [PICK_KEY, JSON.stringify([program.id])]);
  await page.goto("/roadmap");
  await expect(page.getByRole("grid", { name: "Roadmap timeline" })).toBeVisible();
  await rowOperation(page, p.name, `Show critical path to this project: ${p.name}`);
  await expect(page.getByRole("heading", { level: 3, name: `Critical path to ${p.name}` })).toBeVisible();
  await expect(drivesTitle).toBeVisible();
  await expect(page.getByText(`The start of ${p.name} also drives the end of 1 other project`, { exact: false })).toBeVisible();
  await expect(page.getByText(`Milestones of ${p.name} also drive`, { exact: false })).toHaveCount(0);
  const roadmapDrives = page.getByRole("table", { name: `Projects whose end ${p.name} drives` });
  await expect(roadmapDrives.getByRole("row")).toHaveCount(2); // the header and S
  await expect(roadmapDrives.getByRole("row").nth(1).getByRole("cell")).toHaveText([s.name, program.name, "the project's start"]);
  await expect(roadmapDrives.getByRole("link", { name: `Open project ${s.name}` })).toHaveAttribute("href", `/projects/${s.id}`);
});
