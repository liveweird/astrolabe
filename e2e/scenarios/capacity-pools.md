# Capacity pools (the registry page)

- **Spec**: [tests/capacity-pools.spec.ts](../tests/capacity-pools.spec.ts)
- **Actors**: the seed administrator (adds, renames, deletes; seeds through the API); one throwaway regular user (reads)
- **Owns** (exclusive server-side state): **every write to the capacity pool registry** - the registry is global state, like the holiday dictionary, and
  this is the only spec that writes pools, and it never moves the default pool. Each pool it creates has a unique `e2e-pool-*` name and is deleted by the afterEach,
  so a failed step leaves nothing behind. The default is read from the API when a test needs it, never assumed. No assertion reads the registry's size or
  relies on a pool this spec did not create. Also one throwaway user (the reader, `E2E Pool Reader`), removed through the Users page.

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

## Not covered here (and why)

- Make default: it moves the global default, which no e2e does (a project created by another spec meanwhile would land in the moved-to pool); `CapacityPools.test.tsx` pins the menu item, the call and the badge moving.
- The delete's "in use" refusal with its counts: a pool is in use through a project, a milestone override or a capacity period, whose writes come with the
  later slices; the page test (`CapacityPools.test.tsx`) pins the dialog's wording from the server's answer, and the server suite pins the counts.
- The cap of 20 pools: it would need twenty writes to the shared registry; the page test pins the editor's message.
