// The project outline (/projects/:id/outline, 2.1): the owner builds the breakdown with the keyboard and applies it (a scheduled milestone keeps its dates and takes the
// sum, a new one is created unscheduled with the sum, one the list does not name is listed and untouched); a second apply gives a second version and the first shows what
// changed since; a reader sees it read-only; a reload keeps the draft the page saved by itself; a real pointer drag moves a row with its subtree; an editor opened from
// a row menu keeps the focus; an incomplete leaf blocks the apply. Owns: its own throwaway users, people, team and plan (unique `e2e-outline-*` names, one world a test, the
// dated milestone in 2052), seeded through the API and deleted by the afterEach (the project first: its milestones go with it). The frozen versions are history and stay.
import type { Locator, Page } from "@playwright/test";
import { deleteViaApi, expect, login, rowOperation, test } from "./helpers";
import { addMilestone, type Account, type OutlineWorld, readMilestones, readOutline, saveDraft, seedAppliedOutline, seedOutlineWorld } from "./outlineWorld";

const teardown: string[] = [];
const worlds: OutlineWorld[] = [];
test.afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.api.dispose()));
  await deleteViaApi(teardown.splice(0).reverse());
});

async function newWorld(reader = false): Promise<OutlineWorld> {
  const world = await seedOutlineWorld("e2e-outline", teardown, reader);
  worlds.push(world);
  return world;
}

/** The outline page, as the given login. */
async function openOutline(page: Page, world: OutlineWorld, as: Account): Promise<void> {
  await login(page, as.email, as.password);
  await page.goto(`/projects/${world.projectId}/outline`);
  await expect(page.getByRole("heading", { level: 2, name: "Outline", exact: true })).toBeVisible();
}

const tree = (page: Page) => page.getByRole("treegrid", { name: "Outline breakdown" });
const itemRow = (page: Page, name: string) => tree(page).getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
/** The columns of the grid, in the order of its cells. */
const COLUMN = { name: 0, estimate: 1, priority: 2, milestone: 3 } as const;
const cell = (page: Page, name: string, column: number): Locator => itemRow(page, name).getByRole("gridcell").nth(column);
/** A list entry's row (its name is a field for the owner chain). */
const entryRow = (page: Page, name: string) => page.locator("tr[data-entry-key]").filter({ has: page.getByRole("textbox", { name: `Name of the milestone ${name}` }) });
/** Every cell of the name column, in document order. */
const names = (page: Page) => page.locator('tr[data-node-key] [data-grid-pos$=",0"]');
const saveState = (page: Page) => page.locator("[data-save-state]");
const applyButton = (page: Page) => page.getByRole("button", { name: "Apply to the plan…", exact: true });
const applyDialog = (page: Page) => page.getByRole("dialog", { name: "Apply the outline to the plan" });

/** Types names into the run of new items that Add item (or a keyboard command) opens: Enter commits one and opens the next, Escape ends the run. */
async function typeRun(page: Page, items: string[]): Promise<void> {
  const field = tree(page).getByRole("textbox", { name: "Name of New item" });
  for (const name of items) {
    await expect(field).toBeFocused();
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
    await expect(itemRow(page, name)).toBeVisible();
  }
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tree(page).getByRole("textbox")).toHaveCount(0);
}

/** Enter opens the cell's editor, the text replaces what it held, Enter commits and the focus is back on the cell. */
async function editEstimate(page: Page, name: string, estimate: string): Promise<void> {
  await cell(page, name, COLUMN.estimate).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: `Estimate of ${name}, in man-days` })).toBeFocused();
  await page.keyboard.type(estimate);
  await page.keyboard.press("Enter");
  await expect(cell(page, name, COLUMN.estimate)).toBeFocused();
  await expect(cell(page, name, COLUMN.estimate)).toHaveText(estimate);
}

/** One letter on the priority cell sets it. */
async function setPriority(page: Page, name: string, letter: string, shown: string): Promise<void> {
  await cell(page, name, COLUMN.priority).focus();
  await page.keyboard.press(letter);
  await expect(cell(page, name, COLUMN.priority)).toHaveText(shown);
}

