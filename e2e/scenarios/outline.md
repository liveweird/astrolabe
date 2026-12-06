# Project outlines (the breakdown, the apply and its versions)

- **Spec**: [tests/outline.spec.ts](../tests/outline.spec.ts)
- **Actors**: a throwaway project OWNER login (its person owns the project; it edits and applies), in one test a second throwaway regular login that owns nothing (the reader); a login-less lead owns the work stream and program. The seed administrator only seeds and cleans up through the API.
- **Owns** (exclusive server-side state): one world per test, seeded through the API and deleted by the afterEach, the project first (its milestones go with it), then program, work stream, team, people, users; unique `e2e-outline-*` names. The world is a team with no capacity, a work stream, a program and a project owned by the owner, with milestones as each scenario needs (`e2e Design`, `e2e Legacy`, `e2e Alpha`: the milestone names carry `e2e` so they are found as the suite's own). The dated milestone (`e2e Design`, 2052-01-08..2052-01-19, a Monday to a Friday) is the only one with dates: 2052 is the outline spec's year, nothing writes a holiday there and no timeline or proposal is read. `outlineWorld.ts` seeds the draft and applies it through the API where a scenario is not about building it (the same helpers seed `accessibility-baselines.spec.ts`'s outline world). Every apply freezes a version and a version is never deleted, so the frozen rows stay in the stack's database after the test; they hang on a soft-deleted project. No lock: the apply writes only milestones of the world's own team, and no holiday or default pool is touched.

## Scenario: an owner builds an outline with the keyboard and applies it

1. The owner opens the project's outline page. The list starts from the project's milestones, linked: the scheduled `e2e Design` (5 man-days) and the unscheduled `e2e Legacy` (2).
   - *Expected*: both have a row in the list; the tree is empty.
2. They remove `e2e Legacy` from the list through its row menu and add the new milestone `e2e Build` with the world's team.
   - *Expected*: the list has `e2e Design` and `e2e Build`; `e2e Legacy` is listed under "Not in the outline".
3. They press **Add item** and type three top-level items (Enter commits one and opens the next, Escape ends the run), then, on the first, Ctrl+Shift+Enter and two sub-items.
   - *Expected*: the rows are in the typed order; the sub-items are one level deeper (`aria-level`).
4. For each leaf they edit the estimate (Enter, type, Enter), press a priority letter (M, S, C) and choose the milestone (Enter on the cell, the select, Enter): "Sketch the screens" 3 Must and "Review the sketches" 1.5 Should to `e2e Design`, "Ship the build" 2.25 Could to `e2e Build`, "Retire the old tool" 4 to Won't do.
   - *Expected*: the parent's estimate reads the sum 4.5; the list shows `e2e Design` "M 3 · S 1.5" with "In the plan: 5 man-days" beside the outline's 4.5, `e2e Build` "C 2.25"; the page saves by itself (`data-save-state` reaches `saved`) and "What's missing" says the outline is ready.
5. They press **Apply to the plan…**.
   - *Expected*: the dialog says one milestone to create (`e2e Build`, 2.25 man-days), one to update (5 → 4.5 man-days), none left as they are; the milestone the list does not name (`e2e Legacy`) is listed; "Set aside as Won't do: 4 man-days".
6. They confirm.
   - *Expected*: "Applied as version 1. Milestones created: 1. Updated: 1." with a link to the version; the plan (read through the API) holds `e2e Design` at 4.5 on the SAME dates, `e2e Build` at 2.25 and unscheduled, `e2e Legacy` unchanged (2, unscheduled); the Versions table lists version 1.

## Scenario: a review and a second apply give two versions and the first shows what changed

1. The world's outline is seeded and applied once through the API (version 1: `e2e Alpha` 4.5 from two leaves, `e2e Build` new, `e2e Legacy` unlisted). The owner opens the outline page and changes the estimate of "Sketch the screens" from 3 to 5.
   - *Expected*: the cell reads 5.
2. They press **Apply to the plan…**.
   - *Expected*: the dialog says none to create, one to update (4.5 → 6.5 man-days), one left as it is (`e2e Build`).
3. They confirm and close the dialog.
   - *Expected*: "Applied as version 2. Milestones created: 0. Updated: 1."; `e2e Alpha` is 6.5 in the plan; the Versions table lists version 2 and version 1.
4. They open version 1.
   - *Expected*: the heading "Version 1", the frozen tree (read-only, "Sketch the screens" 3), "Changes since" saying the outline differs: the item table names "Sketch the screens" with "Estimate: 3 → 5", the list table shows `e2e Alpha` 4.5 then 6.5, "Changed only" is on.

## Scenario: a reader sees the outline read-only

1. The outline is seeded and applied through the API. A regular login that owns nothing opens the outline page; the page's requests are recorded.
   - *Expected*: the page reads "You can read this outline.", the tree is `aria-readonly`, the leaf's estimate shows, the missing list says the outline is ready.
2. They look for editing controls.
   - *Expected*: no **Apply to the plan…**, no toolbar, no drag grip, no row menu, no "Add a milestone" group and no field in the list.
3. They focus a name cell and press Enter, type a letter and press Delete.
   - *Expected*: no editor opens and the row is still there.
4. They open version 1 from the Versions table.
   - *Expected*: the version page opens with no grip; no request of the whole test but a GET touched the outline.

## Scenario: a reload keeps the draft the page saved by itself

1. The owner opens the project page and follows its **Outline** link.
   - *Expected*: the address is the project's `/outline`.
2. They add one item, name it and give it an estimate of 2.5, then wait for `data-save-state` to read `saved`.
   - *Expected*: the server's draft (read through the API) holds that one item.
3. They reload the page.
   - *Expected*: the item and its estimate are there and the state reads `saved`.

## Scenario: a pointer drag moves a row with everything below it and the move is saved

1. The draft has four items through the API: Alpha, Bravo with the sub-item "Bravo sub-item", Charlie, all but the sub-item at the top level. The owner opens the page.
   - *Expected*: the rows are in that order.
2. They press the pointer on Bravo's grip, move past the 5 px activation and 20 px to the right on the same line, and hold.
   - *Expected*: the drop line shows level 2; Bravo's rows are held (`data-held`).
3. They release.
   - *Expected*: the status region says Bravo moved to level 2; Bravo is level 2 and its sub-item level 3 under Alpha, the order unchanged; the page saves (a 200 PUT, `saved`) and the server's draft holds the levels 1, 2, 3, 1.

## Scenario: an editor opened from the row menu keeps the focus after the menu has closed

1. A draft with one item "Existing item" is seeded. The owner opens its row menu and chooses **Add an item below**.
   - *Expected*: once the menu is gone the new name field is open and holds the focus (Mantine's focus return to the kebab does not take it); typing a name and Enter commits it and opens the next, Escape ends the run.
2. They open the new item's menu and choose **Rename**.
   - *Expected*: its name field holds the focus; a new name and Enter commit it; after the save the server's draft reads "Existing item" and the new name.

## Scenario: an incomplete leaf blocks the apply and the dialog offers no confirm

1. The draft has a leaf assigned to no milestone and a leaf assigned to `e2e Alpha` with no estimate (through the API). The owner opens the page.
   - *Expected*: "What's missing" names both leaves; **Show** on the first moves the focus to its name cell.
2. They press **Apply to the plan…**.
   - *Expected*: the dialog says "The outline cannot be applied yet", lists the blockers and has no **Apply to the plan** button.
3. They cancel.
   - *Expected*: the dialog closes with the focus back on the opener; the plan's `e2e Alpha` still has 4 man-days.
