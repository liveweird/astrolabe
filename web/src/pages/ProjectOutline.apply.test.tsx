import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { jsonResponse } from "../test/http";
import { forgetKeptOutlineDrafts } from "../hooks/useOutlineDraft";
import { E2, renderOutlinePage, vectorOne } from "../test/outlinePage";
import { versionSummary } from "../test/outlineVersion";

const HASH = "a".repeat(64);
const NEXT_HASH = "b".repeat(64);
const OUTLINE = "GET /api/v1/projects/7/outline";
const APPLY = "POST /api/v1/projects/7/outline/apply";
const VERSIONS = "GET /api/v1/projects/7/outline/versions";

const textOf = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim();
const dialog = () => screen.findByRole("dialog", { name: "Apply the outline to the plan" });
const openApply = async (user = userEvent.setup()) => {
  await user.click(await screen.findByRole("button", { name: "Apply to the plan…" }));
  return { user, modal: await dialog() };
};

/** A draft the server calls ready: the first vector's creates and updates, no blocker. */
const readyDocument = (over = {}) =>
  vectorOne({
    revision: 3,
    preview: {
      ...vectorOne().preview,
      ready: true,
      hash: HASH,
      blockers: [],
      blockerCounts: [],
      kept: [{ entryKey: E2, milestoneId: 13, name: "Review", estimateMd: 1, reason: "NOTHING_ASSIGNED" }],
    },
    ...over,
  });

const applied = { revision: 4, planRevision: 12, version: { id: 31, number: 1 }, created: [{ entryKey: E2, milestoneId: 21 }], updatedIds: [11] };

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(async () => {
  cleanup();
  await Promise.resolve();
  forgetKeptOutlineDrafts();
  vi.unstubAllGlobals();
});