/** Enter opens the milestone cell's select, a choice by its label, Enter commits. */
async function assignTo(page: Page, name: string, label: string): Promise<void> {
  await cell(page, name, COLUMN.milestone).focus();
  await page.keyboard.press("Enter");
  const select = page.getByRole("combobox", { name: `Milestone of ${name}` });
  await expect(select).toBeFocused();
  await select.selectOption({ label });
  await select.press("Enter");
  await expect(cell(page, name, COLUMN.milestone)).toHaveText(label);
}

/** Opens the apply dialog and waits for the server's verdict (its lead sentence). */
async function openApplyDialog(page: Page, summary: string): Promise<Locator> {
  await applyButton(page).click();
  const dialog = applyDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(summary);
  return dialog;
}

test("an owner builds an outline with the keyboard and applies it", async ({ page }) => {
  test.setTimeout(120_000);
  const world = await newWorld();
  await addMilestone(world, "e2e Design", 5, ["2052-01-08", "2052-01-19"]);
  await addMilestone(world, "e2e Legacy", 2);
  await openOutline(page, world, world.owner);

  // The list starts from the project's milestones, linked. Legacy leaves it; Build is new, with a team.
  await expect(entryRow(page, "e2e Design")).toBeVisible();
  await expect(entryRow(page, "e2e Legacy")).toBeVisible();
  await rowOperation(page, "the milestone e2e Legacy", "Remove from the list");
  await expect(entryRow(page, "e2e Legacy")).toHaveCount(0);
  const unlisted = page.getByRole("table", { name: "Milestones of the project that are not in the list" });
  await expect(unlisted).toContainText("e2e Legacy");
  const addEntry = page.getByRole("group", { name: "Add a milestone to the list" });
  await addEntry.getByRole("textbox", { name: "New milestone" }).fill("e2e Build");
  await addEntry.getByRole("combobox", { name: "Team" }).selectOption({ label: world.team });
  await addEntry.getByRole("button", { name: "Add milestone" }).click();
  await expect(entryRow(page, "e2e Build")).toBeVisible();

  // The tree, by keyboard: three items at the top, two sub-items under the first.
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await typeRun(page, ["Frame the design", "Ship the build", "Retire the old tool"]);
  await cell(page, "Frame the design", COLUMN.name).focus();
  await page.keyboard.press("Control+Shift+Enter");
  await typeRun(page, ["Sketch the screens", "Review the sketches"]);
  await expect(itemRow(page, "Frame the design")).toHaveAttribute("aria-level", "1");
  await expect(itemRow(page, "Sketch the screens")).toHaveAttribute("aria-level", "2");
  await expect(names(page)).toHaveText(["Frame the design", "Sketch the screens", "Review the sketches", "Ship the build", "Retire the old tool"]);

  // Estimates, priorities and the milestone of each leaf.
  await editEstimate(page, "Sketch the screens", "3");
  await setPriority(page, "Sketch the screens", "m", "Must");
  await assignTo(page, "Sketch the screens", "e2e Design");
  await editEstimate(page, "Review the sketches", "1.5");
  await setPriority(page, "Review the sketches", "s", "Should");
  await assignTo(page, "Review the sketches", "e2e Design");
  await editEstimate(page, "Ship the build", "2.25");
  await setPriority(page, "Ship the build", "c", "Could");
  await assignTo(page, "Ship the build", "e2e Build");
  await editEstimate(page, "Retire the old tool", "4");
  await assignTo(page, "Retire the old tool", "Won't do");

  // The sums, then the server's verdict once the page has saved by itself.
  await expect(cell(page, "Frame the design", COLUMN.estimate)).toHaveText("4.5");
  await expect(entryRow(page, "e2e Design")).toContainText("M 3 · S 1.5");
  await expect(entryRow(page, "e2e Design")).toContainText("In the plan: 5 man-days");
  await expect(entryRow(page, "e2e Build")).toContainText("C 2.25");
  await expect(saveState(page)).toHaveAttribute("data-save-state", "saved");
  await expect(page.getByText("Nothing is missing: the outline is ready to apply.")).toBeVisible();

  // The apply dialog: what it would do, with the milestone the list does not name.
  const dialog = await openApplyDialog(page, "Milestones to create: 1. To update: 1. To leave as they are: 0.");
  await expect(dialog.getByRole("table", { name: "Milestones the apply would create" })).toContainText("e2e Build");
  await expect(dialog.getByRole("table", { name: "Milestones the apply would create" })).toContainText("2.25 man-days");
  await expect(dialog.getByRole("table", { name: "Milestones the apply would change" })).toContainText("5 → 4.5 man-days");
  await expect(dialog.getByRole("list", { name: "Milestones of the project that the list does not name" })).toContainText("e2e Legacy");
  await expect(dialog).toContainText("Set aside as Won't do: 4 man-days");
  await dialog.getByRole("button", { name: "Apply to the plan", exact: true }).click();
  await expect(dialog).toContainText("Applied as version 1. Milestones created: 1. Updated: 1.");
  await expect(dialog.getByRole("link", { name: "Open version 1" })).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // What the plan holds now: the scheduled milestone keeps its dates and takes the sum, the new one waits unscheduled with its sum, the unlisted one is untouched.
  const milestones = await readMilestones(world);
  expect(milestones.get("e2e Design")).toMatchObject({ estimateMd: 4.5, startDate: "2052-01-08", endDate: "2052-01-19" });
  expect(milestones.get("e2e Build")).toMatchObject({ estimateMd: 2.25, startDate: null, endDate: null });
  expect(milestones.get("e2e Legacy")).toMatchObject({ estimateMd: 2, startDate: null, endDate: null });
  await expect(page.getByRole("table", { name: "Versions of the outline" }).getByRole("link", { name: "Version 1" })).toBeVisible();
});

