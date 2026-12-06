# Accessibility smoke (axe, WCAG A/AA), part 4: the baselines, the capacity pools and the project outline

- **Spec**: [tests/accessibility-baselines.spec.ts](../tests/accessibility-baselines.spec.ts) (the outline world: `outlineWorld.ts`)
- **Actors**: the seed administrator (`admin@astrolabe.local`).
- **Owns** (exclusive server-side state): for the baseline scans, a world and a baseline of their own (a team, a person, a work stream, a program, a project, four milestones and one baseline taken after the plan existed, unique `e2e-axe-bl-*` names, dated in 2026), created in that describe's beforeAll (the plan is re-planned under the baseline there) and deleted in its afterAll, the baseline first (a soft delete); the row-menu scan ranks the fixture project through the API and unranks it again in a `finally`. For the capacity pools scans, two pools of their own (`e2e-axe-pool-*`: non-default pools of its own, which any spec may create and delete; the default is never moved and the pools are deleted last in the afterAll) and a team with one capacity period (10 MD/week from 2026-02-02, split 60/40), a person, a work stream, a program, a project in the second pool and one 5 MD milestone scheduled 2026-02-02..06, created in that describe's beforeAll and deleted in its afterAll. For the project outline scans (2.1), a world of its own (a team, a person, a work stream, a program, a project with two milestones and a draft outline applied once through the API and edited again, unique `e2e-axe-outline-*` names, no dates), created in that describe's beforeAll and deleted in its afterAll (the frozen version stays, on a soft-deleted project).

Part 4 of 4 of the accessibility smoke (the others: [accessibility](accessibility.md), [accessibility-detail](accessibility-detail.md), [accessibility-integrations](accessibility-integrations.md)); the four spec files exist so the Playwright workers share the axe sweep (`.claude/docs/build-times.md`, Astrolabe WHY 4). The registered template-title exception (see README.md) holds for each: one `test()` per page is generated from a list, so a section stands in for each list.

## The baseline scans

