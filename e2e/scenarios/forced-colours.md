# The Gantt under forced colours (2.8.0)

- **Spec**: [tests/forced-colours.spec.ts](../tests/forced-colours.spec.ts) (the world is the accessibility fixture, seeded by [tests/accessibilityWorld.ts](../tests/accessibilityWorld.ts))
- **Actors**: the seed administrator (`admin@astrolabe.local`) and its API context (the seeding).
- **Owns** (exclusive server-side state): the fixture world of `accessibilityWorld.ts` (a team with one capacity period of 0.5 MD/week and a WIP limit of 1, its plan, a violated link, the chain and the other team's ghost milestone, the open-proposal pair; unique `e2e-axe-*` names, dated in 2026), plus three rows on top of it: a milestone `e2e-fc-idle-*` of the fixture project and team scheduled 2026-05-04..08 (an idle gap of three weeks after the fixture milestone, which ends 2026-04-10), a second capacity period of the team from 2026-04-13 at 10 MD/week (the idle milestone's week is loaded and not over capacity) and a finish-to-start link from the second project to the fixture project (the fixture project gets its summary row). All of it is created through the API in the beforeAll and deleted in the afterAll, children first; the milestone, the period and the link go with the project or team they hang on. It writes no holiday and never ranks a project.

Chromium's `forcedColors` emulation stands in for Windows High Contrast (real themes and Firefox are not walked). Every assertion reads the COMPUTED style of the part and compares it to a structure (an opt-out, a gradient, a border style, a dash pattern) or to the emulated system colour read from a probe element (`Canvas`, `CanvasText`, `Highlight`), never to a literal colour. Each test reloads the page once per colour scheme (light, then dark), so the page boots in the emulated scheme, switches the Gantt to Month zoom, and attaches four screenshots of the Gantt's scroll region (scrolled to the idle band): forced colours on and off, in each scheme. Today's line is always in the DOM (the project and team pages' range includes today), so it is read where it is; the 2026 data may lie months from where the page opens, so the screenshots scroll to the data, not to today.

## Scenario: the team page's Gantt is drawn in system colours under forced colours and in its own colours without

1. The administrator opens the fixture team's page, picks Month zoom and turns `forcedColors: "active"` on (light, then, after a reload, dark).
   - *Expected*: a body row's track has `forced-color-adjust: none` and a gradient background image (the weekend hatch); today's line is the `Highlight` colour at opacity 1; the idle milestone's start handle has a 1 px solid `CanvasText` border on a `Canvas` face; its body opts out of the forcing with a 1 px solid `CanvasText` border.
   - *Expected*: in the load strip an overloaded week's column is a gradient (a hatch) and a week that is not over capacity has no background image; the idle band is a gradient that opts out of the forcing; a plain dependency arrow's stroke is `CanvasText` and the violated arrow has a dash pattern.
2. They turn the emulation off.
   - *Expected*: the track is back to `forced-color-adjust: auto`, today's line has its ordinary opacity (0.55), the handle and the body have no border, the overloaded column has no background image and the violated arrow has no dash pattern.
3. Each of the four states (light and dark, forced and ordinary) is attached as a screenshot.

## Scenario: the project page's Gantt is drawn in system colours under forced colours and in its own colours without

1. The administrator opens the fixture project's page, picks Month zoom and turns `forcedColors: "active"` on (light, then, after a reload, dark).
   - *Expected*: the same track, today's line, handle and filled body as on the team page.
   - *Expected*: the summary bar's body is left to the forcing (`forced-color-adjust: auto`); the drift band's edge is dotted in `CanvasText`; the idle band is a gradient that opts out of the forcing; the ghost bar's body opts out and has a dashed `CanvasText` edge; the violated arrow has a dash pattern.
2. They turn the emulation off.
   - *Expected*: the same ordinary values as on the team page, the drift band's edge back to dashed and the violated arrow without a dash pattern.
3. Each of the four states is attached as a screenshot.
