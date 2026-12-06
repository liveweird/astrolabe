// What the four accessibility specs (accessibility.spec.ts, accessibility-detail.spec.ts, accessibility-integrations.spec.ts, accessibility-baselines.spec.ts) share: the scan assert and the
// tracked POST of a world's rows. They are four files, not one, so the four Playwright workers share the axe sweep (one file is one worker's serial unit: Astrolabe WHY 4 in
// `.claude/docs/build-times.md`); each file's describes own worlds of their own, so no state is shared between the files.
import type { APIRequestContext, Page } from "@playwright/test";
import { axeViolations, expect } from "./helpers";

// No waivers: the theme's text/dimmed/ink tokens are AA-tested in web/src/theme.test.ts, so
// the color-contrast rule runs for real here. Fix a finding at the token level — never by patching single elements.
export async function scan(page: Page, include?: string): Promise<void> {
  // Keep the assert readable on failure: one line per violation with the offending nodes.
  expect(await axeViolations(page, include)).toEqual([]);
}

/** POST a row as the admin and register its delete path (`tear` + id) in `paths`, in creation order. */
export async function createTracked(api: APIRequestContext, paths: string[], path: string, data: object, tear: string): Promise<number> {
  const created = await api.post(path, { data });
  expect(created.status(), await created.text()).toBe(201);
  const id = ((await created.json()) as { id: number }).id;
  paths.push(`${tear}/${id}`);
  return id;
}
