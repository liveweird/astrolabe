import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import type { DndContext } from "@dnd-kit/core";
import { forgetKeptOutlineDrafts } from "../hooks/useOutlineDraft";
import { outlineNodeKey } from "../test/outline";
import { renderOutlinePage, vectorOne } from "../test/outlinePage";

// dnd-kit's own sensors need a real layout and pointer; the tree's handlers (what a drag MEANS) are what is tested, so the context hands over its props, and the
// test is the sensor: it emits the drag events, moves the live pointer and lays the rows out. A real browser pointer test is the e2e suite's.
let dndProps: ComponentProps<typeof DndContext> | null = null;
vi.mock("@dnd-kit/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@dnd-kit/core")>();
  return {
    ...actual,
    DndContext: (props: ComponentProps<typeof actual.DndContext>) => {
      dndProps = props;
      return <actual.DndContext {...props} />;
    },
    DragOverlay: (props: ComponentProps<typeof actual.DragOverlay>) => <div data-testid="drag-overlay">{props.children}</div>,
  };
});

type Handler = "onDragStart" | "onDragMove" | "onDragEnd" | "onDragCancel";
const emit = (name: Handler, event: unknown) => act(() => (dndProps?.[name] as ((e: unknown) => void) | undefined)?.(event));
const key = outlineNodeKey;
const KEYS = { A: key(1), A1: key(2), A2: key(3), B: key(4), C: key(5), C1: key(6), C2: key(7) };

/** How far the scrolling region has scrolled: the rows sit that much higher on the screen. */
let scrolled = 0;
const ROW_HEIGHT = 30;
const FIRST_TOP = 100;
/** The layout the tree has on a screen: its rows one under the other from y = 100 (30 px each), inside a scrolling region from y = 0 to 2000. */
function layOut() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const rect = (top: number, bottom: number, left = 0, right = 700) =>
      ({ top, bottom, left, right, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    if (this.matches("tr[data-node-key]")) {
      const at = [...(this.parentElement?.children ?? [])].indexOf(this);
      return rect(FIRST_TOP + at * ROW_HEIGHT - scrolled, FIRST_TOP + (at + 1) * ROW_HEIGHT - scrolled);
    }
    if (this.getAttribute("role") === "region") return rect(0, 2000);
    if (this.getAttribute("role") === "treegrid") return rect(FIRST_TOP, FIRST_TOP + 7 * ROW_HEIGHT);
    return rect(0, 0);
  });
}

const textContent = (element: Element): string => (element.textContent ?? "").replace(/\s+/g, " ").trim();
const treegrid = () => screen.findByRole("treegrid", { name: "Outline breakdown" });
const rowOf = (grid: HTMLElement, name: string) => within(grid).getByText(name).closest<HTMLElement>("[role=row]") as HTMLElement;
const names = (grid: HTMLElement) =>
  within(grid)
    .getAllByRole("row")
    .slice(1)
    .map((row) => `${row.getAttribute("aria-level")}:${textContent(within(row).getAllByRole("gridcell")[0])}`);
const said = () =>
  textContent(screen.getAllByRole("status").find((region) => region.getAttribute("aria-live") === "polite") as HTMLElement).replace(/\u00a0/g, "");
const line = () => document.querySelector<HTMLElement>("[data-outline-drop]");
const saveState = () => document.querySelector("[data-save-state]")?.getAttribute("data-save-state");

const START_X = 40;
/** The region scrolls by `by` more pixels: its rows move up on the screen and its `scrollTop` says so. */
const scrollRegion = (by: number) => {
  scrolled += by;
  (document.querySelector('[role="region"]') as HTMLElement).scrollTop = scrolled;
};
/** The pointer's y at the last move: dnd-kit reports where the pointer is as pick-up plus `delta`, which also carries the scroll since (`scroll`). */
let pointerY = 0;
const pickUp = (name: keyof typeof KEYS) => {
  pointerY = 0;
  return emit("onDragStart", {
    active: { id: `outline-row:${KEYS[name]}`, data: { current: { key: KEYS[name] } } },
    activatorEvent: { clientX: START_X, clientY: 0 },
  });
};
const moveTo = (clientY: number, dx = 0, scroll = 0) => {
  pointerY = clientY + scroll;
  emit("onDragMove", { delta: { x: dx, y: pointerY } });
};
const release = (dx = 0) => emit("onDragEnd", { delta: { x: dx, y: pointerY } });

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  dndProps = null;
  scrolled = 0;
  layOut();
});

