import { createRef, type RefObject } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import TimelineHeader from "./TimelineHeader";
import { makeScale, toEpochDay } from "../utils/timelineScale";
import i18n from "../i18n";

const LEFT_WIDTH = 260;
const NARROW = makeScale("year", { from: toEpochDay("2040-01-01"), to: toEpochDay("2045-12-31") });
const WIDE = makeScale("year", { from: toEpochDay("2040-01-01"), to: toEpochDay("2999-12-31") });

/** A scroller with a size and a scroll position (happy-dom lays nothing out). */
function scrollerAt(scrollLeft: number): RefObject<HTMLDivElement | null> {
  const element = document.createElement("div");
  Object.defineProperty(element, "clientWidth", { configurable: true, value: 900 });
  element.scrollLeft = scrollLeft;
  const ref = createRef<HTMLDivElement>();
  (ref as { current: HTMLDivElement | null }).current = element;
  return ref;
}

const header = (scale: typeof WIDE, scrollRef: RefObject<HTMLDivElement | null>) => (
  <TimelineHeader scale={scale} columns={[]} leftWidth={LEFT_WIDTH} today="2040-01-01" scrollRef={scrollRef} textScale={1} />
);

afterEach(async () => {
  vi.unstubAllGlobals();
  await i18n.changeLanguage("en");
});

describe("TimelineHeader scroll window", () => {
  test.each([
    ["with ResizeObserver", true],
    ["without ResizeObserver", false],
  ])("entering the windowed mode at a non-zero scroll renders that position's cells at once, no event needed (%s)", (_name, hasObserver) => {
    if (!hasObserver) vi.stubGlobal("ResizeObserver", undefined);
    else vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    const scrollRef = scrollerAt(WIDE.xOf(toEpochDay("2999-10-01")));
    const { rerender } = render(header(NARROW, scrollRef));
    // Not windowed: the exact full row.
    expect(screen.queryByText("2999-Q4")).not.toBeInTheDocument();
    // A zoom change widens the track while the scroller keeps its position; no scroll or resize callback follows.
    rerender(header(WIDE, scrollRef));
    expect(screen.getByText("2999-Q4")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-timeline-header-cell]").length).toBeLessThan(50);
  });
});

describe("TimelineHeader's Today pill and the group labels", () => {
  const WEEKS = makeScale("week", { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-10-11") });
  const groupCell = (label: string) => screen.getByText(label).closest<HTMLElement>("[data-timeline-header-cell]") as HTMLElement;
  const headerAt = (today: string, textScale = 1) => (
    <TimelineHeader scale={WEEKS} columns={[]} leftWidth={LEFT_WIDTH} today={today} scrollRef={scrollerAt(0)} textScale={textScale} />
  );

  test("today in the middle of a week leaves every label where it is", () => {
    render(headerAt("2026-09-17"));
    expect(groupCell("W38 2026").style.paddingInlineStart).toBe("");
    expect(groupCell("W39 2026").style.paddingInlineStart).toBe("");
    expect(screen.getByText("Today").style.left).toBe(`${WEEKS.xOf(toEpochDay("2026-09-17")) + 14}px`);
  });

  test("today on a week's first day moves that week's label right of the pill, inside its cell", () => {
    render(headerAt("2026-09-21"));
    const label = groupCell("W39 2026");
    const shift = Number.parseFloat(label.style.paddingInlineStart);
    // the pill (centred on the day, "Today" is 47 px wide) ends at 14 + 23.5 px into the cell; the label starts 4 px beyond it
    expect(shift).toBeGreaterThan(40);
    expect(shift).toBeLessThan(60);
    expect(groupCell("W38 2026").style.paddingInlineStart).toBe("");
    // the pill itself did not move
    expect(screen.getByText("Today").style.left).toBe(`${WEEKS.xOf(toEpochDay("2026-09-21")) + 14}px`);
  });

  test("a larger text size widens the pill and the labels, so the label moves further", () => {
    const { unmount } = render(headerAt("2026-09-21", 1));
    const normal = Number.parseFloat(groupCell("W39 2026").style.paddingInlineStart);
    unmount();
    render(headerAt("2026-09-21", 2));
    expect(Number.parseFloat(groupCell("W39 2026").style.paddingInlineStart)).toBeGreaterThan(normal);
  });
});

describe("TimelineHeader's labels where a cell is too narrow for them", () => {
  // At quarter zoom a month is 84-93 px wide: its "2027-02" (4.1 em of the 12 px text, 49 px, plus 9 px of padding and border) fits at the default size; at a 200 % text size it is
  // 99 px and no longer does, and a cell cut by the range's edge never did.
  const QUARTERS = makeScale("quarter", { from: toEpochDay("2027-01-01"), to: toEpochDay("2027-06-30") });
  const cellsAt = (scale: typeof QUARTERS, textScale: number) => {
    render(<TimelineHeader scale={scale} columns={[]} leftWidth={LEFT_WIDTH} today="2026-01-01" scrollRef={scrollerAt(0)} textScale={textScale} />);
    return [...document.querySelectorAll<HTMLElement>("[data-timeline-header-cell]")];
  };

  test("at the default text size every month shows whole, with no title", () => {
    const cells = cellsAt(QUARTERS, 1).filter((cell) => /^2027-0\d$/.test(cell.textContent ?? ""));
    expect(cells.map((cell) => cell.textContent)).toEqual(["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]);
    expect(cells.every((cell) => !cell.hasAttribute("title"))).toBe(true);
  });

  test("at 200 % a month shows its number and a quarter its Q; the whole label is the title", () => {
    const cells = cellsAt(QUARTERS, 2);
    const months = cells.filter((cell) => cell.title.startsWith("2027-0"));
    expect(months.map((cell) => [cell.textContent, cell.title])).toEqual([
      ["01", "2027-01"], ["02", "2027-02"], ["03", "2027-03"], ["04", "2027-04"], ["05", "2027-05"], ["06", "2027-06"],
    ]);
    // the quarter groups are 270 px: whole even at 200 %
    expect(cells.map((cell) => cell.textContent)).toEqual(expect.arrayContaining(["2027-Q1", "2027-Q2"]));
  });

  test("a month cut by the range's edge shortens at any text size, a whole one beside it does not", () => {
    const cut = makeScale("quarter", { from: toEpochDay("2027-01-20"), to: toEpochDay("2027-03-31") });
    const cells = cellsAt(cut, 1).filter((cell) => /^(2027-0\d|0\d)$/.test(cell.textContent ?? ""));
    expect(cells.map((cell) => cell.textContent)).toEqual(["01", "2027-02", "2027-03"]);
    expect(cells[0].title).toBe("2027-01");
  });

  test("a cell with no short form is exactly what it was: the label as its own text, no title", () => {
    const [group] = cellsAt(makeScale("week", { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-09-27") }), 2);
    expect(group.textContent).toBe("W38 2026");
    expect(group.hasAttribute("title")).toBe(false);
  });
});
