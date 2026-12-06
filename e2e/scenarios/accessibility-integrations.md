# Accessibility smoke (axe, WCAG A/AA), part 3: the Jira pages and the Flow pages

- **Spec**: [tests/accessibility-integrations.spec.ts](../tests/accessibility-integrations.spec.ts)
- **Actors**: the seed administrator (`admin@astrolabe.local`) and, in the Jira pages and the Flow pages describes, one throwaway ADMINISTRATOR each (`e2e-axe-jira-runner-*`, `e2e-axe-flow-runner-*`, made in that describe's beforeAll and deleted in its afterAll) who asks for the describe's one manual run through the API (a run rides a per-USER `sync-run` bucket, 10 a minute, so each block asks as its own account).
- **Owns** (exclusive server-side state): for the Jira pages, a world and a connection of their own (a team, a person, a work stream, a program, a project, one milestone and one Jira connection scoped to the stub's `E2E` project with a unique throwaway site and one milestone binding to the stub's `E2E-4`, unique `e2e-axe-jira-*` names, dated in 2044), created in that describe's beforeAll and deleted in its afterAll, the connection first (its binding goes with it), and its throwaway administrator (the one that asks for the run). The connection is manual-only and runs once, manually, in the beforeAll (its status reads Current); the one Deviations scan that acknowledges the binding withdraws it again in a `finally`. For the Flow pages (1.5), a team (`e2e-axe-flow-team-*`) and a Flow connection (`e2e-axe-flow-connection-*`, base URL `E2E_FLOW_STUB_ORIGIN`, the stub's token, manual-only, tested once through the API - one call of the `flow-test` bucket - and read once in the beforeAll) with the team linked to the stub's "Axe Flow Team" (2026 dates, three current members and one former), created in that describe's beforeAll and deleted in its afterAll, the connection first (its link goes with it), and its throwaway administrator (the one that asks for the read); no scan presses Test connection, and the stub's scenarios are never flipped.

Part 3 of 4 of the accessibility smoke (the others: [accessibility](accessibility.md), [accessibility-detail](accessibility-detail.md), [accessibility-baselines](accessibility-baselines.md)); the four spec files exist so the Playwright workers share the axe sweep (`.claude/docs/build-times.md`, Astrolabe WHY 4). The registered template-title exception (see README.md) holds for each: one `test()` per page is generated from a list, so a section stands in for each list.

## Scenario: /integrations/jira has no WCAG A/AA violations

The Jira pages (v1.1) are one describe of their own with their own world: a connection scoped to the stub's `E2E` project (tested once in the beforeAll through the API - no
scan presses Test connection or Peek, which share the per-IP bucket (10 a minute by default, 30 on the e2e stacks) with `jira-sync.spec.ts` - so the two result tables are axe-scanned by `jira-sync.spec.ts` instead, at no extra call), one
milestone (2044-01-04..2044-01-13, a plan, a team and a person of its own, `e2e-axe-jira-*`) linked to the stub's `E2E-4`, which exists in both of the stub's scenario
states, so nothing here depends on `jira-sync.spec.ts`'s flips or rows. Each test runs in the light scheme and again in the dark one.

1. The administrator opens `/integrations/jira` and waits for the heading and the fixture connection's row link.
   - *Expected*: the scheme is on `<html>` and an axe scan reports zero violations.

## Scenario: /integrations/jira/:id has no WCAG A/AA violations

1. The administrator opens the fixture connection's page and waits for every section: Connection (facts, the "Recent runs" table), Mapping (the discovery report, the mapping
   form, "Peek at an issue") and "Links to plan items" with the fixture milestone's row.
   - *Expected*: zero violations.

## Scenario: /deviations has no WCAG A/AA violations

1. The administrator opens `/deviations?projectId=<fixture project>` and waits for the fixture milestone's row ("Ends 3 working days later than Jira": the orange warning badge).
   - *Expected*: zero violations.

## Scenario: the Jira connection editor modal has no WCAG A/AA violations

1. The administrator opens the registry and presses **New connection**; the scan is scoped to the dialog; Escape closes it.
   - *Expected*: zero violations.
2. They open the fixture row's **Edit** from its row menu (the site read-only, "A token is stored. Leave blank to keep the current token").
   - *Expected*: zero violations.

## Scenario: the Jira bind dialog has no WCAG A/AA violations

1. The administrator opens the fixture connection's page and presses **Link a node…**; the dialog's connection is the page's own, the node picker and the issue-key field are
   shown.
   - *Expected*: the scan scoped to the dialog reports zero violations. (The same dialog is opened from the project page by `jira-sync.spec.ts`.)

## Scenario: the Jira connection editor's Polling controls have no WCAG A/AA violations

1. The administrator opens the fixture connection's page and presses **Edit**: the connection is manual-only, so **Manual only (no polling)** is checked and the interval is disabled.
   - *Expected*: the scan scoped to the dialog reports zero violations.
2. They uncheck it, type 3 in **Polling interval (minutes)** and press **Save**.
   - *Expected*: the rule's refusal ("… from 5 to 1440") shows under the field, nothing is saved, and the scan scoped to the dialog reports zero violations.

## Scenario: /projects/:id with the Flags column and a Jira bar has no WCAG A/AA violations

1. The administrator opens the fixture project's page: the milestone is linked to `E2E-4`, so the **Flags** column holds its key link "E2E-4 (opens in Jira)" and its flag icon, and the dashed Jira bar is drawn under the **Jira dates** toggle (on).
   - *Expected*: zero violations.

## Scenario: /roadmap with a Jira entry in the open flag panel has no WCAG A/AA violations

1. The administrator opens the roadmap (the program pick, stored before the load, narrows it to the fixture program) and presses **Show the N flags**.
   - *Expected*: the flag table lists "1 milestone deviates from Jira"; zero violations.

## Scenario: /deviations with the Acknowledge button and the status badges has no WCAG A/AA violations

1. The administrator opens `/deviations?projectId=<fixture project>&all=false` (the Open list) with the Filters panel open.
   - *Expected*: the milestone's row (two lines since 1.12: End and Renamed) offers **Acknowledge E2E-4: End**, **Acknowledge E2E-4: Renamed** and the head's **Acknowledge all (2)**; "Data from Jira" shows the connection's "Succeeded" badge (the fixture connection ran once, manually, in the beforeAll); the Status select reads Open; zero violations.

## Scenario: /deviations with an acknowledged item has no WCAG A/AA violations

1. The administrator presses **Acknowledge all (2)** (both lines; the row leaves the Open list), then opens `/deviations?projectId=<fixture project>&acknowledged=true`.
   - *Expected*: the row reads "Acknowledged by …" on each line and offers **Unacknowledge E2E-4: End** (and Renamed) and **Withdraw all (2)**; the Status select reads Acknowledged; zero violations. A `finally` withdraws the acknowledgement through the API whatever happened, so the other scans meet the item open.

## Scenario: the telemetry panel's Sync section has no WCAG A/AA violations

1. The administrator opens the telemetry panel from the account menu and expands **Sync**.
   - *Expected*: the table "Sync status per connection" has the fixture connection's row with the state "Current"; zero violations.

(Each of the eleven has a `… in the dark scheme` twin with the dark scheme emulated: `<html>` carries the dark scheme and the scan reports zero violations.)
