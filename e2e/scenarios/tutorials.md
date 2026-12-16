# Guided tutorials

- **Spec**: [tests/tutorials.spec.ts](../tests/tutorials.spec.ts)
- **Actors**: the seed administrator (`admin@astrolabe.local`)
- **Owns** (exclusive server-side state): nothing — read-only

## Scenario: the tutorial library mirrors every visible sidebar section and the quick tour works on a phone

1. The administrator signs in and reads every visible section and link in the sidebar.
   - *Expected*: Overview, Planning, Teams and capacity, Integrations, and Administration expose
     all fourteen navigation destinations available to an administrator.
2. They narrow the browser to 320 px.
   - *Expected*: the tutorial button sits to the left of Search, Search sits to the left of the
     account menu, and all three controls fit in the viewport.
3. They open **Tutorials** from the account menu.
   - *Expected*: the accessible library includes **Quick app tour**, repeats every visible sidebar
     section, offers exactly one guide for every link in each section, and passes its axe scan.
4. They start the quick tour, go forward once, back once, and finish it.
   - *Expected*: the four-step tutorial starts with keyboard focus on **Next**, reports its progress,
     keeps focus inside the guide, suppresses the Search shortcut, completes through **Done**,
     and leaves the current route unchanged.
5. They visit Changelog and use the header tutorial button.
   - *Expected*: because Changelog is outside the sidebar catalogue, the button is named
     **Tutorials**, opens the library, and regains focus when Escape closes it.
6. The journey records API requests after sign-in.
   - *Expected*: tutorials send no non-GET API requests other than a possible silent session refresh.

## Scenario: a page tutorial can switch guides, survives replay, and localizes its visual aid

1. The administrator opens Plan and starts its guide from the question-mark button in the header.
   - *Expected*: the three-step guide reports **Step 1 of 3** and initially focuses **Next**.
2. They choose **All tutorials** from the guide and select **Roadmap**.
   - *Expected*: the catalogue replaces the active guide, the Roadmap opens in Prioritization, and
     its guide starts at step one after the route sets the default mode.
3. They use browser Back.
   - *Expected*: Plan returns, the guide closes instead of lingering on the wrong page, and focus
     returns to the persistent header launcher.
4. They immediately replay the Plan guide and press Escape.
   - *Expected*: replay starts at step one, closes cleanly, and restores focus to the launcher.
5. They set this browser's saved language to Polish, reload Plan at 320 px in dark mode, and advance to step two.
   - *Expected*: the launcher and controls read in Polish, progress reports **Krok 2 z 3**, and the
     localized plan-hierarchy diagram is visible in a step that passes its axe scan.
6. They open a project detail URL.
   - *Expected*: the header still offers the contextual **Start tutorial** action through the active
     Projects sidebar route, even when that particular record does not exist.

## Not covered here (and why)

- **Every tutorial sentence** — definition and locale-parity unit tests pin the complete bilingual
  catalogue. This black-box journey checks the shell binding, navigation lifecycle, and a localized
  visual aid.
- **Tutorial actions changing application data** — the guides describe the interface and block
  target interaction. The read-only request assertion provides the browser-level invariant.