It scans the baselines (v0.9; a describe of its own with its own world and baseline, light and dark): `/baselines with a row has no WCAG A/AA violations` (the registry table with the fixture baseline's row, its link and the Take baseline button), `/baselines/:id has no WCAG A/AA violations` (the comparison page, narrowed with the Project filter to the fixture project: the totals badges, the project row with its orange "Later" badge, the moved, new and removed milestone rows) and `/teams/:id with a baseline picked has no WCAG A/AA violations` (the pick stored in the browser before the page loads; the picker, the shadow bars under the moved milestone and the two appended rows "(unscheduled since the baseline)" and "(removed)", the Movement table open with its "Later" and "New" badges); the world is re-planned after the baseline is taken so every row kind exists.
The baseline world is scanned on three more pages, light and dark (the baseline pick and the program pick are stored in the browser before the page loads, the program pick narrowing a stack that holds the sample plan to the fixture program): `/roadmap with a baseline picked has no WCAG A/AA violations`, `/roadmap overview with a baseline picked has no WCAG A/AA violations` (the fixture program opened) and `/projects/:id with a baseline picked has no WCAG A/AA violations` (the shadow bars, the totals line on the plan pages, the Movement section on the project page).
It scans the OPEN row menus (`the open row menus of the Teams list, the Baselines list and the roadmap timeline have no WCAG A/AA violations`, light and dark): a Mantine menu dropdown only exists in the DOM while open, so a scan of a page with its menus closed never sees it.

## Scenario: /roadmap with a baseline picked has no WCAG A/AA violations

1. The admin signs in; the browser stores the fixture baseline as the timeline's baseline pick and the fixture program as the planning program pick, then opens `/roadmap` and waits for the Roadmap timeline.
   - *Expected*: the fixture project's link is visible, the Baseline picker shows the fixture baseline, at least one shadow bar (`data-tone="baseline"`) is attached, the baseline totals line (`role="note"`) is visible, `<html>` carries the light scheme and an axe scan (same tags, `color-contrast` included) reports zero violations.

## Scenario: /roadmap with a baseline picked has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: the dark scheme is on `<html>` and the axe scan reports zero violations.

## Scenario: /roadmap overview with a baseline picked has no WCAG A/AA violations

1. The admin signs in with the same two stored picks, opens `/roadmap?mode=overview` and opens the fixture program's chevron.
   - *Expected*: the fixture project's link is visible, the Baseline picker shows the fixture baseline, a shadow bar is attached, the totals line (`role="note"`) is visible and the axe scan reports zero violations.

## Scenario: /roadmap overview with a baseline picked has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: the dark scheme is on `<html>` and the axe scan reports zero violations.

## Scenario: /projects/:id with a baseline picked has no WCAG A/AA violations

1. The admin signs in with the stored picks and opens the fixture project's page.
   - *Expected*: the project heading and the Milestone timeline are visible, the Baseline picker shows the fixture baseline, a shadow bar is attached, the heading "Movement vs baseline <name>" is visible and the axe scan reports zero violations.

## Scenario: /projects/:id with a baseline picked has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: the dark scheme is on `<html>` and the axe scan reports zero violations.

## Scenario: the open row menus of the Teams list, the Baselines list and the roadmap timeline have no WCAG A/AA violations

1. The fixture project is ranked through the API for the scan (and unranked again at the end, so the shared ranking is as the other specs expect it). The admin signs in, opens `/teams`, narrows the list to the fixture team with the Name filter and opens that row's "Operations for <team>" menu.
   - *Expected*: the menu is visible and has settled at full opacity (axe measures contrast against a fade-in's partial opacity), and an axe scan of the whole page reports zero violations: the dropdown holds only menu items (no focus placeholder), the red Delete item clears AA on the dropdown, and every item's accessible name contains its visible text. Escape closes the menu, the kebab that opened it has the focus again (a keyboard user is not sent back to the top of the document), and only then does the next menu open.
2. The admin opens `/baselines` and opens the fixture baseline's "Operations for <baseline>" menu (Rename, Delete).
   - *Expected*: the same: zero violations.
3. The admin opens `/roadmap` (narrowed by the program pick to the fixture program) and opens the fixture project's row menu (Move up, Move down, Move to top, Move to bottom, Unrank, the target-window items, Open project; the first four disabled on the single ranked row).
   - *Expected*: the same: zero violations.

## Scenario: the open row menus of the Teams list, the Baselines list and the roadmap timeline have no WCAG A/AA violations in the dark scheme

1. The same three menus with the dark scheme emulated.
   - *Expected*: `<html>` carries the dark scheme and every scan reports zero violations (the dropdown is dark-6; the destructive ink and its hover tint are the theme's dark tokens).

## Scenario: /capacity-pools with two pools has no WCAG A/AA violations

1. The admin signs in and opens `/capacity-pools`; the describe's world has two pools of its own beside the registry's default.
   - *Expected*: the heading is visible, both pools' rows are listed, exactly one "Default" badge is drawn, `<html>` carries the light scheme and an axe scan (same tags, `color-contrast` included) reports zero violations.

## Scenario: /capacity-pools with two pools has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: the dark scheme is on `<html>` and the axe scan reports zero violations.

## Scenario: the capacity period modal with the split between pools has no WCAG A/AA violations

1. The admin opens the world's team page and chooses **Edit the period from 2026-02-02** in the capacity table's row menu.
   - *Expected*: the dialog has settled at full opacity, its "Split between pools" group is visible with the two pools' fields at "60 %" and "40 %", and an axe scan of the dialog reports zero violations.

## Scenario: the capacity period modal with the split between pools has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: the dark scheme is on `<html>` and the scan of the dialog reports zero violations.

## Scenario: /teams/:id with the Load picker on a pool has no WCAG A/AA violations

1. The admin opens the world's team page (10 MD/week split 60/40, one 5 MD milestone in pool B in the week of 2026-02-02), picks pool B in the **Load** picker and presses **Show the weekly figures**.
   - *Expected*: the picker reads pool B's name, the strip's cell of that week is overloaded (B's share is 4), the weekly table has a "Pools" column and the week's row says "Pool over its share", and an axe scan reports zero violations.

## Scenario: /teams/:id with the Load picker on a pool has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: the dark scheme is on `<html>` and the axe scan reports zero violations.

## Scenario: /projects/:id/outline in edit mode has no WCAG A/AA violations

1. The admin opens the outline page of the world (a tree with a parent, leaves with priorities and milestones and a Won't do leaf; a list with a new milestone; the Versions table) and waits for the grid, the toolbar's **Add item**, the drag grips and the Versions table.
   - *Expected*: an axe scan reports zero violations.

## Scenario: /projects/:id/outline in edit mode has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: the dark scheme is on `<html>` and the axe scan reports zero violations.

## Scenario: the open outline apply dialog has no WCAG A/AA violations

1. The admin opens the outline page and presses **Apply to the plan…**; the dialog reads one milestone to create, one to update, one left as it is, with the milestone the list does not name and the Won't do line.
   - *Expected*: once the dialog has settled (full opacity) an axe scan scoped to the dialog reports zero violations.

## Scenario: the open outline apply dialog has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: the dark scheme is on `<html>` and the scoped axe scan reports zero violations.

## Scenario: /projects/:id/outline/versions/:id has no WCAG A/AA violations

1. The admin opens version 1 of the world's outline (the frozen tree, what the apply did, "Changes since" with an item that differs) and waits for the two tables.
   - *Expected*: an axe scan reports zero violations.

## Scenario: /projects/:id/outline/versions/:id has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: the dark scheme is on `<html>` and the axe scan reports zero violations.
