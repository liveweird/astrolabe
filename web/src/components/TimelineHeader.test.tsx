import { createRef, type RefObject } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import TimelineHeader from "./TimelineHeader";
import { makeScale, toEpochDay } from "../utils/timelineScale";
import i18n from "../i18n";
import classes from "../theme.module.css";

const LEFT_WIDTH = 260;
const NARROW = makeScale("year", { from: toEpochDay("2040-01-01"), to: toEpochDay("2045-12-31") }, 1);
const WIDE = makeScale("year", { from: toEpochDay("2040-01-01"), to: toEpochDay("2999-12-31") }, 1);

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
  <TimelineHeader scale={scale} columns={[]} leftWidth={LEFT_WIDTH} today="2040-01-01" scrollRef={scrollRef} />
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
  const weeksAt = (textScale: number) => makeScale("week", { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-10-11") }, textScale);
  const WEEKS = weeksAt(1);
  const groupCell = (label: string) => screen.getByText(label).closest<HTMLElement>("[data-timeline-header-cell]") as HTMLElement;
  const headerAt = (today: string, textScale = 1) => (
    <TimelineHeader scale={weeksAt(textScale)} columns={[]} leftWidth={LEFT_WIDTH} today={today} scrollRef={scrollerAt(0)} />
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
  const quartersAt = (textScale: number) => makeScale("quarter", { from: toEpochDay("2027-01-01"), to: toEpochDay("2027-06-30") }, textScale);
  const cellsAt = (scale: typeof WIDE) => {
    render(<TimelineHeader scale={scale} columns={[]} leftWidth={LEFT_WIDTH} today="2026-01-01" scrollRef={scrollerAt(0)} />);
    return [...document.querySelectorAll<HTMLElement>("[data-timeline-header-cell]")];
  };

  test("at the default text size every month shows whole, with no title", () => {
    const cells = cellsAt(quartersAt(1)).filter((cell) => /^2027-0\d$/.test(cell.textContent ?? ""));
    expect(cells.map((cell) => cell.textContent)).toEqual(["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]);
    expect(cells.every((cell) => !cell.hasAttribute("title"))).toBe(true);
  });

  test("at 200 % a month shows its number and a quarter its Q; the whole label is the title", () => {
    const cells = cellsAt(quartersAt(2));
    const months = cells.filter((cell) => cell.title.startsWith("2027-0"));
    expect(months.map((cell) => [cell.textContent, cell.title])).toEqual([
      ["01", "2027-01"], ["02", "2027-02"], ["03", "2027-03"], ["04", "2027-04"], ["05", "2027-05"], ["06", "2027-06"],
    ]);
    // the quarter groups are 270 px: whole even at 200 %
    expect(cells.map((cell) => cell.textContent)).toEqual(expect.arrayContaining(["2027-Q1", "2027-Q2"]));
  });

  test("a month cut by the range's edge shortens at any text size, a whole one beside it does not", () => {
    const cut = makeScale("quarter", { from: toEpochDay("2027-01-20"), to: toEpochDay("2027-03-31") }, 1);
    const cells = cellsAt(cut).filter((cell) => /^(2027-0\d|0\d)$/.test(cell.textContent ?? ""));
    expect(cells.map((cell) => cell.textContent)).toEqual(["01", "2027-02", "2027-03"]);
    expect(cells[0].title).toBe("2027-01");
  });

  test("a cell with no short form is exactly what it was: the label as its own text, no title", () => {
    const [group] = cellsAt(makeScale("week", { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-09-27") }, 2));
    expect(group.textContent).toBe("W38 2026");
    expect(group.hasAttribute("title")).toBe(false);
  });
});

describe("TimelineHeader's week labels follow the language", () => {
  const labelsAt = (zoom: "week" | "month", from: string, to: string) => {
    render(<TimelineHeader scale={makeScale(zoom, { from: toEpochDay(from), to: toEpochDay(to) }, 1)} columns={[]} leftWidth={LEFT_WIDTH} today="2040-01-01" scrollRef={scrollerAt(0)} />);
    return [...document.querySelectorAll<HTMLElement>("[data-timeline-header-cell]")].map((cell) => cell.textContent);
  };

  test("English W, Polish T: the week group at week zoom and the week cells at month zoom", async () => {
    expect(labelsAt("week", "2026-09-14", "2026-09-27")).toEqual(expect.arrayContaining(["W38 2026", "W39 2026"]));
    cleanup();
    expect(labelsAt("month", "2026-09-21", "2026-10-11")).toEqual(expect.arrayContaining(["W39", "W40", "W41"]));
    cleanup();
    await i18n.changeLanguage("pl");
    const weeks = labelsAt("week", "2026-09-14", "2026-09-27");
    expect(weeks).toEqual(expect.arrayContaining(["T38 2026", "T39 2026"]));
    expect(weeks.some((label) => label?.startsWith("W"))).toBe(false);
    cleanup();
    expect(labelsAt("month", "2026-09-21", "2026-10-11")).toEqual(expect.arrayContaining(["T39", "T40", "T41"]));
  });
});

describe("TimelineHeader's day cells follow the text size (week zoom)", () => {
  const RANGE = { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-10-11") };
  const dayCells = (scale: typeof WIDE) => {
    render(<TimelineHeader scale={scale} columns={[]} leftWidth={LEFT_WIDTH} today="2026-09-23" scrollRef={scrollerAt(0)} />);
    // the second row of the header: the days (the first one holds the week groups)
    return [...document.querySelectorAll<HTMLElement>("[data-timeline-header-cell]")].filter((cell) => /^\d{1,2}$/.test(cell.textContent ?? ""));
  };

  test("at a 200 % text size every day cell is 40 px wide, enough for the widest number, and shows its number whole", () => {
    const cells = dayCells(makeScale("week", RANGE, 2));
    expect(cells).toHaveLength(28);
    for (const cell of cells) {
      expect(cell.style.width).toBe("40px");
      expect(cell.hasAttribute("title")).toBe(false);
    }
    expect(cells.map((cell) => cell.textContent)).toEqual(expect.arrayContaining(["14", "24", "30"]));
  });

  test("at the default text size a day cell is the 28 px it always was", () => {
    const cells = dayCells(makeScale("week", RANGE, 1));
    expect(cells.every((cell) => cell.style.width === "28px")).toBe(true);
  });
});

describe("TimelineHeader's week cells (month zoom) at a large text size", () => {
  const monthsAt = (textScale: number) => makeScale("month", { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-10-18") }, textScale);
  const weekCells = (scale: typeof WIDE) => {
    render(<TimelineHeader scale={scale} columns={[]} leftWidth={LEFT_WIDTH} today="2026-01-01" scrollRef={scrollerAt(0)} />);
    return [...document.querySelectorAll<HTMLElement>("[data-timeline-header-cell]")].filter((cell) => /^(W)?\d{2}$/.test(cell.textContent ?? ""));
  };

  test("a 56 px week shows its whole 'W39' up to a 150 % text size", () => {
    for (const scale of [1, 1.5]) {
      const cells = weekCells(monthsAt(scale));
      expect(cells.map((cell) => cell.textContent)).toEqual(["W38", "W39", "W40", "W41", "W42"]);
      expect(cells.every((cell) => !cell.hasAttribute("title"))).toBe(true);
      cleanup();
    }
  });

  test("at 200 % it shows the two digits, the whole 'W39' is the title", () => {
    const cells = weekCells(monthsAt(2));
    expect(cells.map((cell) => [cell.textContent, cell.title])).toEqual([["38", "W38"], ["39", "W39"], ["40", "W40"], ["41", "W41"], ["42", "W42"]]);
  });
});

describe("TimelineHeader's sticky group labels", () => {
  const RANGE = { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-11-08") };
  // The group row's text sits in an inner span that sticks to the scroller beside the left columns (CSS: `.timelineHeadLabel`), so the label of the group straddling the
  // columns' edge stays readable; happy-dom lays nothing out, so the structure and the offset are what is pinned.
  const labels = (zoom: "week" | "month" | "quarter" | "year", leftWidth: number) => {
    render(<TimelineHeader scale={makeScale(zoom, RANGE, 1)} columns={[]} leftWidth={leftWidth} today="2026-09-23" scrollRef={scrollerAt(0)} />);
    return [...document.querySelectorAll<HTMLElement>("[data-timeline-group-label]")];
  };

  test.each([["week", "W38 2026"], ["month", "2026-09"], ["quarter", "Q3"], ["year", "2026"]] as const)("at %s zoom every group cell holds its label in one sticky span", (zoom, first) => {
    const spans = labels(zoom, LEFT_WIDTH);
    expect(spans[0].textContent).toBe(first);
    for (const span of spans) {
      const cell = span.parentElement as HTMLElement;
      expect(cell.hasAttribute("data-timeline-header-cell")).toBe(true);
      expect(cell.classList.contains(classes.timelineHeadGroup)).toBe(true);
      expect(cell.children).toHaveLength(1);
    }
  });

  test("the span sticks at the left columns' edge plus the cell's padding: the header's leftWidth, so hidden columns are followed", () => {
    expect(labels("quarter", 260).map((span) => span.style.left)).toEqual(expect.arrayContaining(["264px"]));
    cleanup();
    const narrow = labels("quarter", 180);
    expect(narrow.length).toBeGreaterThan(0);
    expect(narrow.every((span) => span.style.left === "184px")).toBe(true);
  });

  test("only the group row has it: the cell row's cells are plain text, and the group row's track clips", () => {
    render(<TimelineHeader scale={makeScale("month", RANGE, 1)} columns={[]} leftWidth={LEFT_WIDTH} today="2026-09-23" scrollRef={scrollerAt(0)} />);
    const weeks = [...document.querySelectorAll<HTMLElement>("[data-timeline-header-cell]")].filter((cell) => /^W\d{2}$/.test(cell.textContent ?? ""));
    expect(weeks.length).toBeGreaterThan(0);
    for (const cell of weeks) {
      expect(cell.querySelector("[data-timeline-group-label]")).toBeNull();
      expect(cell.classList.contains(classes.timelineHeadGroup)).toBe(false);
    }
    const [groupTrack, cellTrack] = [...document.querySelectorAll<HTMLElement>(`.${classes.timelineTrack}`)];
    expect(groupTrack.classList.contains(classes.timelineGroupTrack)).toBe(true);
    expect(cellTrack.classList.contains(classes.timelineGroupTrack)).toBe(false);
  });

  test("a label the Today pill moved keeps its shift on the cell, the span inside it", () => {
    render(<TimelineHeader scale={makeScale("week", RANGE, 1)} columns={[]} leftWidth={LEFT_WIDTH} today="2026-09-21" scrollRef={scrollerAt(0)} />);
    const span = screen.getByText("W39 2026");
    expect(span.hasAttribute("data-timeline-group-label")).toBe(true);
    expect(Number.parseFloat((span.parentElement as HTMLElement).style.paddingInlineStart)).toBeGreaterThan(40);
  });
});
