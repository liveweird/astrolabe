import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { headingOutline } from "../test/headings";
import { jsonResponse } from "../test/http";
import { forgetKeptOutlineDrafts } from "../hooks/useOutlineDraft";
import { E1, E2, renderOutlinePage, vectorOne } from "../test/outlinePage";

/** An element's text as a reader gets it: whitespace collapsed. */
const textContent = (element: Element): string => (element.textContent ?? "").replace(/\s+/g, " ").trim();

const treegrid = () => screen.findByRole("treegrid", { name: "Outline breakdown" });
const rowOf = (grid: HTMLElement, name: string) => within(grid).getByText(name).closest<HTMLElement>("[role=row]") as HTMLElement;
const cellOf = (grid: HTMLElement, name: string, c: number) => within(rowOf(grid, name)).getAllByRole("gridcell")[c];
const NAME = 0;
const ESTIMATE = 1;
const PRIORITY = 2;
const MILESTONE = 3;
const saveState = () => document.querySelector("[data-save-state]")?.getAttribute("data-save-state");
const said = () => textContent(screen.getAllByRole("status").find((region) => region.getAttribute("aria-live") === "polite") as HTMLElement).replace(/\u00a0/g, "");
const names = (grid: HTMLElement) => within(grid).getAllByRole("row").slice(1).map((row) => `${row.getAttribute("aria-level")}:${textContent(within(row).getAllByRole("gridcell")[0])}`);

/** The debounce, advanced by hand: a save is out after this, and the state is read once the page has taken the answer. */
async function settle(state: string) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });
  await waitFor(() => expect(saveState()).toBe(state));
}

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(async () => {
  // Leaving the page sends what is unsaved: let that meet the stub before the stubs go.
  cleanup();
  await Promise.resolve();
  forgetKeptOutlineDrafts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A list entry's row, found by the name in its field (an editor) or its text. */
const entryRow = (name: string) => (within(screen.getByRole("table", { name: "Milestones of the list" })).getByDisplayValue(name).closest("tr") as HTMLElement);

/** The grid with the focus on one cell. */
async function focused(name: string, c = NAME, over = {}, options: Parameters<typeof renderOutlinePage>[1] = {}) {
  const view = renderOutlinePage(vectorOne(over), options);
  const grid = await treegrid();
  act(() => cellOf(grid, name, c).focus());
  return { grid, ...view, user: userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) }) };
}