describe("applying an outline", () => {
  test("the dialog shows the server's preview: creates, updates from and to, kept, what is not in the outline, the promises", async () => {
    renderOutlinePage(readyDocument());
    const { modal } = await openApply();
    const view = within(modal);
    expect(modal.getAttribute("aria-modal")).toBe("true");
    expect(await view.findByText("Milestones to create: 1. To update: 1. To leave as they are: 1.")).toBeTruthy();
    expect(textOf(within(view.getByRole("table", { name: "Milestones the apply would create" })).getByText("Build").closest("tr") as HTMLElement)).toBe("BuildDelivery2.25 man-days");
    expect(textOf(view.getByRole("table", { name: "Milestones the apply would change" }))).toBe("Design5 → 4.5 man-days");
    expect(textOf(view.getByRole("table", { name: "Milestones the apply would leave as they are" }))).toBe("ReviewNothing is assigned: the estimate stays1 man-day");
    expect(view.getByText("Not in the outline (1)")).toBeTruthy();
    expect(view.getByText("Legacy")).toBeTruthy();
    expect(view.getByText(/Dates never change; new milestones are created unscheduled\. Nothing is deleted\. A milestone linked to Jira/)).toBeTruthy();
    expect(view.getByText("Set aside as Won't do: 4 man-days, counted in no milestone.")).toBeTruthy();
    expect(view.getByRole("button", { name: "Apply to the plan" })).toBeTruthy();
    // The lead sentence takes the focus when the preview arrives.
    await waitFor(() => expect(document.activeElement?.textContent).toContain("Milestones to create"));
  });

  test("the buttons are one sticky footer, so Apply is never below the fold of a long preview; the figures and rows are laid out for a phone", async () => {
    renderOutlinePage(readyDocument());
    const { modal } = await openApply();
    const view = within(modal);
    await view.findByText("Milestones to create: 1. To update: 1. To leave as they are: 1.");
    const footer = view.getByRole("button", { name: "Apply to the plan" }).parentElement as HTMLElement;
    expect(footer.className).toContain("dialogFooter");
    expect(within(footer).getByRole("button", { name: "Cancel" })).toBeTruthy();
    // A row is a grid on a phone (the name, then its figures) and a figure never breaks across lines ("6 man-/days").
    const row = view.getByText("Build").closest("tr") as HTMLElement;
    expect(row.className).toContain("previewRow");
    expect(view.getByText("2.25 man-days").className).toContain("noBreak");
  });

  test("a draft with blockers lists them and offers no way to confirm", async () => {
    renderOutlinePage(vectorOne());
    const { modal, user } = await openApply();
    const view = within(modal);
    expect(await view.findByText("The outline cannot be applied yet")).toBeTruthy();
    expect(view.getByText("“C2” is not assigned to a milestone or to Won't do")).toBeTruthy();
    expect(view.queryByRole("button", { name: "Apply to the plan" })).toBeNull();
    await user.click(view.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("confirm sends the revision and hash shown, then names the version, takes the relinked draft and refreshes the plan", async () => {
    const bodies: unknown[] = [];
    let current = readyDocument();
    renderOutlinePage(current, {
      routes: {
        [OUTLINE]: () => current,
        [APPLY]: (call) => {
          bodies.push(call.json());
          current = readyDocument({ revision: 4, appliedRevision: 4, lastApplied: { versionId: 31, number: 1, at: Date.UTC(2026, 10, 28, 9, 30), by: null } });
          return applied;
        },
        [VERSIONS]: () => ({ items: current.lastApplied === null ? [] : [versionSummary()], page: 1, pageSize: 20, total: current.lastApplied === null ? 0 : 1 }),
      },
    });
    const { modal, user } = await openApply();
    await user.click(await within(modal).findByRole("button", { name: "Apply to the plan" }));
    expect(await within(modal).findByText("Applied as version 1. Milestones created: 1. Updated: 1.")).toBeTruthy();
    expect(within(modal).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    expect(bodies).toEqual([{ expectedRevision: 3, previewHash: HASH }]);
    expect(within(modal).getByRole("link", { name: "Open version 1" }).getAttribute("href")).toBe("/projects/7/outline/versions/31");
    // The versions list read the new version without a reload.
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Versions of the outline" })).getByText("Version 1")).toBeTruthy());
    expect(within(modal).queryByRole("button", { name: "Apply to the plan" })).toBeNull();
    // Done: the corner X is gone, the footer Close is the one way out.
    await user.click(within(modal).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText(/Applied as version 1 on/)).toBeTruthy();
  });

  test.each([
    ["stale-revision", "The outline was changed elsewhere since you opened this. The preview is reloaded: check it and confirm again."],
    ["stale-outline-preview", "The plan changed since you opened this (a milestone was renamed, added or deleted). The preview is reloaded: check it and confirm again."],
  ])("a 409 %s reloads the preview in place with its notice, and the next confirm uses the new hash", async (type, notice) => {
    const bodies: unknown[] = [];
    let current = readyDocument();
    renderOutlinePage(current, {
      routes: {
        [OUTLINE]: () => current,
        [APPLY]: (call) => {
          bodies.push(call.json());
          if (bodies.length > 1) return applied;
          current = readyDocument({ revision: 5, preview: { ...readyDocument().preview, hash: NEXT_HASH } });
          return jsonResponse(409, { type: `urn:astrolabe:problem:${type}`, title: "Conflict", status: 409 });
        },
      },
    });
    const { modal, user } = await openApply();
    await user.click(await within(modal).findByRole("button", { name: "Apply to the plan" }));
    expect(await within(modal).findByText(notice)).toBeTruthy();
    expect(within(modal).getByText("Milestones to create: 1. To update: 1. To leave as they are: 1.")).toBeTruthy();
    await user.click(within(modal).getByRole("button", { name: "Apply to the plan" }));
    await within(modal).findByText(/Applied as version 1/);
    expect(bodies).toEqual([
      { expectedRevision: 3, previewHash: HASH },
      { expectedRevision: 5, previewHash: NEXT_HASH },
    ]);
  });

  test("a 409 outline-not-ready reloads the preview, which now has blockers and no confirm", async () => {
    let current = readyDocument();
    renderOutlinePage(current, {
      routes: {
        [OUTLINE]: () => current,
        [APPLY]: () => {
          current = vectorOne({ revision: 3 });
          return jsonResponse(409, { type: "urn:astrolabe:problem:outline-not-ready", title: "Conflict", status: 409 });
        },
      },
    });
    const { modal, user } = await openApply();
    await user.click(await within(modal).findByRole("button", { name: "Apply to the plan" }));
    expect(await within(modal).findByText("The outline is no longer ready to apply. The preview is reloaded.")).toBeTruthy();
    expect(within(modal).getByText("The outline cannot be applied yet")).toBeTruthy();
    expect(within(modal).queryByRole("button", { name: "Apply to the plan" })).toBeNull();
  });

  test("another failure is said inline and the preview can be reloaded", async () => {
    renderOutlinePage(readyDocument(), { routes: { [APPLY]: jsonResponse(403, { title: "Forbidden", status: 403 }) } });
    const { modal, user } = await openApply();
    await user.click(await within(modal).findByRole("button", { name: "Apply to the plan" }));
    expect(await within(modal).findByText("You can no longer apply this outline.")).toBeTruthy();
    expect(within(modal).getByRole("button", { name: "Reload the preview" })).toBeTruthy();
  });

  test("a draft that cannot be saved is not previewed: the apply refuses while it is not clean", async () => {
    const bodies: unknown[] = [];
    renderOutlinePage(readyDocument(), {
      put: (body) => {
        bodies.push(body);
        return jsonResponse(403, { title: "no", status: 403 });
      },
      routes: { [APPLY]: () => {
        throw new Error("an apply must not be sent");
      } },
    });
    const grid = await screen.findByRole("treegrid", { name: "Outline breakdown" });
    const cell = within(within(grid).getByText("A1").closest("[role=row]") as HTMLElement).getAllByRole("gridcell")[2];
    act(() => cell.focus());
    const user = userEvent.setup();
    await user.keyboard("s");
    await user.click(screen.getByRole("button", { name: "Apply to the plan…" }));
    const modal = await dialog();
    expect(await within(modal).findByText(/could not be saved, so there is nothing to apply yet/)).toBeTruthy();
    expect(bodies).toHaveLength(1);
    expect(within(modal).queryByRole("button", { name: "Apply to the plan" })).toBeNull();
    expect(within(modal).getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  test("a reader, or an editor who may not apply, has no Apply button but still sees the versions", async () => {
    renderOutlinePage(readyDocument({ can: { edit: true, apply: false } }), {
      routes: { [VERSIONS]: { items: [versionSummary({ number: 2 })], page: 1, pageSize: 20, total: 1 } },
    });
    await screen.findByRole("treegrid", { name: "Outline breakdown" });
    expect(screen.queryByRole("button", { name: "Apply to the plan…" })).toBeNull();
    const versions = await screen.findByRole("table", { name: "Versions of the outline" });
    expect(textOf(within(versions).getByRole("link", { name: "Version 2" }))).toBe("Version 2");
    expect(within(versions).getByRole("link", { name: "Version 2" }).getAttribute("href")).toBe("/projects/7/outline/versions/31");
  });

  test("every part of a preview is worded: a rename, a cut list, unchanged and unscheduled-team rows, blockers cut short", async () => {
    const base = readyDocument();
    renderOutlinePage(
      readyDocument({
        unlistedTruncated: true,
        preview: {
          ...base.preview,
          ready: false,
          blockersTruncated: true,
          blockers: [{ kind: "OUTLINE_EMPTY" }],
          blockerCounts: [{ kind: "OUTLINE_EMPTY", count: 201 }],
          creates: [{ entryKey: E2, name: "Build", teamId: null, teamName: null, estimateMd: 2 }],
          updates: [{ entryKey: E2, milestoneId: 11, nameFrom: "Design", nameTo: "Design v2", estimateFrom: 5, estimateTo: null }],
          kept: [{ entryKey: E2, milestoneId: 13, name: "Review", estimateMd: 1, reason: "UNCHANGED" }],
          totals: { ...base.preview.totals, wontDoMd: 0 },
        },
      }),
    );
    const { modal } = await openApply();
    const view = within(modal);
    expect(await view.findByText("Design → Design v2")).toBeTruthy();
    expect(textOf(view.getByRole("table", { name: "Milestones the apply would change" }))).toBe("Design → Design v25 man-days");
    expect(view.getByText("No change")).toBeTruthy();
    expect(view.getByText("The outline has no items yet")).toBeTruthy();
    expect(view.getByText("Showing the first 1 of 201.")).toBeTruthy();
    expect(view.getByText("Only the first 1 are shown.")).toBeTruthy();
    expect(view.queryByText(/Set aside as Won't do/)).toBeNull();
  });

  test("a preview that cannot be read says so and can be tried again", async () => {
    let fail = false;
    renderOutlinePage(readyDocument(), {
      routes: {
        [OUTLINE]: () => (fail ? jsonResponse(500, { title: "Boom", status: 500 }) : readyDocument()),
      },
    });
    // The page has its document from the first read; the preview's read fails.
    const user = userEvent.setup();
    await screen.findByRole("treegrid", { name: "Outline breakdown" });
    fail = true;
    await user.click(screen.getByRole("button", { name: "Apply to the plan…" }));
    const modal = await dialog();
    expect(await within(modal).findByText("Could not read what an apply would do.")).toBeTruthy();
    expect(within(modal).getByRole("alert")).toBeTruthy();
    fail = false;
    await user.click(within(modal).getByRole("button", { name: "Try again" }));
    expect(await within(modal).findByRole("button", { name: "Apply to the plan" })).toBeTruthy();
  });

  test.each([["answered", false], ["failed", true]])("closing while the preview is being read drops its answer (%s)", async (_name, fails) => {
    let release: (() => void) | null = null;
    let calls = 0;
    renderOutlinePage(readyDocument(), {
      routes: {
        [OUTLINE]: async () => {
          if (++calls > 1) await new Promise<void>((resolve) => (release = resolve));
          return calls > 1 && fails ? jsonResponse(500, { title: "Boom", status: 500 }) : readyDocument();
        },
      },
    });
    const user = userEvent.setup();
    await screen.findByRole("treegrid", { name: "Outline breakdown" });
    await user.click(screen.getByRole("button", { name: "Apply to the plan…" }));
    const modal = await dialog();
    await user.click(within(modal).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => {
      (release as (() => void) | null)?.();
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("Escape closes the dialog and the focus goes back to the opener", async () => {
    renderOutlinePage(readyDocument());
    const { modal, user } = await openApply();
    await within(modal).findByText("Milestones to create: 1. To update: 1. To leave as they are: 1.");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Apply to the plan…" })));
  });

  test("a success refreshes the project's and the teams' views; the dialog says done only after the page took the relinked draft", async () => {
    let current = readyDocument();
    let release: (() => void) | null = null;
    let holds = 0;
    const view = renderOutlinePage(current, {
      routes: {
        [OUTLINE]: async () => {
          if (holds > 0) {
            holds--;
            await new Promise<void>((resolve) => (release = resolve));
          }
          return current;
        },
        [APPLY]: () => {
          holds = 1;
          current = readyDocument({ revision: 4, appliedRevision: 4 });
          return applied;
        },
      },
    });
    const { queryClient } = view;
    const project = ["plan", "project", 7, { baseline: null }];
    const team = ["plan", "team", 3, { baseline: null, chain: false }];
    queryClient.setQueryData(project, { revision: 1 });
    queryClient.setQueryData(team, { revision: 1 });
    const { modal, user } = await openApply();
    await user.click(await within(modal).findByRole("button", { name: "Apply to the plan" }));
    // The relinked draft is still being read: the apply is not announced as done yet.
    await waitFor(() => expect(release).not.toBeNull());
    expect(within(modal).queryByText(/Applied as version/)).toBeNull();
    await act(async () => {
      (release as (() => void) | null)?.();
    });
    expect(await within(modal).findByText(/Applied as version 1/)).toBeTruthy();
    expect(queryClient.getQueryState(project)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryData(team)).toBeUndefined();
  });

  test("a relinked draft that cannot be read does not undo the apply or skip the refresh", async () => {
    let current = readyDocument();
    let broken = false;
    const view = renderOutlinePage(current, {
      routes: {
        [OUTLINE]: () => (broken ? jsonResponse(500, { title: "Boom", status: 500 }) : current),
        [APPLY]: () => {
          broken = true;
          current = readyDocument({ revision: 4, appliedRevision: 4 });
          return applied;
        },
      },
    });
    const project = ["plan", "project", 7, { baseline: null }];
    view.queryClient.setQueryData(project, { revision: 1 });
    const { modal, user } = await openApply();
    await user.click(await within(modal).findByRole("button", { name: "Apply to the plan" }));
    expect(await within(modal).findByText(/Applied as version 1/)).toBeTruthy();
    expect(view.queryClient.getQueryState(project)?.isInvalidated).toBe(true);
  });
});