afterEach(async () => {
  cleanup();
  await Promise.resolve();
  forgetKeptOutlineDrafts();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("dragging a row in the outline", () => {
  test("an editor gets a named grip on every row; a reader gets none and no drag context", async () => {
    renderOutlinePage(vectorOne());
    const grid = await treegrid();
    expect(within(grid).getAllByRole("button", { name: /^Drag “.*” with everything below it$/ })).toHaveLength(7);
    expect(within(rowOf(grid, "B")).getByRole("button", { name: "Drag “B” with everything below it" })).toHaveAttribute("data-outline-handle");
    cleanup();
    dndProps = null;
    renderOutlinePage(vectorOne({ can: { edit: false, apply: false } }));
    const reader = await treegrid();
    expect(within(reader).queryByRole("button", { name: /Drag/ })).toBeNull();
    expect(dndProps).toBeNull();
  });

  test("dnd-kit's own announcer is silent: the page's one status region speaks", async () => {
    renderOutlinePage(vectorOne());
    await treegrid();
    const announcements = dndProps?.accessibility?.announcements;
    expect(Object.values(announcements ?? {}).map((say) => (say as () => unknown)())).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  test("picking a row up says so, shows the card and dims the row with its subtree", async () => {
    renderOutlinePage(vectorOne());
    const grid = await treegrid();
    pickUp("C");
    expect(said()).toBe(
      "Picked up “C” with 2 items below it. Move the pointer up or down to choose the place and sideways to change the level; release to drop, Escape cancels.",
    );
    expect(within(screen.getByTestId("drag-overlay")).getByText("C")).toBeInTheDocument();
    expect(["C", "C1", "C2", "A", "B"].map((name) => rowOf(grid, name).getAttribute("data-held"))).toEqual(["true", "true", "true", null, null]);
    emit("onDragCancel", {});
    pickUp("B");
    expect(said()).toBe("Picked up “B”. Move the pointer up or down to choose the place and sideways to change the level; release to drop, Escape cancels.");
    emit("onDragCancel", {});
    expect(rowOf(grid, "C").getAttribute("data-held")).toBeNull();
    expect(screen.queryByTestId("drag-overlay")).toBeNull();
    expect(said()).toBe("Moving “B” cancelled.");
  });

  test("the line follows the gap under the pointer and the level from the offset; each new place is said once; a drop goes through the same edit as the keys", async () => {
    const { bodies } = renderOutlinePage(vectorOne());
    const grid = await treegrid();
    pickUp("B");
    // y = 150 is in the lower half of A1 (the others' midpoints are 115, 145, 175, 235, ...): the gap after A1, before A2, where only a child of A fits
    moveTo(150);
    expect(line()).toHaveAttribute("data-drop-level", "2");
    expect(line()).toHaveAttribute("data-drop-parent", KEYS.A);
    expect(line()).toHaveAttribute("data-drop-index", "1");
    expect(line()).toHaveStyle({ top: "159px" });
    expect(said()).toBe("“B” would be level 2, position 2 of 3 under “A”.");
    // the same place again (the offset cannot change a gap that allows one level): nothing new is said
    moveTo(152, 16);
    expect(line()).toHaveAttribute("data-drop-index", "1");
    expect(said()).toBe("“B” would be level 2, position 2 of 3 under “A”.");
    // after A2, before C: the top level or the last child of A, by the offset
    moveTo(180, 16);
    expect(line()).toHaveAttribute("data-drop-level", "2");
    expect(line()).toHaveAttribute("data-drop-index", "2");
    expect(line()).toHaveStyle({ top: "219px" });
    expect(said()).toBe("“B” would be level 2, position 3 of 3 under “A”.");
    release(16);
    expect(line()).toBeNull();
    expect(names(grid)).toEqual(["1:A", "2:A1", "2:A2", "2:B", "1:C", "2:C1", "2:C2"]);
    expect(said()).toBe("“B” moved: level 2, position 3 of 3.");
    // autosave takes the new document like any edit
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    await waitFor(() => expect(saveState()).toBe("saved"));
    expect(bodies.at(-1)?.nodes.map((node) => `${node.level}:${node.name}`)).toEqual(["1:A", "2:A1", "2:A2", "2:B", "1:C", "2:C1", "2:C2"]);
  });

  test("a scroll under a still pointer moves the line and says nothing new; delta's scroll is taken out to find the pointer", async () => {
    renderOutlinePage(vectorOne());
    await treegrid();
    pickUp("B");
    moveTo(150);
    expect(line()).toHaveStyle({ top: "159px" });
    const spoken = said();
    // the rows move up 3 px under the pointer: the same gap, the line 3 px higher; dnd-kit's delta grew by the scroll
    scrollRegion(3);
    moveTo(150, 0, 3);
    expect(line()).toHaveAttribute("data-drop-index", "1");
    expect(line()).toHaveStyle({ top: "156px" });
    expect(said()).toBe(spoken);
    // a scroll that carries the row under the pointer away is a new place (the delta alone would have said the same)
    scrollRegion(40);
    moveTo(150, 16, 43);
    expect(line()).toHaveAttribute("data-drop-index", "2");
  });

  test("a row is dropped with its whole subtree, to the top of the tree, and the focus follows it", async () => {
    renderOutlinePage(vectorOne());
    const grid = await treegrid();
    pickUp("C");
    moveTo(50);
    expect(line()).toHaveAttribute("data-drop-index", "0");
    expect(line()).toHaveStyle({ top: "99px" });
    release();
    expect(names(grid)).toEqual(["1:C", "2:C1", "2:C2", "1:A", "2:A1", "2:A2", "1:B"]);
    expect(said()).toBe("“C” moved: level 1, position 1 of 3.");
    await waitFor(() => expect(within(rowOf(grid, "C")).getAllByRole("gridcell")[0]).toHaveFocus());
  });

  test("a leaf dropped under a leaf makes it a parent: its estimate, priority and assignment are cleared, said before and after, and undo brings them back", async () => {
    renderOutlinePage(vectorOne());
    const grid = await treegrid();
    const estimateOf = (name: string) => textContent(within(rowOf(grid, name)).getAllByRole("gridcell")[1]);
    const estimateBefore = estimateOf("A1");
    expect(estimateBefore).toContain("3");
    pickUp("C2");
    // y = 150: the gap after A1 (midpoints 115 A, 145 A1); one step right of C2's level makes it A1's child
    moveTo(150, 16);
    expect(line()).toHaveAttribute("data-drop-parent", KEYS.A1);
    expect(said()).toBe("“C2” would be level 3, position 1 of 1 under “A1”. “A1” would lose its estimate, priority and assignment.");
    release(16);
    expect(names(grid)).toEqual(["1:A", "2:A1", "3:C2", "2:A2", "1:B", "1:C", "2:C1"]);
    expect(said()).toBe(
      "“C2” moved: level 3, position 1 of 1. “A1” now has a sub-item, so its estimate, priority and assignment were cleared; undo restores them.",
    );
    expect(estimateOf("A1")).not.toBe(estimateBefore);
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    act(() => within(rowOf(grid, "C2")).getAllByRole("gridcell")[0].focus());
    await user.keyboard("{Control>}z{/Control}");
    expect(names(grid)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:C", "2:C1", "2:C2"]);
    expect(estimateOf("A1")).toBe(estimateBefore);
  });

  test("a row held over its own subtree is dropped among the other rows: never into itself", async () => {
    renderOutlinePage(vectorOne());
    const grid = await treegrid();
    pickUp("C");
    // y = 265 is the lower half of C1, a row of the held run; those rows are no gaps, so the pointer maps to the gap after B, the last of the others
    moveTo(265, 160);
    expect(line()).toHaveAttribute("data-drop-parent", KEYS.B);
    expect([KEYS.C, KEYS.C1, KEYS.C2]).not.toContain(line()?.getAttribute("data-drop-parent"));
    release(160);
    expect(names(grid)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "2:C", "3:C1", "3:C2"]);
  });

  test("letting go where it began, or outside the tree, or pressing Escape changes nothing and says so", async () => {
    const { bodies } = renderOutlinePage(vectorOne());
    const grid = await treegrid();
    const before = names(grid);
    // its own place: the gap between A2 and C (B is the held row at y 190..220)
    pickUp("B");
    moveTo(205);
    expect(line()).toBeNull();
    expect(said()).toBe("“B” stays where it is.");
    release();
    expect(said()).toBe("“B” stays where it is.");
    // far below the scrolling region
    pickUp("B");
    moveTo(5000);
    expect(said()).toBe("“B” is outside the outline: nothing changes.");
    release();
    expect(names(grid)).toEqual(before);
    expect(said()).toBe("“B” is outside the outline: nothing changes.");
    // far to the right of it (the region spans x 0..700)
    pickUp("B");
    moveTo(150, 5000);
    expect(line()).toBeNull();
    expect(said()).toBe("“B” is outside the outline: nothing changes.");
    release(5000);
    expect(names(grid)).toEqual(before);
    pickUp("B");
    moveTo(60);
    emit("onDragCancel", {});
    expect(names(grid)).toEqual(before);
    expect(line()).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(bodies).toHaveLength(0);
  });

  test("a collapsed parent takes a drop after its subtree, or as its last child one level deeper", async () => {
    renderOutlinePage(vectorOne());
    const grid = await treegrid();
    await userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) }).click(within(grid).getByRole("button", { name: "Collapse C" }));
    expect(names(grid)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:C"]);
    pickUp("B");
    // the others are A, A1, A2, C (midpoints 115, 145, 175, 235): y = 250 is after C
    moveTo(250, 16);
    expect(line()).toHaveAttribute("data-drop-parent", KEYS.C);
    expect(line()).toHaveAttribute("data-drop-index", "2");
    release(16);
    // the dropped row opens the folds over it
    await waitFor(() => expect(names(grid)).toEqual(["1:A", "2:A1", "2:A2", "1:C", "2:C1", "2:C2", "2:B"]));
  });

  test("the key help is capped at the room the screen leaves it and scrolls inside: it takes the focus on open and gives it back on Escape", async () => {
    renderOutlinePage(vectorOne());
    await treegrid();
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const opener = screen.getByRole("button", { name: "Keyboard" });
    await user.click(opener);
    const help = (await screen.findByText("Drag the grip")).closest("[tabindex='0']") as HTMLElement;
    expect(help.style.overflowY).toBe("auto");
    // Named by the button that opened it, never by a label of its own.
    expect(help).not.toHaveAttribute("aria-label");
    await waitFor(() => expect(help).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  });

  test("the key help lists the grip", async () => {
    renderOutlinePage(vectorOne());
    await treegrid();
    await userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) }).click(screen.getByRole("button", { name: "Keyboard" }));
    expect(await screen.findByText("Drag the grip")).toBeInTheDocument();
  });
});
