# Capacity pools: moving the default

- **Spec**: [tests/capacity-pools-default.spec.ts](../tests/capacity-pools-default.spec.ts)
- **Actors**: the seed administrator
- **Owns** (exclusive server-side state): **the default capacity pool**. It is global state that every project and capacity period another file creates reads, so this file runs in its own Playwright project
  (`chromium-default-pool`, `dependencies: ["chromium"]`, see `playwright.config.ts`): alone, after every other file has finished. It moves the default to one throwaway `e2e-pool-default-*` pool and back inside the one test;
  the afterEach restores the original through the API whatever failed and deletes the throwaway pool. The original default is read from the API, never assumed.

## Scenario: an administrator makes a second pool the default and puts the original back

1. A second pool is created through the API; the administrator reads the current default from the API and opens **Capacity pools**.
   - *Expected*: the original default's row carries the "Default" badge and the second pool's does not.
2. They choose **Make default: <second pool>** from the second pool's row menu.
   - *Expected*: the PUT `/default` answers 204 and the toast "Default capacity pool changed" shows; the badge sits on the second pool's row and left the original's; the API's default is not the original.
3. They choose **Make default: <original>** from the original's row menu.
   - *Expected*: the badge is back on the original, gone from the second pool, and the API's default is the original again.