test("a review and a second apply give two versions and the first shows what changed", async ({ page }) => {
  const world = await newWorld();
  await seedAppliedOutline(world);
  await openOutline(page, world, world.owner);

  // The review: one estimate changes, so Alpha's sum does (4.5 to 6.5) and a second apply freezes version 2.
  await editEstimate(page, "Sketch the screens", "5");
  const dialog = await openApplyDialog(page, "Milestones to create: 0. To update: 1. To leave as they are: 1.");
  await expect(dialog.getByRole("table", { name: "Milestones the apply would change" })).toContainText("4.5 → 6.5 man-days");
  await dialog.getByRole("button", { name: "Apply to the plan", exact: true }).click();
  await expect(dialog).toContainText("Applied as version 2. Milestones created: 0. Updated: 1.");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  expect((await readMilestones(world)).get("e2e Alpha")).toMatchObject({ estimateMd: 6.5 });

  const versions = page.getByRole("table", { name: "Versions of the outline" });
  await expect(versions.getByRole("link", { name: "Version 2" })).toBeVisible();
  await versions.getByRole("link", { name: "Version 1" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Version 1", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Changes since" })).toBeVisible();
  await expect(page.getByText("The outline differs from this version.")).toBeVisible();
  const items = page.getByRole("table", { name: "Items that differ from this version" });
  await expect(items).toContainText("Sketch the screens");
  await expect(items).toContainText("Estimate: 3 → 5");
  await expect(page.getByLabel("Changed only")).toBeChecked();
  const entries = page.getByRole("table", { name: "Milestones of the list, then and now" });
  await expect(entries).toContainText("4.5");
  await expect(entries).toContainText("6.5");
  // The frozen tree is the version's own, read-only.
  await expect(cell(page, "Sketch the screens", COLUMN.estimate)).toHaveText("3");
  await expect(tree(page)).toHaveAttribute("aria-readonly", "true");
});

