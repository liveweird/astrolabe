# The critical path and the idle gaps (the project, team, roadmap and programs pages)

- **Spec**: [tests/critical-path.spec.ts](../tests/critical-path.spec.ts)
- **Actors**: a throwaway project OWNER login (the person who owns the program, so all three projects; not the teams' manager, so the bars
  are read-only images; it also reads the roadmap and the programs page); the seed administrator acts only through the API (seeding, the milestones' dates, the links)
  and, in the third scenario, reads the team page in the browser (the world has no manager login for P's team, and the figures are the same for every viewer)
- **Owns** (exclusive server-side state): its throwaway user, person, two teams (X's and Y's milestones on one, P's on the other), work
  stream, program, three projects X, Y, P and their milestones and links (unique `e2e-cp-*` names), seeded through the API and removed by
  the afterEach, the projects first (their milestones and links go with them), then program, work stream, teams, person and user. **Every date
  is in 2041**, a year nothing else in the suite touches: the holiday dictionary is global and `public-holidays.spec.ts` owns 2040, so the
  working-day figures asserted here (slack, idle gaps) cannot see a holiday. The world, per test: x1 (X, 2041-01-07..11), y1 (Y,
  2041-01-14..18), p1 (P, 2041-01-21..25) and an unlinked p2 (P, 2041-01-07..11), with finish-to-start links x1 -> y1 -> p1, no lag. All
  scenarios run on that same shape, seeded afresh each time. The roadmap scenario writes nothing: it narrows the page to the world's program with
  the program pick (a browser setting, `astrolabe.viewSettings.planning.programPick`, local to the test's browser context) and the critical-path
  target is page-local (not stored), so it never touches the global ranking; the team-page scenario's toggle is the browser-stored
  `timeline.criticalPath`, also local to its context.

## Scenario: the critical path: the owner turns it on and reads the whole chain, the neighbour and the member two links away, as dimmed rows with their arrows; it survives a reload and goes away when off

1. The owner signs in and opens project P.
   - *Expected*: the **Critical path** toggle is not pressed; the page has no `data-critical` element, no Slack column, no Critical chain
     section and no "Critical path" badge in the Dependencies table; y1 is a ghost row ("Y › y1", from the link y1 -> p1) with its one arrow, and x1 has no row.
2. They press **Critical path**.
   - *Expected*: the toggle is pressed and a **Slack** column appears. p1 reads "0 critical path" (it drives P's end), p2 reads
     "10 working days" (it ends two weeks before P does), and the ghost rows y1 and x1 read "0 critical path" (the neighbours' own slack, looked up
     by kind and id).
   - *Expected*: the whole chain is drawn (2.4.0): the two dimmed ghost rows, in one group by start, are "X › x1" then "Y › y1" (x1, two links away, is a
     week earlier), each a read-only bar; "X › x1" is a link to `/projects/<X>?milestone=<x1>`.
   - *Expected*: exactly five elements carry `data-critical="true"`: the p1 bar, the ghost x1 and y1 bars (all with "on the critical path" in
     their accessible names) and the two arrows x1 -> y1 (the chain's own link) and y1 -> p1, neither violated; the p2 bar is not marked.
   - *Expected*: the Dependencies row of y1 reads "OK" and carries the gray "Critical path" badge.
3. They read the **Critical chain** section.
   - *Expected*: there is no "On the chain" table (every member is drawn): a sentence says "Every member of the chain is drawn on the timeline."; **Show the
     critical arrows** opens the table "Critical arrows on this page" with the header and TWO rows, x1 -> y1 then y1 -> p1 (the text equivalent of the drawn arrows);
     "Upstream with slack" reads "None.".
4. They reload the page.
   - *Expected*: the toggle is still pressed (it is stored in the browser), the Slack column and p2's "10 working days" are back, and the two ghost rows and two arrows
     are drawn again.
5. They press the toggle again.
   - *Expected*: no `data-critical` element, no Slack column, no Critical chain heading and no badge, and the row of x1 and its arrow are gone: the page is as it was before step 2 (y1 and its arrow stay, as they did).

## Scenario: idle gaps: a five-working-day hole in the schedule is hatched, counted and listed on the project page and on its team's page

1. The owner signs in and opens project P (p2 in week 2041-01-07..11, p1 in 2041-01-21..25: the week between is a hole; y1 belongs to Y).
   - *Expected*: a band with `data-band-tone="idle"` and the title "Idle 2041-01-14 to 2041-01-18, 5 working days"; the facts line shows the
     gray "1 idle gap" badge; the h3 "Idle gaps" is there with its table closed.
2. They press **Show the idle gaps**.
   - *Expected*: the table "Idle gaps" has the header and one row: From 2041-01-14, To 2041-01-18, Working days 5.
3. They open the page of the team that does P's work (p1 and p2).
   - *Expected*: the same idle band title, the "1 idle gap" badge in the team facts, and after **Show the idle gaps** the same table row
     (the team's own schedule has the same hole).

## Scenario: the administrator reads the critical chain on P's team page: x1 and y1 of the other team as dimmed rows with their arrows, p1 critical, a table of the two critical arrows, the toggle shared with the project page

1. The administrator signs in and opens the page of the team that does P's work (p1 and p2).
   - *Expected*: the **Critical path** toggle is not pressed; the timeline has two rows (p1, p2), no Slack column, no element with `data-critical`, no
     "Critical chain" section - and no request for the team's view named `criticalChain` (the chain is asked for only while the toggle is on).
2. They press **Critical path**.
   - *Expected*: the toggle is pressed, the view is requested with `?criticalChain=true`, and a **Slack** column appears: p1 reads "0 critical path" (it drives
     P's end), p2 "10 working days"; the note says slack and the critical path are measured toward the end of the milestone's own project.
   - *Expected*: the timeline now has four rows: after p1 and p2 come y1 (the other team's milestone that drives p1) and x1 (two links away, through project Y),
     dimmed, each with the other team and its own project as links (to `/teams/:id` and `/projects/:id`) and the milestone's own name a link to `/projects/:id?milestone=:id`,
     "0 critical path" in the Slack column, and no handle or draggable bar (the row's one button is its menu, holding "Open milestone"). p2 is on no chain, so nothing more is added.
   - *Expected*: p1's bar (a movable button for the administrator) is named "..., on the critical path" and carries `data-critical="true"`; p2's does not; the two
     ghost bars are read-only images with the ghost tone and `data-critical="true"`, named "<name>, <team>, <project>, <dates>, on the critical chain of <P>, read-only".
   - *Expected*: exactly FIVE elements on the page carry the flag (p1's bar, the two ghost bars and the two arrows, both critical and not violated: x1 -> y1 from the
     chain block and y1 -> p1, the team's own link, drawn to a ghost row now); two arrows are drawn.
   - *Expected*: the page's status region says once "Critical chain shown: 2 rows were added to the timeline." (the two dimmed rows; not on a first load with the toggle already on)
3. They read the **Critical chain** section.
   - *Expected*: an h3 "Critical chain", the sentence "2 dimmed rows on the timeline (milestones of other teams, or whole projects) lie on the critical chain...",
     and no table until they press **Show the critical arrows**; then the table "Critical arrows on this page" has the header and two rows in chain order:
     x1 -> y1 and y1 -> p1, each end with its name, project and team, "Finish → Start (FS)" and "0 working days".
4. They reload the page.
   - *Expected*: the toggle is still pressed and the four rows are there.
5. They open P's project page.
   - *Expected*: the toggle is already pressed (ONE stored choice for both pages) and the Slack column reads the same figures for p1 and p2.
6. They press the toggle off there and return to the team page.
   - *Expected*: the toggle is not pressed; the Slack column, every `data-critical`, every arrow, x1 and y1's rows and the "Critical chain" section are gone;
     the timeline has its two rows again.

## Scenario: linked work: the team page's Linked work toggle adds a dimmed row and a plain arrow for another team's milestone linked to the team's work, beside the critical chain's own; it survives a reload and off takes it away

2.4.0. The same world, plus ONE extra link the chain does not carry: a milestone q1 of project X (team X, week 1) -> p2 (P's team, week 1), start to start. p2 has ten days of slack, so the link is not critical.
The administrator reads P's team page (P's team has p1 and p2, linked to other teams' work, so the toggle is offered); the toggle is the team page's own remembered "Linked work" (`timeline.linkedWork`), off by default, independent of Critical path.

1. The administrator opens P's team page.
   - *Expected*: "Linked work" is not pressed; the timeline has the team's own two rows and no arrow.
2. They press **Linked work**.
   - *Expected*: it is pressed; two dimmed rows follow the team's own, the far ends of the team's two links: y1 (link y1 -> p1) and q1 (link q1 -> p2). q1's row has the other team and project X as links
     (to `/teams/:id` and `/projects/:id`), a read-only ghost bar named "<q1>, <team>, <project X>, <dates>, linked to this team's work, read-only" (no `data-critical`), and no handle or draggable bar
     (its one button is the row menu). Two arrows are drawn (the Critical path is off) and no element has `data-critical`.
3. They press **Critical path** too.
   - *Expected*: five rows: the chain's y1 and x1 show "0 critical path" and keep the chain's rows (y1 is not repeated as a linked one), q1 stays a plain linked row (no "critical path" in its cells, a bar without
     `data-critical`); three arrows are drawn, two critical (x1 -> y1, y1 -> p1) and one not (q1 -> p2). They press Critical path off again: four rows.
4. They reload the page.
   - *Expected*: "Linked work" is still pressed and the four rows are there.
5. They press **Linked work** off.
   - *Expected*: it is not pressed; the timeline has the team's own two rows, q1's and y1's rows and every arrow are gone.

## Scenario: drives another project's end: on the team page a milestone critical only for another project's end is outlined and named, the way to that end (two milestones of the driven project) is dimmed rows with heavy arrows and table rows, the Critical chain section links to that project, whose page draws it as a critical ghost row; off takes it away

2.5.0, 2.9.0. The same world, plus ONE fourth project Z (same program and owner) with two milestones of team X, m1 (2041-01-14..18) and z1 (2041-01-21..25, Z's end), and the finish-to-start links p2 (P, 2041-01-07..11) -> m1 -> z1, each back to back, seeded afresh in the test and deleted first by
the afterEach (m1, z1 and the links go with it). p2 keeps 10 working days of slack toward P's own end (2041-01-25) but has none toward Z's end, so the way from p2 to Z's end has TWO links; P's team has no work in Z, and neither m1 nor z1 is on a chain toward P's end. The administrator reads P's team page.

1. The administrator opens P's team page.
   - *Expected*: **Critical path** is not pressed; p2's bar has no `data-critical` and no "drives" in its accessible name, its row says nothing of Z, no element has `data-drives`, and the timeline has the team's two rows.
2. They press **Critical path**.
   - *Expected*: six rows: p1, p2, the chain's y1 and x1 and, since 2.9.0, the way to Z's end, m1 and z1 as dimmed read-only rows (team X and Z as links, "0 critical path", the row's one button its menu), each with a ghost bar named "<m1>, <team X>, <Z>, <dates>, on the critical chain of <Z>, read-only" and `data-critical="true"` (tone ghost).
     Four arrows are drawn, all critical and not violated: the chain's x1 -> y1 and y1 -> p1 and the way's p2 -> m1 (the team's own link, named by the server) and m1 -> z1, each found by its dependency id; exactly four `data-arrow` elements carry the flag.
   - *Expected*: p2's bar carries `data-critical="true"` and is named "<p2>, <P>, <dates>, <estimate>, drives the end of <Z>" - not "on the critical path", it is not critical toward P's end; p1's bar is still critical.
   - *Expected*: p2's Slack cell keeps its own "10 working days" and adds a second dimmed line "drives <Z>" (the element with `data-drives`, its `title` the sentence "drives the end of <Z>"); no "critical path" is read in it; p1's cell has no second line and `data-drives` is on one element only (the dimmed rows read as the chain's, with no such line).
3. They read the **Critical chain** section.
   - *Expected*: the h3 "Critical chain" and the sentence "1 milestone of this team drives the end of other projects (one or more ..."; also "2 more dimmed rows lie on the way from this team's milestones to the end of a project they drive ..."; **Show the critical arrows** opens the table "Critical arrows on this page" with the header and FOUR rows,
     among them p2 -> m1 and m1 -> z1, each end with its name, project and team, "Finish → Start (FS)" and "0 working days"; the table "Milestones that drive other projects" is closed until **Show the milestones that drive other projects** is pressed, then it has the header and one row: p2 as a link to its milestone, P as a link to `/projects/<P>`,
     "10 working days" and Z as a link to `/projects/<Z>` ("Drives the end of").
4. They follow the link to Z.
   - *Expected*: Z's page opens with **Critical path** already pressed (the one stored choice) and p2 is a dimmed ghost row "<P> › <p2>" reading "0 critical path", its bar a read-only ghost image named "..., from project <P>, on the critical path, read-only" with `data-critical="true"`.
5. They open P's team page again and press **Critical path** off.
   - *Expected*: p2's bar is not outlined and its name has no "drives"; no `data-drives`, no `data-critical`, no Slack column, no "Critical chain" heading, no disclosure and no table; the timeline has its two rows again, m1's and z1's rows and every arrow are gone and there is no "Critical arrows on this page" table.

## Scenario: the roadmap shows the critical path to P: X and Y emphasised, the chain panel lists them with their hops, None clears everything

1. The owner signs in, sets the program pick to the world's program (so the page shows only X, Y and P) and opens the **Roadmap**.
   - *Expected*: the "Critical path to…" picker reads **None**; no element has `data-critical`; there is no "Critical path to …" panel.
2. They choose **Show critical path to this project** from P's row menu.
   - *Expected*: the h3 "Critical path to <P>" appears, the picker reads P's name and the live region says "Showing the critical path to <P>".
   - *Expected*: the span bars of X, Y and the target P are named "..., on the critical path, read-only" and carry `data-critical="true"`; the two
     bundle arrows (X -> Y and Y -> P, one per project pair) carry it too and are the only arrows; five elements carry the flag in all.
3. They read the panel.
   - *Expected*: "Target: <P>, 2041-01-07 to 2041-01-25.", "Projects upstream: 2, on the chain: 2."; the table "Projects upstream of <P>" has the
     header and two rows in the server's order: Y (1 hop, the program, 2041-01-14 – 2041-01-18, "0 working days", "On the chain") and X (2 hops,
     2041-01-07 – 2041-01-11, "0 working days", "On the chain"); X's name links to its project page.
4. They choose **None** in the picker.
   - *Expected*: the picker reads None, no element has `data-critical` and the panel and its table are gone.

## Scenario: the roadmap overview shows the critical path to P: the folded program is outlined, opening it shows X, Y and P outlined with their arrows, the chain panel lists them, None clears everything

1.16. The same world as the roadmap scenario (X, Y and P in ONE program), read by the owner on `/roadmap?mode=overview` with the program pick set to the world's program. A critical ROLLED-UP arrow
(a chain between two folded programs) is pinned in vitest only (`Programs.critical.test.tsx`): this world has one program, so no chain crosses two rows here.

1. The owner signs in, sets the program pick to the world's program and opens `/roadmap?mode=overview`.
   - *Expected*: the program's chevron button is collapsed; the "Critical path to…" picker reads **None**; no element has `data-critical`; there is no "Critical path to …" panel.
2. They pick P in the picker (typing its name, choosing the option).
   - *Expected*: the picker reads P's name and the live region says "Showing the critical path to <P>"; the h3 "Critical path to <P>" appears.
   - *Expected*: the FOLDED program's bar is named "<program>, program span 2041-01-07 to 2041-01-25, holds a project on the critical path, read-only" and carries `data-critical`;
     it is the only element that does; no project row (no "Open …" link) is on the timeline and no arrow is drawn (the whole chain is inside that one folded row).
3. They read the panel.
   - *Expected*: "Target: <P>, 2041-01-07 to 2041-01-25.", "Projects upstream: 2, on the chain: 2."; the table has the header and Y (1 hop, 2041-01-14 – 2041-01-18) and X (2 hops,
     2041-01-07 – 2041-01-11), each "0 working days", "On the chain", and each name followed by "(folded or not picked)".
4. They open the program with its chevron button.
   - *Expected*: the span bars of X, Y and P are named "..., on the critical path, read-only" and carry `data-critical`; the program's bar no longer has the "holds a project" name; the two
     bundle arrows `bundle:<X>-<Y>` and `bundle:<Y>-<P>` are the only arrows and carry it too; five elements carry the flag in all; the panel's "(folded or not picked)" marks are gone.
5. They choose **None** in the picker.
   - *Expected*: the picker reads None, the live region says "Critical path hidden", no element has `data-critical` and the panel and its table are gone.

## Scenario: drives another project's end, 2.6: the driving project's page outlines and names the milestone and, since 2.9, the way to the driven end (the first step and the later one as dimmed rows that say what they drive, heavy arrows, table rows), its Slack cell and the Critical chain section name and link the driven project, the Roadmap and its overview list it in the critical path panel with the milestone count; off takes the marks away

2.6.0, 2.9.0. The world of the 2.5.0 scenario above (project Z with m1 and z1 and the finish-to-start links p2 -> m1 -> z1, seeded afresh and deleted first by the afterEach), read from the other side: P is the DRIVING project (its p2 sets Z's end), Z the driven one.
The owner of the program signs in and reads P's page, the Roadmap and its overview mode.

1. The owner opens P's page.
   - *Expected*: **Critical path** is not pressed; p2's bar has no `data-critical` and no "drives" in its accessible name, no element has `data-drives`, and there is no "Drives other projects" text. m1, the neighbour p2 links to, is a plain ghost row "<Z> › <m1>" (z1, a link further, has no row); two arrows are drawn (y1 -> p1, p2 -> m1) and nothing carries `data-critical`.
2. They press **Critical path**.
   - *Expected*: p2's bar carries `data-critical="true"` and is named "<p2>, ..., drives the end of <Z>" - not "on the critical path"; p1's bar is still named "on the critical path" and critical.
   - *Expected*: p2's Slack cell keeps "10 working days" and adds a second dimmed line "drives <Z>" (an element with `data-drives`, its `title` "drives the end of <Z>"), with no "critical path" in the cell.
   - *Expected*: the way to Z's end (2.9.0): "<Z> › <m1>" (the neighbour, outlined now) and "<Z> › <z1>" (new) are dimmed ghost rows whose bars are named "<name>, ..., from project <Z>, drives the end of <Z>, read-only" with `data-critical="true"` and the ghost tone,
     and whose Slack cell reads "—" (they are not upstream of P) and the dimmed line "drives <Z>" (its `title` "drives the end of <Z>"); `data-drives` is on three elements (p2's cell and the two rows').
   - *Expected*: four arrows are drawn and all four are critical: the chain's x1 -> y1 and y1 -> p1 and the way's p2 -> m1 and m1 -> z1 (found by dependency id).
3. They read the **Critical chain** section.
   - *Expected*: after the h3 "Critical chain", the sentence "The arrows below also include the way from this project to the end of the projects it drives ..." and, after **Show the critical arrows**, the table "Critical arrows on this page" with the header and four rows (one for p2 -> m1, one for m1 -> z1);
     the Dependencies row of p2 -> m1 has no "Critical path" badge (the link is not critical toward P's end). Then the text "Drives other projects" and the sentence "1 milestone of this project drives the end of other projects (one or more ..."; the table "Milestones that drive other projects" is closed until **Show the milestones that drive other projects** is pressed, then it has the header and one row: p2 as a link to `/projects/<P>?milestone=<p2>`,
     "10 working days" and Z as a link to `/projects/<Z>`.
4. They follow the link to Z.
   - *Expected*: Z's page opens (its h2 is Z's name).
5. They open P's page again (the toggle, the stored choice, is still pressed) and press **Critical path** off.
   - *Expected*: p2's bar is not outlined and its name has no "drives"; no `data-drives`, no Slack column, no "Critical chain" heading, no "Drives other projects" text, no disclosure and no table; z1's row is gone, m1 stays a plain ghost row, two arrows (none critical) are drawn and there is no Critical arrows table.
6. They narrow the **Roadmap** to the world's program (the program pick), then choose **Show critical path to this project** from P's row menu.
   - *Expected*: before the pick there is no "Drives other projects" text. After it the h3 "Critical path to <P>" is followed by "Drives other projects", the sentence "Milestones of <P> also drive the end of 1 other project ...", and the table "Projects whose end <P> drives" with the header and one row: Z, the program and "1 milestone"; Z links to `/projects/<Z>` and is not marked "(not shown)".
   - *Expected*: exactly five elements still carry `data-critical="true"` (the three span bars and two bundle arrows of X -> Y -> P): the block outlines nothing.
7. They open `/roadmap?mode=overview` and pick P in **Critical path to…**.
   - *Expected*: the same table; its Z row reads "<Z> (folded or not picked)", the program and "1 milestone" while the program is folded. Opening the program takes the "(folded or not picked)" mark away.
8. They choose **None** in the picker.
   - *Expected*: the picker reads None; "Drives other projects" and its table are gone.

## Scenario: the project's start drives another project's end, 2.8: the page of P outlines and names its summary bar, says so in its Slack cell and the Critical chain section and, since 2.9, draws the way to that end (both milestones of the driven project as rows that say what they drive, heavy arrows, table rows); the driven project's page draws P as a critical ghost row; the Roadmap panel says so; off takes the marks away

2.8.0, 2.9.0. The world of the scenarios above plus project S (two milestones s1 on week 1 and s2 on week 2, in the same program), the start-to-start link "all of P" -> s1 and the finish-to-start link s1 -> s2, no lag, posted under S and deleted first by the afterEach. P's span starts on the Monday of week 1, the day s1 starts, and s2 follows s1 back to back, so neither link has slack: P's START drives the end of S (s2 is its last milestone) by a path of two links, with no milestone of P behind it.
The owner of the program signs in and reads P's page, S's page and the Roadmap.

1. The owner opens P's page.
   - *Expected*: **Critical path** is not pressed; P's summary bar ("<P>, the project's span ...") has no `data-critical` and no "drives" in its accessible name, no element has `data-drives-start`, and there is no "Drives other projects" text. s1, the neighbour the start links to, is a plain ghost row "<S> › <s1>" (s2 has no row); nothing carries `data-critical`.
2. They press **Critical path**.
   - *Expected*: the summary bar carries `data-critical="true"` and its name ends "its start drives the end of <S>, read-only", without "on the critical path".
   - *Expected*: the summary row's Slack cell reads "start drives <S>" (the one element with `data-drives-start="1"`, its `title` "its start drives the end of <S>").
   - *Expected*: the way to S's end (2.9.0): "<S> › <s1>" (outlined now) and "<S> › <s2>" (new) are dimmed ghost rows whose bars are named "<name>, ..., from project <S>, drives the end of <S>, read-only" with `data-critical="true"` and the ghost tone, and whose Slack cell reads "—" and the dimmed line
     "drives <S>"; `data-drives` is on those two elements only, `data-drives-start` on one. Both links of the way (the start's link to s1, s1 -> s2) are critical arrows, found by dependency id, and four arrows are critical in all (with the chain's x1 -> y1 and y1 -> p1).
3. They read the **Critical chain** section.
   - *Expected*: "Drives other projects", the sentence "The start of this project drives the end of 1 other project (a dependency from the whole project has no slack toward that end):" and a link "Open project <S>" to `/projects/<S>`; no "Show the milestones that drive other projects" button and no table.
   - *Expected*: the sentence "The arrows below also include the way from this project to the end of the projects it drives ..." and, after **Show the critical arrows**, the table "Critical arrows on this page" with the header and four rows (P -> s1 and s1 -> s2 among them).
4. They follow the link to S.
   - *Expected*: S's page opens with **Critical path** still pressed; P is a dimmed ghost row whose bar is named "<P>, ..., from project <P>, on the critical path, read-only" and carries `data-critical="true"`.
5. They open P's page again and press **Critical path** off.
   - *Expected*: the summary bar is not outlined and its name has no "drives"; no `data-drives-start`, no `data-drives`, no `data-critical`, no "Drives other projects" text and no "Critical chain" heading; s2's row is gone and s1 stays a plain ghost row.
6. They narrow the **Roadmap** to the world's program, then choose **Show critical path to this project** from P's row menu.
   - *Expected*: the h3 "Critical path to <P>" is followed by "Drives other projects", the sentence "The start of <P> also drives the end of 1 other project ..." (not "Milestones of <P> also drive ...") and the table "Projects whose end <P> drives" with the header and one row: S, the program and "the project's start"; S links to `/projects/<S>`.
