// The Gantt under forced colours (2.8.0, `.claude/docs/timeline.md` "Forced colours"): the team page and the project page at Month zoom, read through the COMPUTED styles of each drawn part under
// Chromium's `forcedColors: "active"` emulation (a real Windows theme is not walked) and again with it off, light and dark, with the four screenshots of each page attached for the eye.
// The assertions are structure (an opt-out, a gradient, a border style, a dash pattern) and equality with the emulated SYSTEM colour read from a probe element, never a literal: the palette is the user's.
// Owns: the accessibility fixture world of tests/accessibilityWorld.ts (a team, its plan, the chain, the other team's ghost milestone and the open-proposal pair, unique `e2e-axe-*` names, all dated in 2026) plus, on top of
// it, a milestone `e2e-fc-idle-*` of the fixture project and team scheduled 2026-05-04..08 (the idle band between it and the fixture milestone), a second capacity period of the team from 2026-04-13 at 10 MD/week (so one
// week of the strip is NOT overloaded) and a link between the two projects (so the fixture project has its summary row); every one goes with the team or the project it hangs on. It writes no holiday.
import type { APIRequestContext, Locator, Page, TestInfo } from "@playwright/test";
import { apiAsAdmin, deleteViaApi, expect, expectScheme, login, type Scheme, test, uniqueText } from "./helpers";
import { type FixtureWorld, seedFixtureWorld } from "./accessibilityWorld";

/** The scheme walk of both tests; the forced and the plain pass each run in both. */
const SCHEMES: readonly Scheme[] = ["light", "dark"];

// Every part is found by what the components stamp on it (TimelineBar, TimelineRow, Timeline, TimelineArrows, TimelineLoadStrip), never by position.
const TRACK = '[role="gridcell"][class*="timelineTrack_"]'; // a body row's track (the header's tracks are no gridcells)
const TODAY = '[class*="timelineToday_"]'; // the line, not the header's pill (`timelineTodayTag_`)
const DRIFT_BAND = '[data-band-tone="drift"]';
const IDLE_BAND = '[data-band-tone="idle"]';
const SUMMARY_BODY = '[data-tone="summary"]';
const GHOST_BODY = '[data-tone="ghost"]';
const VIOLATED_ARROW = '[data-arrow][data-violated="true"]';
const PLAIN_ARROW = '[data-arrow][data-violated="false"]:not([data-critical])';
const OVERLOADED_FILL = '[data-part="strip-cells"] [data-overloaded="true"] [data-part="fill"]';
const NORMAL_FILL = '[data-part="strip-cells"] [data-overloaded="false"] [data-part="fill"]';

const ADJUST = "forced-color-adjust";
const BACKGROUND_IMAGE = "background-image";
const BACKGROUND_COLOR = "background-color";
const BORDER_TOP_WIDTH = "border-top-width";
const BORDER_TOP_STYLE = "border-top-style";
const BORDER_TOP_COLOR = "border-top-color";
const BORDER_LEFT_STYLE = "border-left-style";
const DASHARRAY = "stroke-dasharray";
/** The computed value of a gradient (`repeating-linear-gradient(...)`: the weekend hatch, the idle band, the overloaded column). */
const GRADIENT = /^repeating-linear-gradient\(/;
/** Any computed value but `none`. */
const NOT_NONE = /^(?!none$)/;
const NONE = "none";

interface Palette {
  canvas: string;
  canvasText: string;
  highlight: string;
}

/**
 * The computed colour of a system-colour keyword: a probe element that opts out of the forcing (so it keeps what it is given) and paints `keyword` as its
 * background. Under the emulation the answer is the emulated palette's, so an assertion compares to it and names no colour.
 */
async function systemColour(page: Page, keyword: string): Promise<string> {
  return page.evaluate((word) => {
    const probe = document.createElement("div");
    probe.style.setProperty("forced-color-adjust", "none");
    probe.style.background = word;
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  }, keyword);
}

async function readPalette(page: Page): Promise<Palette> {
  return { canvas: await systemColour(page, "Canvas"), canvasText: await systemColour(page, "CanvasText"), highlight: await systemColour(page, "Highlight") };
}

/** One computed property of the FIRST match, polled (a media emulation restyles the page a frame later); the element must be on the page. */
async function expectStyle(target: Locator, property: string, expected: string | RegExp): Promise<void> {
  await expect(target.first(), `${property}: the element is on the page`).toBeAttached();
  const read = () => target.first().evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property);
  if (typeof expected === "string") await expect.poll(read, { message: property }).toBe(expected);
  else await expect.poll(read, { message: property }).toMatch(expected);
}

