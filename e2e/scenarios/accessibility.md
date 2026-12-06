# Accessibility smoke (axe, WCAG A/AA), part 1: the list pages, the shell, the person page

- **Spec**: [tests/accessibility.spec.ts](../tests/accessibility.spec.ts) (the shared `scan` and `createTracked`: [tests/accessibilityShared.ts](../tests/accessibilityShared.ts))
- **Actors**: the seed administrator (`admin@astrolabe.local`) for the authenticated pages; an anonymous visitor for the login screen.
- **Owns** (exclusive server-side state): nothing for the list, form and shell scans (read-only); for the person page, one person with a team they manage and a work stream, a program and a project they own (unique `e2e-axe-person-*` names), created in that describe's beforeAll and deleted in its afterAll (children first).

Part 1 of 4 of the accessibility smoke (the others: [accessibility-detail](accessibility-detail.md), [accessibility-integrations](accessibility-integrations.md), [accessibility-baselines](accessibility-baselines.md)); the four spec files exist so the Playwright workers share the axe sweep (`.claude/docs/build-times.md`, Astrolabe WHY 4). The registered template-title exception (see README.md) holds for each: one `test()` per page is generated from a list, so a section stands in for each list.

## Scenario: login screen has no WCAG A/AA violations

1. An anonymous visitor opens `/login` and waits for the sign-in form.
   - *Expected*: an axe scan (WCAG 2.0/2.1 A+AA, `color-contrast` included) reports zero
     violations.


## Scenario: `<path>` has no WCAG A/AA violations

1. The admin signs in, opens `<path>`, and waits for its heading and for its data (no shared loader left, then a body row of the page's own table - a
   data row or the empty-state row - or, on Home, both figure groups filled; a form or static page waits for the heading and the loader only).
   - *Expected*: an axe scan (same tags) reports zero violations.

The list covers the Home page, the Projects page (1.29: the bare page, its picker closed; the empty state of a plan with projects or without), the Teams page (1.32: with the load figures of the retired Team load page; the table, or the empty sentence), the Capacity pools registry (its table; the describe below adds a second pool), the People list, the Users list and its create form, the
ADMIN feature-flags screen, Change password, the Changelog and the Public holidays page (the current year's table or its empty state;
the page with a full table is scanned by `public-holidays.spec.ts`) — see
`tests/accessibility.spec.ts`'s `AUTHED_PAGES` list for the current set.

It scans the person page `/people/:id` of the fixture person (1.37: `/people/:id with the team they manage and what they own has no WCAG A/AA violations`, light and dark; a describe of its own with one throwaway person who manages a team and owns a work stream, a program and a project, so the page waits for the four lists, "Teams managed", "Work streams owned", "Programs owned" and "Projects owned", each with a link row, and the scan covers the lists, the team swatch, the links and the dimmed parent tail).


## Scenario: `<path>` has no WCAG A/AA violations in the dark scheme

1. The browser context emulates the dark colour scheme (Playwright `colorScheme: "dark"`; the
   app's `auto` default follows it). The admin signs in, opens `<path>` (the same list as above)
   and waits for its heading and for its data, as above.
   - *Expected*: `<html>` carries `data-mantine-color-scheme="dark"` — the scan really runs in the
     dark palette — and an axe scan (same tags, `color-contrast` included) reports zero violations.

## Scenario: login screen has no WCAG A/AA violations in the dark scheme

1. An anonymous visitor with the dark scheme emulated opens `/login` and waits for the sign-in form.
   - *Expected*: the dark scheme is on `<html>` and the axe scan reports zero violations.

## Scenario: the open account menu has no WCAG A/AA violations

1. The admin signs in, opens `/`, waits for the Home heading and opens the header's account menu.
   - *Expected*: the menu (a portal'd `role="menu"`, in the DOM only while open) is visible and has settled at full opacity (axe measures contrast against a fade-in's partial opacity), its
     first item "English" holds the focus, the admin's email shows in the identity block (the identity query has landed: no "—" placeholders), `<html>` carries the light scheme and an axe scan of the whole page (same tags, `color-contrast` included) reports zero violations: the identity block, the language items,
     the theme items, the Changelog link, the telemetry toggle and the red Sign out item.
2. The admin presses Escape.
   - *Expected*: the menu leaves the DOM and the focus returns to the account-menu trigger.

## Scenario: the open account menu has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: `<html>` carries the dark scheme and the scan reports zero violations.

## Scenario: the open page description has no WCAG A/AA violations

1. The admin signs in, opens `/`, waits for the Home heading and presses the header's info button "About this page: Home".
   - *Expected*: a dialog of that name (a portal'd `role="dialog"`, in the DOM only while open) is visible and has settled at full opacity, `<html>` carries the light scheme and an axe scan of the whole page (same tags, `color-contrast` included) reports zero violations.
2. The admin presses Escape.
   - *Expected*: the dialog leaves the DOM and the focus returns to the info button.

## Scenario: the open page description has no WCAG A/AA violations in the dark scheme

1. The same with the dark scheme emulated.
   - *Expected*: `<html>` carries the dark scheme and the scan reports zero violations.

## Scenario: the app shell at a mobile width has no WCAG A/AA violations

1. The browser viewport is 390x844. The admin signs in, opens `/` and waits for the Home heading.
   - *Expected*: the header's burger is visible with the accessible name "Toggle navigation" (it is
     the only control that opens the nav drawer at this width), `<html>` carries the light scheme
     and an axe scan (same tags, `color-contrast` included) reports zero violations.

## Scenario: the app shell at a mobile width has no WCAG A/AA violations in the dark scheme

1. The same at 390x844 with the dark scheme emulated.
   - *Expected*: the burger is visible by name, `<html>` carries the dark scheme and the axe scan
     reports zero violations.

## Not covered here (and why)

- **Interactive journeys mid-flight** (the one-time password reveal, a confirm mid-transition)
  — those need the journey that produces them; covered by their own journey specs where
  reachable through the ordinary flow.
- **The opened mobile nav drawer** — only the closed shell (header + page) is scanned at the phone
  width; the drawer's slide-in transition makes contrast measurement racy.
- **Modals and detail pages in the dark scheme** — the dark pass covers the page sets above and the
  Plan page with rows, not the overlays or the fixture team's detail pages.
- **Colour tokens themselves** — the ratios are pinned in `web/src/theme.test.ts`; axe here
  verifies the rendered pages honour them.