test("a reader sees the outline read-only", async ({ page }) => {
  const world = await newWorld(true);
  const { version } = await seedAppliedOutline(world);
  const reader = world.reader as Account;
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/outline")) writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  await openOutline(page, world, reader);

  await expect(page.getByText("You can read this outline.")).toBeVisible();
  await expect(tree(page)).toHaveAttribute("aria-readonly", "true");
  await expect(cell(page, "Sketch the screens", COLUMN.estimate)).toHaveText("3");
  await expect(page.getByText("Nothing is missing: the outline is ready to apply.")).toBeVisible();
  // Nothing to edit with: no apply, no toolbar, no grips, no row menus, no fields in the tree or the list.
  await expect(applyButton(page)).toHaveCount(0);
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  await expect(page.locator("[data-outline-handle]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Operations for/ })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Add a milestone to the list" })).toHaveCount(0);
  await expect(page.locator("tr[data-entry-key] input")).toHaveCount(0);
  // The keys do nothing: Enter and a typed letter open no editor, Delete removes nothing.
  await cell(page, "Sketch the screens", COLUMN.name).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.type("x");
  await page.keyboard.press("Delete");
  await expect(tree(page).getByRole("textbox")).toHaveCount(0);
  await expect(itemRow(page, "Sketch the screens")).toBeVisible();
  // The versions are read by everyone.
  const link = page.getByRole("table", { name: "Versions of the outline" }).getByRole("link", { name: `Version ${version.number}` });
  await link.click();
  await expect(page.getByRole("heading", { level: 2, name: `Version ${version.number}`, exact: true })).toBeVisible();
  await expect(page.locator("[data-outline-handle]")).toHaveCount(0);
  expect(writes, "a reader writes nothing").toEqual([]);
});