describe("editing the tree with the keyboard", () => {
  test("an editor sees the toolbar and a treegrid that is not read-only; the heading outline is the reader's", async () => {
    renderOutlinePage(vectorOne());
    const grid = await treegrid();
    expect(grid.hasAttribute("aria-readonly")).toBe(false);
    expect(screen.getByRole("toolbar", { name: "Outline editing" })).toBeTruthy();
    expect(within(grid).getAllByRole("columnheader")).toHaveLength(5);
    expect(saveState()).toBe("saved");
    expect(headingOutline()).toEqual([
      [2, "Outline"],
      [3, "Breakdown"],
      [3, "Milestones"],
      [4, "Not in the outline"],
      [3, "What's missing"],
      [3, "Versions"],
    ]);
  });

  test("Enter edits the name and Enter commits it; the focus comes back to the cell and the draft is saved by itself", async () => {
    const { grid, user, bodies } = await focused("A1");
    await user.keyboard("{Enter}");
    const input = screen.getByRole("textbox", { name: "Name of A1" }) as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("A1");
    await user.keyboard("Alpha one{Enter}");
    expect(within(grid).queryByRole("textbox")).toBeNull();
    expect(within(grid).getByText("Alpha one")).toBeTruthy();
    expect(document.activeElement).toBe(cellOf(grid, "Alpha one", NAME));
    expect(saveState()).toBe("pending");
    await settle("saved");
    expect(bodies).toHaveLength(1);
    expect(bodies[0].expectedRevision).toBe(3);
    expect(bodies[0].nodes.map((node) => node.name)).toEqual(["A", "Alpha one", "A2", "B", "C", "C1", "C2"]);
    expect(said()).toBe("Saved.");
  });

  test("typing starts the edit with that character; Escape drops it", async () => {
    const { grid, user } = await focused("B");
    await user.keyboard("x");
    const input = screen.getByRole("textbox", { name: "Name of B" }) as HTMLInputElement;
    expect(input.value).toBe("x");
    await user.keyboard("yz{Escape}");
    expect(within(grid).getByText("B")).toBeTruthy();
    expect(document.activeElement).toBe(cellOf(grid, "B", NAME));
    expect(saveState()).toBe("saved");
  });

  test("an estimate: a comma is a decimal point, the sums follow at once, and an invalid one stays open", async () => {
    const { grid, user, bodies } = await focused("A1", ESTIMATE);
    await user.keyboard("{F2}");
    const input = screen.getByRole("textbox", { name: "Estimate of A1, in man-days" }) as HTMLInputElement;
    await user.keyboard("abc");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("textbox", { name: "Estimate of A1, in man-days" })).toBeTruthy();
    await user.clear(input);
    await user.keyboard("2,5{Enter}");
    expect(textContent(cellOf(grid, "A1", ESTIMATE))).toBe("2.5");
    expect(textContent(cellOf(grid, "A", ESTIMATE))).toBe("4");
    expect(textContent(entryRow("Design"))).toContain("M 2.5 · S 1.5 · C 0");
    expect(textContent(entryRow("Design"))).toContain("In the plan: 5 man-days");
    expect(bodies).toHaveLength(0);
  });

  test("the priority keys set Must, Should, Could and none on the priority cell; on the name cell a letter is typing", async () => {
    const { grid, user } = await focused("A2", PRIORITY);
    await user.keyboard("m");
    expect(textContent(cellOf(grid, "A2", PRIORITY))).toBe("Must");
    await user.keyboard("c");
    expect(textContent(cellOf(grid, "A2", PRIORITY))).toBe("Could");
    await user.keyboard("-");
    expect(textContent(cellOf(grid, "A2", PRIORITY))).toBe("—");
    expect(textContent(entryRow("Design"))).toContain("M 3 · S 0 · C 0 · no priority 1.5");
    act(() => cellOf(grid, "A2", NAME).focus());
    await user.keyboard("m");
    expect(screen.getByRole("textbox", { name: "Name of A2" })).toBeTruthy();
  });

  test("the milestone cell assigns a leaf; the missing list follows from the local document", async () => {
    const { grid, user } = await focused("C2", MILESTONE);
    expect(screen.getByText("“C2” is not assigned to a milestone or to Won't do")).toBeTruthy();
    await user.keyboard("{Enter}");
    await user.selectOptions(screen.getByRole("combobox", { name: "Milestone of C2" }), "Build");
    await user.keyboard("{Enter}");
    expect(textContent(cellOf(grid, "C2", MILESTONE))).toBe("Build");
    expect(screen.queryByText("“C2” is not assigned to a milestone or to Won't do")).toBeNull();
    expect(screen.getByText("“C2” is assigned to a milestone but has no estimate")).toBeTruthy();
    await user.keyboard("{ArrowLeft}{ArrowLeft}{Enter}");
    await user.keyboard("1{Enter}");
    expect(screen.getByText("Nothing is missing: the outline is ready to apply.")).toBeTruthy();
  });

  test("Tab commits and moves to the next editable cell, Shift+Tab to the one before", async () => {
    const { grid, user } = await focused("A1");
    await user.keyboard("{F2}X{Tab}");
    expect(within(grid).getByText("X")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Estimate of X, in man-days" })).toBeTruthy();
    await user.keyboard("{Tab}");
    expect(screen.getByRole("combobox", { name: "Priority of X" })).toBeTruthy();
    await user.keyboard("{Tab}");
    expect(screen.getByRole("combobox", { name: "Milestone of X" })).toBeTruthy();
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(screen.getByRole("combobox", { name: "Priority of X" })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(cellOf(grid, "X", PRIORITY));
  });
});

describe("typing with a layout's own keys, and the Polish priority letters", () => {
  test("Option or AltGr letters start an edit on the name cell", async () => {
    const { user } = await focused("B");
    await user.keyboard("{Alt>}ą{/Alt}");
    expect((screen.getByRole("textbox", { name: "Name of B" }) as HTMLInputElement).value).toBe("ą");
    await user.keyboard("{Escape}");
    await user.keyboard("{Alt>}{Shift>}Ś{/Shift}{/Alt}");
    expect((screen.getByRole("textbox", { name: "Name of B" }) as HTMLInputElement).value).toBe("Ś");
  });

  test("K, W and O set Must, Should and Could on the priority cell", async () => {
    const { grid, user } = await focused("A2", PRIORITY);
    await user.keyboard("k");
    expect(textContent(cellOf(grid, "A2", PRIORITY))).toBe("Must");
    await user.keyboard("o");
    expect(textContent(cellOf(grid, "A2", PRIORITY))).toBe("Could");
    await user.keyboard("w");
    expect(textContent(cellOf(grid, "A2", PRIORITY))).toBe("Should");
  });
});

describe("where the focus goes", () => {
  test("a menu item that opens an editor keeps it: the editor is open, focused and not committed when the menu has gone", async () => {
    const { grid, user } = await focused("B");
    await user.click(within(rowOf(grid, "B")).getByRole("button", { name: "Operations for B" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add an item below" }));
    const input = await screen.findByRole("textbox", { name: "Name of New item" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    await user.click(within(rowOf(grid, "B")).getByRole("button", { name: "Operations for B" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    await waitFor(() => expect(document.activeElement).toBe(within(grid).getByRole("textbox", { name: "Name of B" })));
  });

  test("an undo that removes the focused row moves the focus to the row that took its place", async () => {
    const { grid, user } = await focused("B");
    await user.keyboard("{Control>}{Enter}{/Control}Docs{Enter}{Escape}");
    expect(document.activeElement).toBe(cellOf(grid, "Docs", NAME));
    await user.keyboard("{Control>}z{/Control}{Control>}z{/Control}");
    expect(within(grid).queryByText("Docs")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(cellOf(grid, "C", NAME)));
  });

  test("deleting the last row puts the focus on Add item; a confirmed delete lands it on the next row once the dialog has gone", async () => {
    const { user } = await focused("B");
    await user.keyboard("{Delete}");
    await waitFor(() => expect(document.activeElement).toBe(cellOf(screen.getByRole("treegrid"), "C", NAME)));
    cleanup();
    renderOutlinePage(vectorOne({ nodes: [vectorOne().nodes[3]], entries: [], unlisted: [] }));
    const grid = await treegrid();
    act(() => cellOf(grid, "B", NAME).focus());
    await userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) }).keyboard("{Delete}");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add item" })));
  });

  test("a confirmed delete moves the focus to the row that took its place, after the dialog has closed", async () => {
    const { grid, user } = await focused("A");
    await user.keyboard("{Delete}");
    const dialog = await screen.findByRole("dialog", { name: "Delete item?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(cellOf(grid, "B", NAME)));
  });
});

describe("what is said", () => {
  test("Saved is not said on top of a command's own announcement, but a save with nothing said before it is", async () => {
    const { grid, user } = await focused("B");
    await user.keyboard("{Delete}");
    // A save that comes back within a second of the command (the tab was hidden) leaves the command's words in place.
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(saveState()).toBe("saved"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    expect(said()).toBe("Deleted “B”.");
    act(() => cellOf(grid, "C", NAME).focus());
    await user.keyboard("{F2}Cee{Enter}");
    await settle("saved");
    expect(said()).toBe("Saved.");
  });
});

describe("adding", () => {
  test("Ctrl+Enter adds an item below with its name in edit; Enter opens the next sibling and an empty name ends the run", async () => {
    const { grid, user } = await focused("B");
    await user.keyboard("{Control>}{Enter}{/Control}");
    const input = screen.getByRole("textbox", { name: "Name of New item" }) as HTMLInputElement;
    expect(input.value).toBe("New item");
    expect(said()).toBe("New item added, its name in edit.");
    await user.keyboard("Docs{Enter}");
    expect(screen.getByRole("textbox", { name: "Name of New item" })).toBeTruthy();
    await user.keyboard("More{Enter}");
    await user.keyboard("{Backspace}{Enter}");
    expect(within(grid).queryByRole("textbox")).toBeNull();
    expect(names(grid)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:Docs", "1:More", "1:C", "2:C1", "2:C2"]);
    expect(document.activeElement?.closest("[data-node-key]")).toBeTruthy();
  });

  test("Escape on a row just added takes the addition back", async () => {
    const { grid, user } = await focused("B");
    await user.keyboard("{Control>}{Enter}{/Control}{Escape}");
    expect(names(grid)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:C", "2:C1", "2:C2"]);
    expect(screen.getByRole("button", { name: "Undo" }).hasAttribute("disabled")).toBe(true);
    expect(saveState()).toBe("saved");
  });

  test("Ctrl+Shift+Enter adds a sub-item; a leaf that gains it hands over its estimate, priority and assignment", async () => {
    const { grid, user } = await focused("B");
    await user.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    await user.keyboard("Part{Enter}{Escape}");
    expect(names(grid)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "2:Part", "1:C", "2:C1", "2:C2"]);
    expect(within(rowOf(grid, "Part")).getAllByRole("gridcell").map(textContent).slice(0, 4)).toEqual(["Part", "2.25", "Could", "Build"]);
    expect(textContent(cellOf(grid, "B", ESTIMATE))).toBe("2.25");
    expect(rowOf(grid, "B").getAttribute("aria-expanded")).toBe("true");
  });

  test("the toolbar adds below the row the focus last sat in, and the first item into an empty outline", async () => {
    const { grid, user } = await focused("A2");
    await user.click(screen.getByRole("button", { name: "Add item" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Add sub-item" }));
    expect(within(grid).getByRole("textbox", { name: "Name of New item" })).toBeTruthy();
    await user.keyboard("{Escape}");
    cleanup();
    renderOutlinePage(vectorOne({ nodes: [], entries: [], unlisted: [] }));
    await user.click(await screen.findByRole("button", { name: "Add item" }));
    expect(screen.getByRole("textbox", { name: "Name of New item" })).toBeTruthy();
    await user.keyboard("First{Enter}{Backspace}{Enter}");
    expect(within(screen.getByRole("treegrid")).getByText("First")).toBeTruthy();
  });
});

describe("structure", () => {
  const altShift = (key: string) => `{Alt>}{Shift>}{${key}}{/Shift}{/Alt}`;

  test("Alt+Shift+Down and Up move a node with its subtree among its siblings, say where it is and keep the focus on it", async () => {
    const { grid, user } = await focused("A");
    await user.keyboard(altShift("ArrowDown"));
    expect(names(grid)).toEqual(["1:B", "1:A", "2:A1", "2:A2", "1:C", "2:C1", "2:C2"]);
    expect(said()).toBe("“A” moved down: position 2 of 3.");
    expect(document.activeElement).toBe(cellOf(grid, "A", NAME));
    await user.keyboard(altShift("ArrowUp"));
    expect(names(grid)[0]).toBe("1:A");
    expect(said()).toBe("“A” moved up: position 1 of 3.");
    await user.keyboard(altShift("ArrowUp"));
    expect(said()).toBe("That move is not possible here.");
  });

  test("Alt+Shift+Right indents under the node above and Left outdents; a leaf that becomes a parent says what it lost", async () => {
    const { grid, user } = await focused("C");
    await user.keyboard(altShift("ArrowRight"));
    expect(names(grid)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "2:C", "3:C1", "3:C2"]);
    expect(said()).toContain("“C” indented: level 2, position 1 of 1.");
    expect(said()).toContain("“B” now has a sub-item, so its estimate, priority and assignment were cleared; undo restores them.");
    expect(within(rowOf(grid, "B")).getAllByRole("gridcell").map(textContent)).toEqual(["B", "0", "", "", ""]);
    expect(document.activeElement).toBe(cellOf(grid, "C", NAME));
    await user.keyboard(altShift("ArrowLeft"));
    expect(names(grid)[4]).toBe("1:C");
    await user.keyboard("{Control>}z{/Control}{Control>}z{/Control}");
    expect(within(rowOf(grid, "B")).getAllByRole("gridcell").map(textContent).slice(0, 4)).toEqual(["B", "2.25", "Could", "Build"]);
  });

  test("Delete removes a leaf at once; a parent asks first, and undo brings it back with everything under it", async () => {
    const { grid, user } = await focused("B");
    await user.keyboard("{Delete}");
    expect(within(grid).queryByText("B")).toBeNull();
    expect(said()).toBe("Deleted “B”.");
    act(() => cellOf(grid, "A", NAME).focus());
    await user.keyboard("{Delete}");
    expect(within(grid).getByText("A")).toBeTruthy();
    const dialog = await screen.findByRole("dialog", { name: "Delete item?" });
    expect(within(dialog).getByText(/“A” has 2 items below it/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(names(grid)).toEqual(["1:C", "2:C1", "2:C2"]);
    expect(said()).toBe("Deleted “A” and 2 items below it.");
    act(() => cellOf(grid, "C", NAME).focus());
    await user.keyboard("{Control>}z{/Control}{Control>}z{/Control}");
    expect(names(grid)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:C", "2:C1", "2:C2"]);
    expect(said()).toBe("Undone.");
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(said()).toBe("Redone.");
    expect(within(grid).queryByText("B")).toBeNull();
  });

  test("the toolbar's buttons act on the row the focus last sat in, and are disabled where the move is impossible", async () => {
    const { grid, user } = await focused("B");
    expect((screen.getByRole("button", { name: "Move up" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Outdent" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Move up" }));
    expect(names(grid).slice(0, 4)).toEqual(["1:B", "1:A", "2:A1", "2:A2"]);
    expect(document.activeElement).toBe(cellOf(grid, "B", NAME));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(names(grid)[0]).toBe("1:A");
    await user.click(screen.getByRole("button", { name: "Redo" }));
    expect(names(grid)[0]).toBe("1:B");
  });

  test("the row menu carries the same commands, and assigns everything below a parent", async () => {
    const { grid, user } = await focused("C");
    await user.click(within(rowOf(grid, "C")).getByRole("button", { name: "Operations for C" }));
    // The submenu opens with the Right arrow (a hover is not a keyboard); its items are the entries, Won't do and Not assigned.
    act(() => screen.getByRole("menuitem", { name: "Assign all below to…" }).focus());
    await user.keyboard("{ArrowRight}");
    await user.click(await screen.findByRole("menuitem", { name: "Won't do" }));
    expect(within(rowOf(grid, "C1")).getAllByRole("gridcell").map(textContent).slice(0, 4)).toEqual(["C1", "4", "—", "Won't do"]);
    expect(textContent(cellOf(grid, "C2", MILESTONE))).toBe("Won't do");
    expect(screen.getByText("Nothing is missing: the outline is ready to apply.")).toBeTruthy();
    await user.click(within(rowOf(grid, "B")).getByRole("button", { name: "Operations for B" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add a sub-item" }));
    expect(await screen.findByRole("textbox", { name: "Name of New item" })).toBeTruthy();
  });

  test("the arrows between the cells still work, the menu button is the last stop of a row, and the grid has one Tab stop", async () => {
    const { grid, user } = await focused("B", MILESTONE);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Operations for B");
    expect(grid.querySelectorAll('[data-grid-pos][tabindex="0"]')).toHaveLength(1);
    await user.keyboard("{ArrowLeft}{ArrowDown}");
    expect(document.activeElement).toBe(cellOf(grid, "C", MILESTONE));
  });
});

describe("the save loop on the page", () => {
  test("a refused save because the outline changed elsewhere says so, keeps the edit and reloads on the user's word", async () => {
    const { grid, user, bodies } = await focused("A1", NAME, {}, { put: () => jsonResponse(409, { type: "urn:astrolabe:problem:stale-revision", title: "stale", status: 409 }) });
    await user.keyboard("{F2}Mine{Enter}");
    expect(within(grid).getByText("Mine")).toBeTruthy();
    await settle("stale");
    expect(bodies).toHaveLength(1);
    expect(screen.getByText(/The outline was changed elsewhere/)).toBeTruthy();
    expect(within(grid).getByText("Mine")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reload the outline" }));
    await waitFor(() => expect(saveState()).toBe("saved"));
    expect(within(await treegrid()).getByText("A1")).toBeTruthy();
    expect(screen.queryByText("Mine")).toBeNull();
  });

  test("a failed save is retried and the page says it is not saved meanwhile", async () => {
    const { user } = await focused("A1", NAME, {}, { put: () => jsonResponse(500, { title: "boom" }) });
    await user.keyboard("{F2}Retry{Enter}");
    await settle("retrying");
    expect(screen.getByText("Not saved: trying again")).toBeTruthy();
    expect(said()).toBe("Not saved. Trying again.");
  });

  test("leaving the page sends the draft", async () => {
    const { user, bodies, unmount } = await focused("A1", NAME);
    await user.keyboard("{F2}Bye{Enter}");
    expect(bodies).toHaveLength(0);
    unmount();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].nodes[1].name).toBe("Bye");
    expect(bodies[0].entries.map((entry) => entry.key)).toEqual([E1, E2]);
  });
});

describe("a reader", () => {
  test("has no toolbar, no menu, no editor: the keys do nothing and the page says it is read-only", async () => {
    renderOutlinePage(vectorOne({ can: { edit: false, apply: false } }));
    const grid = await treegrid();
    expect(grid.getAttribute("aria-readonly")).toBe("true");
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Operations for B" })).toBeNull();
    act(() => cellOf(grid, "B", NAME).focus());
    await userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) }).keyboard("x{Enter}{Delete}{Control>}{Enter}{/Control}");
    expect(within(grid).queryByRole("textbox")).toBeNull();
    expect(within(grid).getByText("B")).toBeTruthy();
    expect(screen.getByText(/You can read this outline/)).toBeTruthy();
  });

  test("a failed save of a login that lost its right is said in words, not retried", async () => {
    const { bodies } = renderOutlinePage(vectorOne(), { put: () => jsonResponse(403, { title: "no" }) });
    const grid = await treegrid();
    act(() => cellOf(grid, "A1", NAME).focus());
    await userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) }).keyboard("{F2}Nope{Enter}");
    await settle("failed");
    expect(screen.getByText("You can no longer change this outline.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload the outline" })).toBeTruthy();
    expect(bodies).toHaveLength(1);
    // A new edit leaves `failed` and is tried again.
    await userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) }).keyboard("{F2}Again{Enter}");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(bodies).toHaveLength(2);
  });
});