/** The fixture world and the three rows this spec adds to it. */
interface World extends FixtureWorld {
  idleName: string;
}

/** The fixture world, then what this spec reads that it lacks: the idle milestone, the roomy second capacity period and the project-to-project link. */
async function seedWorld(api: APIRequestContext, track: (deletePath: string) => void): Promise<World> {
  const fixture = await seedFixtureWorld(api, track);
  const idleName = uniqueText("e2e-fc-idle");
  const created = await api.post(`/api/v1/projects/${fixture.projectId}/milestones`, { data: { name: idleName, teamId: fixture.teamId, estimateMd: 1 } });
  expect(created.status(), await created.text()).toBe(201);
  const idleId = ((await created.json()) as { id: number }).id;
  const view = (await (await api.get(`/api/v1/views/project/${fixture.projectId}`)).json()) as { revision: number };
  // The fixture milestone ends 2026-04-10: the three weeks to this Monday are an idle gap of the project and of the team.
  const scheduled = await api.put(`/api/v1/milestones/${idleId}/schedule`, { data: { expectedRevision: view.revision, startDate: "2026-05-04", endDate: "2026-05-08" } });
  expect(scheduled.status(), await scheduled.text()).toBe(200);
  // The fixture period (0.5 MD/week) overloads every week it loads; this one makes the idle milestone's week a loaded week that is NOT over capacity.
  const period = await api.post(`/api/v1/teams/${fixture.teamId}/capacity`, { data: { effectiveFrom: "2026-04-13", mdPerWeek: 10 } });
  expect(period.status(), await period.text()).toBe(201);
  // A link that ends on the project itself gives the project page its summary row (the span bar); the milestone links alone never do.
  const link = await api.post(`/api/v1/projects/${fixture.projectId}/dependencies`, {
    data: { predecessor: { kind: "PROJECT", id: fixture.linkedProjectId }, successor: { kind: "PROJECT", id: fixture.projectId }, type: "FS", lagDays: 0 },
  });
  expect(link.status(), await link.text()).toBe(201);
  return { ...fixture, idleName };
}

let api: APIRequestContext;
let world: World;
// The fixture's delete paths in CREATION order (each registered the moment its row exists); the afterAll deletes them in reverse, children first.
const worldPaths: string[] = [];

test.beforeAll(async () => {
  ({ api } = await apiAsAdmin());
  world = await seedWorld(api, (path) => worldPaths.push(path));
});

test.afterAll(async () => {
  try {
    await deleteViaApi(worldPaths.splice(0).reverse());
  } finally {
    await api?.dispose();
  }
});

/** Month zoom through the toolbar's Zoom group (the choice is remembered, so a reload keeps it; a page that opened on another zoom is switched). */
async function chooseMonth(page: Page): Promise<void> {
  const zoom = page.getByRole("radiogroup", { name: "Zoom" });
  const month = zoom.getByRole("radio", { name: "Month" });
  if (!(await month.isChecked())) await zoom.getByText("Month", { exact: true }).click();
  await expect(month).toBeChecked();
}

/** What a page shows once it has settled: its Gantt, with the editable idle bar in it and the zoom on Month. */
async function settle(page: Page, label: string, scheme: Scheme): Promise<Locator> {
  await expectScheme(page, scheme);
  const grid = page.getByRole("grid", { name: label, exact: true });
  await expect(grid.getByRole("button", { name: new RegExp(`^${world.idleName}, `) })).toBeVisible();
  await chooseMonth(page);
  return grid;
}