test("a reload keeps the draft the page saved by itself", async ({ page }) => {
  const world = await newWorld();
  await login(page, world.owner.email, world.owner.password);
  // The way in is the project page's own link.
  await page.goto(`/projects/${world.projectId}`);
  await expect(page.getByRole("heading", { level: 2, name: world.project })).toBeVisible();
  await page.getByRole("link", { name: "Outline", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${world.projectId}/outline$`));
  await expect(page.getByRole("heading", { level: 2, name: "Outline", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await typeRun(page, ["Remember me"]);
  await editEstimate(page, "Remember me", "2.5");
  await expect(saveState(page)).toHaveAttribute("data-save-state", "saved");
  expect((await readOutline(world)).nodes.map((node) => node.name)).toEqual(["Remember me"]);

  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: "Outline", exact: true })).toBeVisible();
  await expect(itemRow(page, "Remember me")).toBeVisible();
  await expect(cell(page, "Remember me", COLUMN.estimate)).toHaveText("2.5");
  await expect(saveState(page)).toHaveAttribute("data-save-state", "saved");
});

test("a pointer drag moves a row with everything below it and the move is saved", async ({ page }) => {
  const world = await newWorld();
  await saveDraft(world, {
    nodes: [
      { name: "Alpha item", level: 1 },
      { name: "Bravo item", level: 1 },
      { name: "Bravo sub-item", level: 2 },
      { name: "Charlie item", level: 1 },
    ],
  });
  await openOutline(page, world, world.owner);
  await expect(names(page)).toHaveText(["Alpha item", "Bravo item", "Bravo sub-item", "Charlie item"]);

  // Grab Bravo's grip, pass the 5 px activation, then one indent step (16 px) to the right on the same line: it becomes Alpha's last child, its sub-item a level deeper.
  const grip = page.getByRole("button", { name: "Drag “Bravo item” with everything below it" });
  const box = await grip.boundingBox();
  if (box === null) throw new Error("the grip has no box");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 8, y, { steps: 4 });
  await page.mouse.move(x + 20, y, { steps: 6 });
  await expect(page.locator("[data-outline-drop]")).toHaveAttribute("data-drop-level", "2");
  await expect(itemRow(page, "Bravo item")).toHaveAttribute("data-held", "true");
  const saved = page.waitForResponse((response) => response.request().method() === "PUT" && /\/api\/v1\/projects\/\d+\/outline$/.test(response.url()));
  await page.mouse.up();

  // Said in the page's status region (a later "Saved." replaces it), then the levels and the order.
  await expect(page.getByRole("status").filter({ hasText: "“Bravo item” moved: level 2" })).toBeAttached();
  await expect(itemRow(page, "Bravo item")).toHaveAttribute("aria-level", "2");
  await expect(itemRow(page, "Bravo sub-item")).toHaveAttribute("aria-level", "3");
  await expect(itemRow(page, "Alpha item")).toHaveAttribute("aria-level", "1");
  await expect(itemRow(page, "Charlie item")).toHaveAttribute("aria-level", "1");
  await expect(names(page)).toHaveText(["Alpha item", "Bravo item", "Bravo sub-item", "Charlie item"]);
  expect((await saved).status()).toBe(200);
  await expect(saveState(page)).toHaveAttribute("data-save-state", "saved");
  expect((await readOutline(world)).nodes.map((node) => `${node.level} ${node.name}`)).toEqual(["1 Alpha item", "2 Bravo item", "3 Bravo sub-item", "1 Charlie item"]);
});

test("an editor opened from the row menu keeps the focus after the menu has closed", async ({ page }) => {
  const world = await newWorld();
  await saveDraft(world, { nodes: [{ name: "Existing item", level: 1 }] });
  await openOutline(page, world, world.owner);

  // "Add an item below": Mantine returns the focus to the kebab as the menu leaves; the new name field must still be open and hold the focus afterwards.
  await rowOperation(page, "Existing item", "Add an item below");
  await expect(page.getByRole("menu")).toHaveCount(0);
  const field = tree(page).getByRole("textbox", { name: "Name of New item" });
  await expect(field).toBeVisible();
  await expect(field).toBeFocused();
  await page.keyboard.type("Typed from the menu");
  await page.keyboard.press("Enter");
  await expect(itemRow(page, "Typed from the menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tree(page).getByRole("textbox")).toHaveCount(0);

  // The same for "Rename".
  await rowOperation(page, "Typed from the menu", "Rename");
  await expect(page.getByRole("menu")).toHaveCount(0);
  const rename = tree(page).getByRole("textbox", { name: "Name of Typed from the menu" });
  await expect(rename).toBeFocused();
  await page.keyboard.type("Renamed from the menu");
  await page.keyboard.press("Enter");
  await expect(itemRow(page, "Renamed from the menu")).toBeVisible();
  await expect(saveState(page)).toHaveAttribute("data-save-state", "saved");
  expect((await readOutline(world)).nodes.map((node) => node.name)).toEqual(["Existing item", "Renamed from the menu"]);
});

test("an incomplete leaf blocks the apply and the dialog offers no confirm", async ({ page }) => {
  const world = await newWorld();
  await addMilestone(world, "e2e Alpha", 4);
  await saveDraft(world, {
    nodes: [
      { name: "Unplaced leaf", level: 1, estimateMd: 1 },
      { name: "Leaf without estimate", level: 1, entry: "e2e Alpha" },
    ],
  });
  await openOutline(page, world, world.owner);

  // What's missing names both leaves, and Show moves the focus to the row.
  const unplaced = "“Unplaced leaf” is not assigned to a milestone or to Won't do";
  await expect(page.getByText(unplaced)).toBeVisible();
  await expect(page.getByText("“Leaf without estimate” is assigned to a milestone but has no estimate")).toBeVisible();
  await page.getByRole("button", { name: `Show: ${unplaced}` }).click();
  await expect(cell(page, "Unplaced leaf", COLUMN.name)).toBeFocused();

  const dialog = await openApplyDialog(page, "Milestones to create: 0.");
  await expect(dialog.getByText("The outline cannot be applied yet")).toBeVisible();
  await expect(dialog).toContainText(unplaced);
  await expect(dialog.getByRole("button", { name: "Apply to the plan", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(applyButton(page)).toBeFocused();
  // Nothing was written to the plan.
  expect((await readMilestones(world)).get("e2e Alpha")).toMatchObject({ estimateMd: 4 });
});
