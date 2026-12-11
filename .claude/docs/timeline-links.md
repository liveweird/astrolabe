# Ghost rows, the critical-path highlight and chain rows on the Gantts

Owns: the dimmed ghost rows of the project page (the external ends of a link and, with the toggle on, the whole critical chain) and of the team page (the critical chain's other-team members), the critical-path highlight (toggle, outline, Slack column, critical arrows), the project page's Critical chain section and the team page's one, the arrows' text equivalents.
Not here: the `Timeline` component's contract, arrows and overlay geometry (`timeline.md`); the server's critical path and the views' caps (`planning-model.md` "The critical path", "The view documents"); the roadmap's picked-target panel (`web-internals.md` "The critical path to a picked project"); the dependency editor and table (`web-internals.md` "Dependencies").

Files: all under `web/src/`: `utils/projectDependencies.ts` (pure: `ghostEndpoints`, `ghostRows`, `upstreamIndex`/`upstreamOf`, `chainEntries`, `arrowSpecs`, `summaryCritical`), `utils/teamChain.ts` (`chainGhostRows`), `utils/dependencyArrows.ts` (`markCriticalArrows`), `components/ProjectTimeline.tsx` + `ProjectTimelineRows.tsx` (`emphasized`), `components/TeamTimeline.tsx`, `components/CriticalChain.tsx`,
`components/TeamCriticalChain.tsx`, `components/CriticalArrowsTable.tsx` (the shared table of critical arrows), `components/SlackCell.tsx`, `hooks/useCriticalPathPick.ts`, `components/CriticalPathToggle.tsx`, `hooks/useTeamChain.ts`.

## Rules

- Off, nothing changes: no attribute, no class, no column, no marker, no section (the page's DOM is the one it had before the toggle existed).
- The server's critical path (`slackDays`, `critical`, `criticalPath`) is read, never recomputed; the toggle is ONE remembered key, `timeline.criticalPath`, shared by the project and team pages.
- Monochrome: the highlight adds no hue (`--timeline-critical` is the text colour); a violated arrow stays red whatever it carries.
- A ghost row is looked up by kind + id, never by `hops`.
- A ghost row is dimmed and read-only; a ghost id is a string (`ghost:m|p:<id>`) that cannot collide with a milestone's numeric one, and its bar id equals its row id.
- Every arrow drawn has a text equivalent: the Dependencies table (project page) and the Critical chain section (both pages); never colour alone.
- The range follows the dependencies' ends and, with the toggle on, the critical chain's members (`chainDays`): an entry that is not a row adds no days.

## The project page's ghost rows

Rows are the summary row (`project:<id>`, only while the project itself is a link end), the scheduled milestones, then one ghost row per distinct external end with dates (`ghost:m:<id>` / `ghost:p:<id>`, sorted by start, end, name; its name a link to that project); the arrows and the range are `timeline.md` "The project page".

- **With the toggle on (2.4.0) the group is the neighbours PLUS every member of the view's `criticalChain`** (the whole zero-slack chain, any distance; `ghostRows(view, true)`), deduped by kind + id (a member that is also a neighbour is one row), ONE group by start, end, name, `tone: "ghost"`, read-only, the names links, "0 critical path", `emphasis: "critical"`. Off, the view's chain is not read: the rows and the DOM are today's.
- **A project a chain link names and its milestone that spans the same days (same project, same start and end) are ONE row.**
  The row that stands is a neighbour's (a row that exists with the toggle off never goes away; the project's, else the milestone's), else the PROJECT's: it is the entity a link names (its arrows are drawn from its edges), its name leads to the project page, and the milestone is in the project's row by dates.
  The others resolve to it through `rowOf`, so a link on either lands on that row (same days, same edges). A milestone on other days, or two milestones on the same days with no project beside them, keep their rows.
- **Arrows**: the dependencies' arrows (`markCriticalArrows`) plus `chainArrowSpecs(view.criticalChain, rowOf)` (the links verbatim, all critical; one whose ends resolve to the same row is dropped). The chain's links never repeat a `dependencies[]` row (those with an end in the project itself).

- The timeline gets a **ghost row** per distinct external endpoint with dates (dimmed; its name a link whose accessible name keeps the visible text, `project.ghostLinkAria` / `ghostMilestoneLinkAria`: a project endpoint leads to its page, a milestone endpoint to its row there, `?milestone=`), a **summary row** only while the project itself is an endpoint, and gray/red arrows (`utils/projectDependencies.ts` maps view → `TimelineArrowData[]`; an own end with no row is simply not drawn).
- **Row and bar ids.** Own milestones keep their numeric ids; the synthetic rows are strings that cannot collide: `project:<id>` (the summary row), `ghost:m:<id>` / `ghost:p:<id>` (one per DISTINCT external endpoint WITH dates); a synthetic row's bar id equals its row id. An arrow end resolves to: the own project → the summary row, an own milestone → its row (a tray milestone has none), anything else → its ghost row. The skipped arrows and the range: `timeline.md` "The project page".

## The critical-path highlight

The project page draws the server's critical path (`planning-model.md` "The critical path") on the shared Timeline behind a **toggle**: a `Button` (`aria-pressed`, filled cyan while on, `variant="default"` off) in the `Timeline` `toolbar?: ReactNode` slot (rendered after Scroll to today inside the toolbar group), persisted as `useStoredState("timeline.criticalPath", false, isBoolean)`. Off, nothing changes: no attribute, no class, no column, no marker, no section (pinned by `ProjectView.test.tsx`, "the page's DOM is the one it had before", and `Timeline.test.tsx`).
The toggle lives with the timeline, so a project without milestones has neither the toggle nor the section.

- **Monochrome.** No new hue: `--timeline-critical` (a token on `.timelineGrid`) is the text colour. A critical **bar** gets `.timelineBarCritical` (a 2 px outline in that colour, 1 px offset: it reads on a filled, summary or ghost bar; the two-class focus ring still wins) and `data-critical="true"`; a critical **arrow** gets `.timelineArrowCritical` (2.5 px, full opacity, text colour), `data-critical="true"` and its own arrowhead `<marker id="timeline-arrowhead-critical">` (the third fixed id; rendered only while some arrow is critical).
  A violated arrow stays red whatever it carries (the server never marks a violated link critical: a violation ends the chain), and `data-critical` is emitted only for an arrow that is critical and not violated, so the attribute matches what is drawn.
- **The input contract.** `TimelineBarData.emphasis?: "critical"` is independent of `tone` and honoured on editable AND read-only bars (the `data-critical` sits on the bar body, the focus target); `TimelineArrowData.critical?: boolean`, carried through `DrawnArrow.critical`. Absent/false renders nothing extra (the class string is unchanged, the attribute absent). The page's `describe` gains ", on the critical path" (`timeline.bar.critical`), after any ", N conflicts" and before the component's ", read-only".
- **What the page flags (while on).** Own milestone bars whose `critical` is true; a ghost bar whose entity is critical in `criticalPath.upstream`; the summary bar when a critical link ends on the project (`summaryCritical`); the arrows of the links the server marked `critical` (`arrowSpecs(view, true)`). All in `utils/projectDependencies.ts`, pure and tested.
- **Ghost rows are looked up by kind + id, never by `hops`.** `upstreamIndex`/`upstreamOf` key the server's `upstream` by `kind:id`. `hops` counts links, and containment is free, so EVERY milestone of a project a link names has hops 1 while only the project itself (or the milestone the link names) is a ghost row; a hop filter would hide the chain's members or list a ghost twice. A ghost the server does not list (downstream-only, unconnected) reads "—" in the Slack column (with the visually hidden "not upstream of this project's end") and is not emphasised.
- **The Slack column** (`project.column.slack`, present only while on, before the actions column): an own row reads "0" plus a visually hidden "critical path" when `critical`, else "{{count}} working days" (blank while `slackDays` is null: an optimistic move of a tray milestone, until the refetch); a ghost row the neighbour's slack from `upstream`; the summary row blank.
- **The Dependencies table** gains a gray "Critical path" `Badge` beside the status badge of a `critical` link (never colour alone) and a **Slack** column of the link's own `check.slackDays` (`SlackCell`; "—" while an end is unscheduled, a negative figure for a violated link).
- **The Roadmap's overview mode** is a third reader, of the roadmap's project-level block (`GET /views/programs?criticalPath=N`): the emphasis lands on the row that stands for each chain project, a folded program or work stream included (`timeline.md` "The overview mode's use").
- **The range** follows the dependencies' ends and, with the toggle on, the chain's members (the page adds `chainDays(view.criticalChain)`); an upstream entry that is not a row is not on the timeline, so it adds no days.
- **Optimistic updates keep** `slackDays`, `critical` and `criticalPath` as the cache had them (like `idleGaps`); the refetch after the write brings the server's. A moved bar may therefore carry a stale outline for a round trip.
- **Tests.** `utils/projectDependencies.test.ts` (the lookups, the ghost subtraction), `CriticalChain.test.tsx`, `Timeline.test.tsx` (toolbar slot, `data-critical` on bars and arrows, the third marker), `ProjectView.test.tsx` ("the critical path": toggle and persistence, Slack column, ghost slack, badge, heading outline, chain groups, truncation note, off = unchanged DOM). The real-browser path is the e2e.

### How the project page wires it

- `ProjectPage` holds `useCriticalPathPick()` (the one `timeline.criticalPath` key, shared with the team page; called before the early return: hooks stay unconditional) and passes `criticalPath` and `<CriticalPathToggle>` (as `toolbar`) to `ProjectTimeline`, `showCritical` to `ProjectDependencies`.
- `ProjectTimeline` (rows in `ProjectTimelineRows.tsx`, cell in `SlackCell.tsx`) adds the `slack` column; `withOptional` inserts the cell before the actions cell, so a bar's roving columns shift by one. `emphasized(t, critical, describe)` applies the outline to the bar fields, `arrowSpecs(view, criticalPath)` flags the arrows, and the ghost rows' slack and emphasis come from `upstreamIndex(view)` by kind + id.
- Strings: `project.critical.*`, `project.column.slack`, `timeline.criticalToggle`, `timeline.bar.critical`.

## The project page's Critical chain section

`components/CriticalChain.tsx`, h3, mounted between the Dependencies and Idle gaps sections while the toggle is on. Since 2.4.0 the timeline draws the whole chain, so the section is the text and the remainder:

- `chainEntries(view)` = the server's `upstream` MINUS every drawn row (neighbours and chain members, by kind + id, a merged row included), in the server's order, split into **On the chain** and **Upstream with slack** (behind a `TableDisclosure`; "None." when empty).
  **On the chain** = the critical ones NOT drawn, normally none (the members past the chain's cap of 100): a table of hops, the name as a `RouterLink` with the `project.ghostLinkAria` name, kind, project, dates and slack; "None: the chain lies inside this project." when no critical upstream entry exists, "Every member of the chain is drawn on the timeline." when every one is a row.
- When `criticalChain.truncated`, a dimmed line says the timeline draws the N members nearest to this project and the others are listed above (`project.critical.chainCut`).
- **Critical arrows** (shown when `criticalArrowRows(view, view.criticalChain)` has a row): the text equivalent of the drawn arrows, `components/CriticalArrowsTable.tsx` (behind a disclosure; predecessor, successor, type, lag; the team page's table, extracted and shared, `timeline.criticalArrows.*`): the page's own critical links and the chain's.
- When the server cut the non-critical list (`upstreamTruncated`) a note says how many were sent ("Showing the N entries with the least slack; more are not shown." - the server reports no total, so the note states the count of rows LISTED - drawn rows excluded - not a remainder; with none listed it just says more are not shown).
- **Server side (2.4.0).** The view carries `criticalChain` (`planning-model.md` "The critical path"): members nearest first, at most 100; the critical links between two members, at most 500; the team view's shape, always present and live. A member need not be an end of any listed link.

## The team page's chain rows

The team page has the same toggle (ONE remembered `timeline.criticalPath`, `useCriticalPathPick`/`CriticalPathToggle`) in the team timeline's `toolbar`, after the baseline picker. While on:

- The Slack column (the same `SlackCell`, after Flags), `emphasis: "critical"` on the milestones the server marked `critical`, and `markCriticalArrows` (`utils/dependencyArrows.ts`, also behind `arrowSpecs`) on the critical links' arrows. The figures are per milestone toward its OWN project's end; a note under the title says so.
- The page asks `?criticalChain=true` (1.27) and appends the chain's other-team members after its own rows as read-only `ghost` rows (`chainGhostRows`, ids `ghost:m|p:<id>`, chain order), their links critical arrows (`utils/teamChain.ts`).
  The chain through the team's work adds the other teams' milestones (and a whole project a chain link names, "Project X") as dimmed ghost rows with their team and project as links, "0 critical path" and a read-only bar named "..., on the critical chain of <the team's projects>", and the block's links as critical arrows; the cap (100 members, 500 links) is said in a dimmed line.
- Arrows are drawn only between this timeline's rows (ghost rows only for the critical chain, no Dependencies table).
- **Keyboard and links.** Chain ghost rows: the team is the stop, the milestone link pointer-only (`OpenMilestoneMenu`); one without a team stays text; a whole project's menu is `OpenProjectMenu` (its Project cell may be hidden). The link rule of hideable columns: `timeline.md` "Hidden columns".
- **The Critical chain section** (`TeamCriticalChain.tsx`, h3, after the tray, behind a `TableDisclosure`) lists every critical arrow of the page, the arrows' text equivalent. Off, the DOM is unchanged. **Known limit:** the 1.7 reach (a chain is measured toward the end of a project the team works on, so a team that only feeds another project sees nothing downstream).

### The team page's key, copies and toggle

- **The key.** On, the page asks `?criticalChain=true`: the toggle is the other half of the view's key. `useTeamSchedule`, `useTeamOrder` and `useScheduleProposal` all take the same trailing `chain` and build their key with `teamViewKey`, so a step, a rollback and an answered revision hit the entry the page shows, never the other document's; a chain-only placeholder keeps the pick's overlay (`overlayPick`).
- **Stale copies.** Every plan refresh (`refreshQueriesAfterMutation`, whatever page made the write) removes the INACTIVE team entries of every team, synchronously (`utils/queryRefresh.ts`), so a toggle, a pick or a return to the page after a write shows the loading placeholder (writes refused) and then the fresh document, never a stale copy (`teamWriteSiblings.test.tsx`, `e2e/tests/list-mutation-refresh.spec.ts`).
- **Rank writes.** A rank write names `["plan","team"]` too (the global rank is the default tail of every team's order); only another person's or tab's write is not covered, it relies on the refetch on mount.
- **Locked toggle.** It is `disabled` with the baseline picker (`frozen`) while a write runs or a proposal is requested or open. `useTeamChain` hands over the block while on and says, once per switch-on in the mount (not a first load), how many rows arrived. A failed chain request offers "Show without the critical chain" (`PickedLoadState`), which turns the shared stored toggle off (the project page's too); the range stays wide after toggling off.