/** The parts both pages draw, under the forcing: the row track, today's line, the handles and a filled body. */
async function expectCommonForced(grid: Locator, colours: Palette): Promise<void> {
  // The track opts out of the forcing and keeps its weekend hatch image.
  await expectStyle(grid.locator(TRACK), ADJUST, NONE);
  await expectStyle(grid.locator(TRACK), BACKGROUND_IMAGE, GRADIENT);
  // The line is in the DOM whenever today lies in the page's range, which the project and team pages always make true (a computed style needs no scrolling to it).
  await expect(grid.locator(TODAY)).toHaveCount(1);
  await expectStyle(grid.locator(TODAY), BACKGROUND_COLOR, colours.highlight);
  await expectStyle(grid.locator(TODAY), "opacity", "1");
  const handle = grid.getByRole("button", { name: `Resize start of ${world.idleName}`, exact: true });
  await expectStyle(handle, BORDER_TOP_WIDTH, "1px");
  await expectStyle(handle, BORDER_TOP_STYLE, "solid");
  await expectStyle(handle, BORDER_TOP_COLOR, colours.canvasText);
  await expectStyle(handle, BACKGROUND_COLOR, colours.canvas);
  // A filled body (the editable idle bar) keeps its fill, opts out and takes a 1 px CanvasText border.
  const body = grid.getByRole("button", { name: new RegExp(`^${world.idleName}, `) });
  await expectStyle(body, ADJUST, NONE);
  await expectStyle(body, BORDER_TOP_WIDTH, "1px");
  await expectStyle(body, BORDER_TOP_STYLE, "solid");
  await expectStyle(body, BORDER_TOP_COLOR, colours.canvasText);
}

/** The same parts with the emulation off: no opt-out, no handle border, today's line at its ordinary opacity (`.timelineToday`: 0.55). */
async function expectCommonPlain(grid: Locator): Promise<void> {
  await expectStyle(grid.locator(TRACK), ADJUST, "auto");
  await expectStyle(grid.locator(TODAY), "opacity", "0.55");
  const handle = grid.getByRole("button", { name: `Resize start of ${world.idleName}`, exact: true });
  await expectStyle(handle, BORDER_TOP_WIDTH, "0px");
  await expectStyle(handle, BORDER_TOP_STYLE, NONE);
  await expectStyle(grid.getByRole("button", { name: new RegExp(`^${world.idleName}, `) }), BORDER_TOP_STYLE, NONE);
}

/** The team page's own parts: the load strip, the idle band, a plain and a violated arrow. */
async function expectTeamForced(grid: Locator, colours: Palette): Promise<void> {
  // The overloaded column is a hatch (a shape), the one that is not over capacity carries no image.
  await expectStyle(grid.locator(OVERLOADED_FILL), BACKGROUND_IMAGE, GRADIENT);
  await expectStyle(grid.locator(NORMAL_FILL), BACKGROUND_IMAGE, NONE);
  await expectStyle(grid.locator(IDLE_BAND), ADJUST, NONE);
  await expectStyle(grid.locator(IDLE_BAND), BACKGROUND_IMAGE, GRADIENT);
  await expectStyle(grid.locator(PLAIN_ARROW), "stroke", colours.canvasText);
  await expectStyle(grid.locator(VIOLATED_ARROW), DASHARRAY, NOT_NONE);
}

async function expectTeamPlain(grid: Locator): Promise<void> {
  await expectStyle(grid.locator(OVERLOADED_FILL), BACKGROUND_IMAGE, NONE);
  await expectStyle(grid.locator(VIOLATED_ARROW), DASHARRAY, NONE);
}

