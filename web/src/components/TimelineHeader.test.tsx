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
  const WEEKS = makeScale("week", { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-10-11") });
  const groupCell = (label: string) => screen.getByText(label).closest<HTMLElement>("[data-timeline-header-cell]") as HTMLElement;
  const headerAt = (today: string, textScale?: number) => (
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
