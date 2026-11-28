# Capacity pools (the registry and the pools across the app)

- **Spec**: [tests/capacity-pools.spec.ts](../tests/capacity-pools.spec.ts)
- **Actors**: the seed administrator (drives the pages and seeds through the API); one throwaway regular user (reads the registry)
- **Owns** (exclusive server-side state): the pool registry's writes that other specs could see - the registry is global state, like the holiday dictionary. Any other spec may create and delete its own
  non-default pools (`accessibility.spec.ts`'s describe: `e2e-axe-pool-*`, deleted in its afterAll). Each pool this spec creates has a unique `e2e-pool-*` name and is deleted by the afterEach, after the rows that
  name it (a pool in use answers 409, which fails the teardown). **No spec in the parallel project moves the default pool**: that one test lives in
  [capacity-pools-default.spec.ts](../tests/capacity-pools-default.spec.ts), which runs alone after every other file. The default is read from the API when a test needs it, never assumed, and no assertion reads the
  registry's size or relies on a pool this spec did not create. The worlds (a team, a lead, a work stream, a program, a project or two, milestones; `e2e-pool-<label>-*`) name their own two pools and are removed
  by the afterEach (projects first, then program, stream, team, lead, then the pools). The figures and the proposal are dated in **2051** (a team from Monday 2051-01-02; nothing else writes a holiday there, and a
  proposal is only previewed, so no holiday lock). Also one throwaway user (the reader, `E2E Pool Reader`), removed through the Users page.

## Scenario: an administrator adds a pool, meets the taken-name message, renames it and deletes it

1. The administrator opens **Capacity pools** and presses **New pool**, fills a unique Name and a Description, and **Create**.
   - *Expected*: the POST answers 201 and the toast "Capacity pool created" shows; the table has a row for the pool with its description and no "Default" badge.
2. They press **New pool** again and enter the same name in capital letters.
   - *Expected*: the field says "A capacity pool with this name already exists" (409); the dialog stays open and the table still has the one row; Cancel closes it.
3. They open the pool's row menu, choose **Edit**, change the name and **Save**.
   - *Expected*: the PUT answers 204; the table shows the new name.
4. They open the row menu, choose **Delete** and confirm "Delete this capacity pool?".
   - *Expected*: the DELETE answers 204; the toast "Capacity pool deleted" shows and the row is gone.

## Scenario: the current default pool's delete is refused inline and the pool stays the default

1. The administrator reads the registry's current default from the API and opens **Capacity pools**.
   - *Expected*: that pool's row carries the "Default" badge.
2. They choose **Delete** on that row and confirm "Delete this capacity pool?".
   - *Expected*: the DELETE answers 409; the dialog stays open and says "This is the default pool. Make another pool the default first."; Cancel closes it.
3. They look at the table and read the default again from the API.
   - *Expected*: the pool is still listed with its "Default" badge and is still the registry's default.

## Scenario: a regular user reads the pools but cannot change them

1. A pool is created through the API. The administrator creates a throwaway user, signs out, and the user signs in and follows **Capacity pools** in the
   Teams and capacity group of the navigation.
   - *Expected*: the page opens at `/capacity-pools`; the table lists the pool and the original default carries the "Default" badge.
2. They look for controls.
   - *Expected*: there is no **New pool** button and no "Operations for" row menu; an axe scan of the page reports no violations.

## Scenario: the capacity editor splits a period between pools and a new period inherits the split

1. Two pools (A and B) and a team with ONE capacity period from Monday 2051-01-02 (10 MD/week, no `pools`: 100 % to the default) are made through the API. The administrator opens the team page.
   - *Expected*: the capacity table has the one row and no "Split" column.
2. They open the row menu, choose **Edit the period from 2051-01-02** and read the editor.
   - *Expected*: one percent field per pool; the default pool's field reads "100 %".
3. They type 0 for the default pool, 70 for A and 40 for B and press **Save**.
   - *Expected*: the line reads "Total: 110 %", the dialog stays open and says "The shares must add up to 100 %"; the API still holds 100 % to the default (nothing was sent).
4. They change A to 60 and press **Save**.
   - *Expected*: the PUT answers 2xx and the dialog closes; the API holds A 60 and B 40 and no share for the default; the table gains a "Split" column whose row reads "<A> 60 %" and "<B> 40 %" and does not name the default pool.
5. They press **Add period**, enter the date 2051-02-06 and look at the split.
   - *Expected*: the fields read "60 %" (A) and "40 %" (B), the split in force before the date; they enter 10 man-days and **Create** without touching them: the API holds two periods, and the second's split equals the first's.

## Scenario: a project is given a pool in its editor and one of its milestones overrides it

1. Two pools, a team, a project created WITHOUT a pool (it lands in the default) and two milestones of the team scheduled in January 2051 are made through the API. The administrator opens Plan narrowed to the project and chooses **Edit** from its row menu.
   - *Expected*: the "Pool" field reads the default pool's name.
2. They pick pool A and press **Save**.
   - *Expected*: the PUT `/details` answers 2xx and the dialog closes; the API's project has A as its pool.
3. They open the project page.
   - *Expected*: the facts line reads "Pool: <A>"; the timeline has no "Pool" column (both scheduled rows inherit A).
4. They choose **Edit** from the second milestone's row menu.
   - *Expected*: its "Pool" field reads "Same as the project (<A>)".
5. They pick pool B and press **Save**.
   - *Expected*: the PUT answers 2xx; the API says the milestone's `poolId` and `effectivePoolId` are B, the first milestone's `poolId` is null and its effective pool A; the timeline gains a "Pool" column: the first row names A without the note "This milestone has its own pool, not its project's", the second row names B with it.
6. They open the second milestone's editor again, pick "Same as the project (<A>)" and **Save**.
   - *Expected*: the API's `poolId` is null again and the "Pool" column goes.

## Scenario: the Load picker switches the team page to one pool, and a week over in one pool only carries the pool-over mark

1. Through the API: two pools A and B, a team with 10 MD/week from Monday 2051-01-02 split 60/40, and one 5 MD milestone of a project in pool B scheduled Monday 2051-01-02 to Friday 01-06. The administrator opens the team page.
   - *Expected*: the strip's cell of the week of 2051-01-02 reads "5 of 10 man-days" (`data-overloaded` false) and carries the pool-over mark (`data-pool-overloaded` true, one `data-part="pool-over"`).
2. They choose pool B in the **Load** picker.
   - *Expected*: the cell reads "5 of 4 man-days", is overloaded (`data-overloaded` true) and has no pool-over mark.
3. They choose pool A.
   - *Expected*: the cell is not overloaded and has no mark.
4. They choose **Total** again, press **Show the weekly figures** and read the week's row.
   - *Expected*: the diamond is back; the table has a "Pools" column; the week's row says "Pool over its share" and "over its share by 1.00" and does not say "Overloaded".

## Scenario: a schedule proposal places each milestone against its own pool's capacity

1. Through the API: two pools; a team with 10 MD/week from Monday 2051-01-02 for pool A alone and from Monday 2051-02-06 50/50 between A and B (no WIP limit); a project in pool A with `x` (4 MD, inherits A) and `y` (2 MD, overrides to B), both unscheduled. The administrator opens the team page and presses **Propose schedule**.
   - *Expected*: the answer is 200 and the "Proposed schedule" section opens with "2 moves · 2 newly scheduled · 0 stay · 0 could not be placed".
2. They read the table.
   - *Expected*: `x` reads "Unscheduled → 2051-01-02 to 2051-01-03, 2 working days" with "Pool: <A>" (two days at A's 2 MD a day); `y` reads "Unscheduled → 2051-02-06 to 2051-02-07, 2 working days" with "Pool: <B>" - B has no share before 02-06, and the team's total room in January is not borrowed; the timeline has the two dashed bars, `y`'s named "Proposed: <y>, 2051-02-06 to 2051-02-07, read-only".

## Scenario: the Prioritization pool filter narrows the rows to the projects in that pool

1. Two pools and a program with two unranked projects, one in each pool, are made through the API. The administrator opens `/roadmap?mode=prioritization` narrowed to the program.
   - *Expected*: both projects' rows are listed.
2. They open the filters and pick pool A in the **Pool** select.
   - *Expected*: only A's project is listed and the address names `poolId=<A>`.
3. They pick pool B, then press **Clear pool filter**.
   - *Expected*: B's project alone, then both again with no `poolId` in the address.

## Not covered here (and why)

- Make default: moves the global default, so it is `capacity-pools-default.spec.ts`'s alone (its own Playwright project, after every other file); `CapacityPools.test.tsx` also pins the menu item, the call and the badge moving.
- The baseline's frozen split and the Flow import's split: the baseline section of the web is its own slice; `CapacityImportApplyTest` and `BaselinePoolCaptureTest` pin the server side.
- The "Change split…" dialog (`applyToLater`, a Flow row): `TeamCapacity.split.test.tsx`, `TeamCapacityPoolSplitTest`; the editor's split is what the browser path here drives.
- The delete's "in use" refusal with its counts: a pool is in use through a project, a milestone override or a capacity period; the page test (`CapacityPools.test.tsx`) pins the dialog's wording from the server's answer, and the server suite pins the counts.
- The cap of 20 pools: it would need twenty writes to the shared registry; the page test pins the editor's message.