/** The project page's own parts: the summary bar, the drift and idle bands, a ghost and a violated arrow. */
async function expectProjectForced(grid: Locator, colours: Palette): Promise<void> {
  // A read-only summary body is left to the forcing (its outline is drawn by the browser).
  await expectStyle(grid.locator(SUMMARY_BODY), ADJUST, "auto");
  await expectStyle(grid.locator(DRIFT_BAND), BORDER_LEFT_STYLE, "dotted");
  await expectStyle(grid.locator(DRIFT_BAND), "border-left-color", colours.canvasText);
  await expectStyle(grid.locator(IDLE_BAND), ADJUST, NONE);
  await expectStyle(grid.locator(IDLE_BAND), BACKGROUND_IMAGE, GRADIENT);
  await expectStyle(grid.locator(GHOST_BODY), ADJUST, NONE);
  await expectStyle(grid.locator(GHOST_BODY), BORDER_TOP_STYLE, "dashed");
  await expectStyle(grid.locator(GHOST_BODY), BORDER_TOP_COLOR, colours.canvasText);
  await expectStyle(grid.locator(VIOLATED_ARROW), DASHARRAY, NOT_NONE);
}

async function expectProjectPlain(grid: Locator): Promise<void> {
  await expectStyle(grid.locator(DRIFT_BAND), BORDER_LEFT_STYLE, "dashed");
  await expectStyle(grid.locator(VIOLATED_ARROW), DASHARRAY, NONE);
}

/** The Gantt's scroll region as an attachment, scrolled to the idle band (the 2026 bars are months from today, where the page opens). */
async function attachShot(page: Page, testInfo: TestInfo, name: string, label: string, grid: Locator): Promise<void> {
  await grid.locator(IDLE_BAND).first().evaluate((band) => band.scrollIntoView({ block: "nearest", inline: "center" }));
  const body = await page.getByRole("region", { name: label, exact: true }).screenshot();
  await testInfo.attach(name, { body, contentType: "image/png" });
}

interface Gantt {
  /** The page's address, the heading of its level-2 title and the Gantt's accessible name. */
  path: string;
  title: string;
  label: string;
  /** The attachment name's prefix. */
  tag: string;
  forced: (grid: Locator, colours: Palette) => Promise<void>;
  plain: (grid: Locator) => Promise<void>;
}

/** One page through both schemes: forced colours on (the common and the page's own parts, a screenshot), then off (the same parts back to ordinary CSS, a screenshot). */
async function walk(page: Page, testInfo: TestInfo, gantt: Gantt): Promise<void> {
  await login(page);
  await page.goto(gantt.path);
  await expect(page.getByRole("heading", { level: 2, name: gantt.title })).toBeVisible();
  for (const scheme of SCHEMES) {
    // A fresh load per scheme: the page then boots in the emulated scheme, as the accessibility specs' `colorScheme` does.
    await page.emulateMedia({ colorScheme: scheme, forcedColors: "none" });
    await page.reload();
    const grid = await settle(page, gantt.label, scheme);

    await page.emulateMedia({ forcedColors: "active" });
    const colours = await readPalette(page);
    await expectCommonForced(grid, colours);
    await gantt.forced(grid, colours);
    await attachShot(page, testInfo, `${gantt.tag}-${scheme}-forced-colours`, gantt.label, grid);

    await page.emulateMedia({ forcedColors: "none" });
    await expectCommonPlain(grid);
    await gantt.plain(grid);
    await attachShot(page, testInfo, `${gantt.tag}-${scheme}-ordinary-colours`, gantt.label, grid);
  }
}

test("the team page's Gantt is drawn in system colours under forced colours and in its own colours without", async ({ page }, testInfo) => {
  await walk(page, testInfo, {
    path: `/teams/${world.teamId}`,
    title: world.teamName,
    label: "Team milestone timeline",
    tag: "team",
    forced: expectTeamForced,
    plain: expectTeamPlain,
  });
});

test("the project page's Gantt is drawn in system colours under forced colours and in its own colours without", async ({ page }, testInfo) => {
  await walk(page, testInfo, {
    path: `/projects/${world.projectId}`,
    title: world.projectName,
    label: "Milestone timeline",
    tag: "project",
    forced: expectProjectForced,
    plain: expectProjectPlain,
  });
});
