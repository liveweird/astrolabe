import { accountMenu, axeViolations, expect, login, test } from "./helpers";

const REFRESH_PATH = "/api/v1/refresh";

const TUTORIAL_GROUPS = [
  { section: "Overview", pages: ["Home"] },
  { section: "Planning", pages: ["Plan", "Roadmap", "Projects", "Baselines"] },
  { section: "Teams and capacity", pages: ["Teams", "Capacity pools", "People", "Public holidays"] },
  { section: "Integrations", pages: ["Deviations", "Jira", "Flow"] },
  { section: "Administration", pages: ["Users", "Feature flags"] },
] as const;

async function readyDialog(page: Parameters<typeof accountMenu>[0], title: string) {
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await expect(dialog).toHaveCSS("opacity", "1");
  return dialog;
}

async function openTutorialLibrary(page: Parameters<typeof accountMenu>[0]) {
  await accountMenu(page).click();
  await page.getByRole("menuitem", { name: "Tutorials", exact: true }).click();
  return readyDialog(page, "Tutorials");
}

async function tutorialStep(page: Parameters<typeof accountMenu>[0], current: number, total: number) {
  const step = page.getByRole("dialog");
  await expect(step).toBeVisible();
  await expect(step).toHaveAccessibleName(/\S/);
  await expect(step.getByText(`Step ${current} of ${total}`, { exact: true })).toBeVisible();
  return step;
}

async function finishTutorial(page: Parameters<typeof accountMenu>[0], total: number) {
  for (let current = 1; current < total; current += 1) {
    const step = await tutorialStep(page, current, total);
    await step.getByRole("button", { name: "Next", exact: true }).click();
  }
  const last = await tutorialStep(page, total, total);
  await last.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("the tutorial library mirrors every visible sidebar section and the quick tour works on a phone", async ({ page }) => {
  await login(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/v1/") && request.method() !== "GET" && url.pathname !== REFRESH_PATH) {
      writes.push(`${request.method()} ${url.pathname}`);
    }
  });

  for (const { section, pages } of TUTORIAL_GROUPS) {
    const sidebarGroup = page.getByRole("group", { name: section, exact: true });
    await expect(sidebarGroup.getByRole("link")).toHaveCount(pages.length);
    for (const name of pages) await expect(sidebarGroup.getByRole("link", { name, exact: true })).toBeVisible();
  }

  await page.setViewportSize({ width: 320, height: 844 });
  const header = page.getByRole("banner");
  const tutorialButton = header.getByRole("button", { name: "Start tutorial", exact: true });
  const searchButton = header.getByRole("button", { name: "Search and jump to…", exact: true });
  await expect.poll(async () => {
    const [tutorialBox, searchBox, accountBox] = await Promise.all([
      tutorialButton.boundingBox(),
      searchButton.boundingBox(),
      accountMenu(page).boundingBox(),
    ]);
    return Boolean(
      tutorialBox && searchBox && accountBox &&
      tutorialBox.x + tutorialBox.width <= searchBox.x &&
      searchBox.x + searchBox.width <= accountBox.x &&
      accountBox.x + accountBox.width <= 320,
    );
  }).toBe(true);

  const library = await openTutorialLibrary(page);
  expect(await axeViolations(page, '[role="dialog"]')).toEqual([]);
  await expect(library.getByRole("button", { name: "Quick app tour", exact: true })).toBeVisible();
  for (const { section, pages } of TUTORIAL_GROUPS) {
    const libraryGroup = library.getByRole("heading", { name: section, exact: true }).locator("..");
    await expect(libraryGroup.getByRole("button")).toHaveCount(pages.length);
    for (const name of pages) await expect(libraryGroup.getByRole("button", { name, exact: true })).toBeVisible();
  }

  const startingUrl = page.url();
  await library.getByRole("button", { name: "Quick app tour", exact: true }).click();
  let step = await tutorialStep(page, 1, 4);
  await expect(step.getByRole("button", { name: "Next", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(step.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await step.getByRole("button", { name: "Next", exact: true }).click();
  step = await tutorialStep(page, 2, 4);
  await step.getByRole("button", { name: "Back", exact: true }).click();
  await tutorialStep(page, 1, 4);
  await finishTutorial(page, 4);
  expect(page.url()).toBe(startingUrl);

  await page.goto("/changelog");
  const libraryButton = header.getByRole("button", { name: "Tutorials", exact: true });
  await libraryButton.click();
  await readyDialog(page, "Tutorials");
  await page.keyboard.press("Escape");
  await expect(libraryButton).toBeFocused();
  expect(writes).toEqual([]);
});

test("a page tutorial can switch guides, survives replay, and localizes its visual aid", async ({ page }, testInfo) => {
  await login(page);
  await page.goto("/plan");
  await expect(page.getByRole("heading", { name: "Plan", exact: true })).toBeVisible();

  const header = page.getByRole("banner");
  const launcher = header.getByRole("button", { name: "Start tutorial", exact: true });
  await launcher.click();
  const step = await tutorialStep(page, 1, 3);
  await expect(step.getByRole("button", { name: "Next", exact: true })).toBeFocused();

  await step.getByRole("button", { name: "All tutorials", exact: true }).click();
  const library = await readyDialog(page, "Tutorials");
  await library.getByRole("button", { name: "Roadmap", exact: true }).click();
  await expect(page).toHaveURL(/\/roadmap\?mode=prioritization$/);
  await tutorialStep(page, 1, 3);

  await page.goBack();
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(launcher).toBeFocused();

  await launcher.click();
  await tutorialStep(page, 1, 3);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(launcher).toBeFocused();

  await page.evaluate(() => localStorage.setItem("astrolabe.lang", "pl"));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/plan");
  const polishLauncher = header.getByRole("button", { name: "Uruchom samouczek", exact: true });
  await polishLauncher.click();
  const polishStep = page.getByRole("dialog");
  await expect(polishStep.getByText("Krok 1 z 3", { exact: true })).toBeVisible();
  await polishStep.getByRole("button", { name: "Dalej", exact: true }).click();
  await expect(polishStep.getByText("Krok 2 z 3", { exact: true })).toBeVisible();
  await expect(polishStep.getByRole("figure", { name: "Hierarchia planu", exact: true })).toBeVisible();
  await expect(page.getByTestId("floater")).toHaveCSS("opacity", "1");
  expect(await axeViolations(page, '[role="dialog"]')).toEqual([]);
  await testInfo.attach("Polish Plan tutorial at 320 px in dark mode", {
    body: await polishStep.screenshot(), contentType: "image/png",
  });
  await polishStep.getByRole("button", { name: "Zamknij", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goto("/projects/999999999");
  await expect(header.getByRole("button", { name: "Uruchom samouczek", exact: true })).toBeVisible();
});
