/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import TimelineLoadStrip from "./TimelineLoadStrip";
import type { LoadWeek } from "../utils/timelineLoad";
import { makeScale, toEpochDay, type Zoom } from "../utils/timelineScale";
import i18n from "../i18n";
import { renderWithProviders } from "../test/render";

const scaleOf = (zoom: Zoom) => makeScale(zoom, { from: toEpochDay("2027-01-25"), to: toEpochDay("2027-02-21") }, 1);

const WEEKS: LoadWeek[] = [
  // no capacity yet (before the team's first period)
  { weekStart: "2027-01-25", load: 3, capacity: null, overloaded: false, overloadMd: null, maxWip: 1, wipExceeded: false },
  // fine
  { weekStart: "2027-02-01", load: 8.5, capacity: 14, overloaded: false, overloadMd: null, maxWip: 2, wipExceeded: false },
  // overloaded and over the WIP limit
  { weekStart: "2027-02-08", load: 20, capacity: 14, overloaded: true, overloadMd: 6, maxWip: 3, wipExceeded: true },
  // over the WIP limit only
  { weekStart: "2027-02-15", load: 5, capacity: 14, overloaded: false, overloadMd: null, maxWip: 4, wipExceeded: true },
];

const cell = (week: string) => document.querySelector<HTMLElement>(`[data-week="${week}"]`) as HTMLElement;
const part = (week: string, name: string) => cell(week).querySelector<HTMLElement>(`[data-part="${name}"]`);

function renderStrip(zoom: Zoom = "week") {
  return renderWithProviders(<TimelineLoadStrip weeks={WEEKS} scale={scaleOf(zoom)} />);
}

describe("TimelineLoadStrip", () => {
  test("one cell per week at xOf(monday), seven days wide, carrying the flags as data attributes", () => {
    renderStrip();
    expect(document.querySelectorAll("[data-week]")).toHaveLength(4);
    expect(cell("2027-02-01").style.left).toBe("196px");
    expect(cell("2027-02-01").style.width).toBe("196px");
    expect(cell("2027-02-01")).toHaveAttribute("data-overloaded", "false");
    expect(cell("2027-02-01")).toHaveAttribute("data-wip-exceeded", "false");
    expect(cell("2027-02-08")).toHaveAttribute("data-overloaded", "true");
    expect(cell("2027-02-08")).toHaveAttribute("data-wip-exceeded", "true");
    expect(cell("2027-02-15")).toHaveAttribute("data-overloaded", "false");
    expect(cell("2027-02-15")).toHaveAttribute("data-wip-exceeded", "true");
  });

  test("follows the scale: the same weeks at month and quarter zoom", () => {
    const { unmount } = renderStrip("month");
    expect([cell("2027-02-01").style.left, cell("2027-02-01").style.width]).toEqual(["56px", "56px"]);
    unmount();
    renderStrip("quarter");
    expect([cell("2027-02-01").style.left, cell("2027-02-01").style.width]).toEqual(["21px", "21px"]);
  });

  test("a week with a capacity has its capacity line, its column and its figure", () => {
    renderStrip();
    expect(part("2027-02-01", "capacity-line")).not.toBeNull();
    expect(part("2027-02-01", "fill")?.style.height).toBe("15px");
    expect(part("2027-02-01", "figure")).toHaveTextContent("8.5 / 14");
    expect(part("2027-02-01", "wip")).toBeNull();
  });

  test("an overloaded week's column rises past the capacity line (125 % of 24 px)", () => {
    renderStrip();
    expect(part("2027-02-08", "fill")?.style.height).toBe("30px");
    expect(part("2027-02-08", "figure")).toHaveTextContent("20 / 14");
  });

  test("a week with no capacity shows its figure only: no column, no line, never flagged", () => {
    renderStrip();
    expect(part("2027-01-25", "fill")).toBeNull();
    expect(part("2027-01-25", "capacity-line")).toBeNull();
    expect(part("2027-01-25", "figure")).toHaveTextContent(/^3$/);
    expect(cell("2027-01-25")).toHaveAttribute("data-overloaded", "false");
  });

  test("the WIP mark is a chip carrying the peak at week and month zoom, an empty dot at quarter zoom, and only while flagged", () => {
    const { unmount } = renderStrip("week");
    expect(part("2027-02-08", "wip")).toHaveTextContent(/^3$/);
    expect(part("2027-02-15", "wip")).toHaveTextContent(/^4$/);
    expect(part("2027-02-01", "wip")).toBeNull();
    unmount();
    const month = renderStrip("month");
    expect(part("2027-02-08", "wip")).toHaveTextContent(/^3$/);
    month.unmount();
    renderStrip("quarter");
    expect(part("2027-02-08", "wip")).toBeInTheDocument();
    expect(part("2027-02-08", "wip")).toBeEmptyDOMElement();
    // no figure at quarter zoom
    expect(part("2027-02-08", "figure")).toBeNull();
  });

  test("the title is the full sentence: figures, the peak in progress, the WIP verdict", () => {
    renderStrip();
    expect(cell("2027-02-01")).toHaveAttribute("title", "Week of 2027-02-01: 8.5 of 14 man-days; up to 2 milestones in progress");
    expect(cell("2027-02-08")).toHaveAttribute("title", "Week of 2027-02-08: 20 of 14 man-days; up to 3 milestones in progress, over the WIP limit");
    expect(cell("2027-01-25")).toHaveAttribute("title", "Week of 2027-01-25: 3 man-days, no capacity set; up to 1 milestone in progress");
  });

  test("in Polish the figures take the decimal comma, in the cell and in the title", async () => {
    await i18n.changeLanguage("pl");
    try {
      renderStrip();
      expect(cell("2027-02-01")).toHaveAttribute("title", expect.stringContaining("8,5 z 14 osobodni"));
      expect(cell("2027-02-01").textContent).toContain("8,5 / 14");
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  test("a week with nothing in progress leaves the peak out of the title", () => {
    const empty: LoadWeek = { weekStart: "2027-02-01", load: 0, capacity: 10, overloaded: false, overloadMd: null, maxWip: 0, wipExceeded: false };
    renderWithProviders(<TimelineLoadStrip weeks={[empty]} scale={scaleOf("week")} />);
    expect(cell("2027-02-01")).toHaveAttribute("title", "Week of 2027-02-01: 0 of 10 man-days");
    expect(part("2027-02-01", "fill")).toBeNull();
  });

  test("a week the server marks carries data-flow-capacity, a mark shaped per severity and the note in its title; an unmarked week has none", () => {
    const marked: LoadWeek[] = [
      { weekStart: "2027-02-01", load: 8.5, capacity: 14, overloaded: false, overloadMd: null, maxWip: 2, wipExceeded: false, flowCapacity: "WARNING" },
      { weekStart: "2027-02-08", load: 20, capacity: 14, overloaded: true, overloadMd: 6, maxWip: 3, wipExceeded: true, flowCapacity: "INFO" },
      { weekStart: "2027-02-15", load: 5, capacity: 14, overloaded: false, overloadMd: null, maxWip: 1, wipExceeded: false },
    ];
    renderWithProviders(<TimelineLoadStrip weeks={marked} scale={scaleOf("week")} />);
    expect(cell("2027-02-01")).toHaveAttribute("data-flow-capacity", "WARNING");
    expect(cell("2027-02-08")).toHaveAttribute("data-flow-capacity", "INFO");
    expect(cell("2027-02-15")).not.toHaveAttribute("data-flow-capacity");
    expect(part("2027-02-01", "flow-capacity")).toHaveAttribute("data-severity", "WARNING");
    expect(part("2027-02-08", "flow-capacity")).toHaveAttribute("data-severity", "INFO");
    // two different shapes (classes), never a hue alone
    expect(part("2027-02-01", "flow-capacity")?.className).not.toBe(part("2027-02-08", "flow-capacity")?.className);
    expect(part("2027-02-15", "flow-capacity")).toBeNull();
    expect(cell("2027-02-01")).toHaveAttribute("title", "Week of 2027-02-01: 8.5 of 14 man-days; up to 2 milestones in progress; capacity differs from Flow for this week's sprint");
    expect(cell("2027-02-08")).toHaveAttribute(
      "title",
      "Week of 2027-02-08: 20 of 14 man-days; up to 3 milestones in progress, over the WIP limit; capacity differs from Flow for this week's sprint",
    );
    // the mark is independent of the overload and WIP marks
    expect(part("2027-02-08", "wip")).not.toBeNull();
    expect(cell("2027-02-08")).toHaveAttribute("data-overloaded", "true");
  });

  test("is decorative: no role, no name, nothing focusable", () => {
    renderStrip();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(document.querySelectorAll("[tabindex]")).toHaveLength(0);
  });

  test("a total cell with a pool over its share carries a shape of its own and names the pools in its title; a pool series says whose share it is", () => {
    const weeks: LoadWeek[] = [
      { weekStart: "2027-02-01", load: 14, capacity: 14, overloaded: false, overloadMd: null, maxWip: 1, wipExceeded: false, overPools: [3] },
      { weekStart: "2027-02-08", load: 5, capacity: 14, overloaded: false, overloadMd: null, maxWip: 1, wipExceeded: false },
    ];
    const names = new Map([[3, "Maintenance"]]);
    const { unmount } = renderWithProviders(<TimelineLoadStrip weeks={weeks} scale={scaleOf("week")} pools={{ series: null, nameOf: (id) => names.get(id) ?? `#${id}` }} />);
    expect(cell("2027-02-01")).toHaveAttribute("data-pool-overloaded", "true");
    expect(part("2027-02-01", "pool-over")).not.toBeNull();
    expect(cell("2027-02-01")).toHaveAttribute("title", expect.stringContaining("over its share: Maintenance"));
    expect(cell("2027-02-01")).toHaveAttribute("data-overloaded", "false");
    expect(cell("2027-02-08")).not.toHaveAttribute("data-pool-overloaded");
    expect(part("2027-02-08", "pool-over")).toBeNull();
    unmount();
    renderWithProviders(<TimelineLoadStrip weeks={weeks} scale={scaleOf("week")} pools={{ series: "Maintenance", nameOf: (id) => `#${id}` }} />);
    expect(cell("2027-02-08")).toHaveAttribute("title", expect.stringContaining("the Maintenance pool's share"));
  });

  test("the figure sits on a body-coloured plate, so the fill's 2 px top edge never strikes it through (every zoom, both schemes: the plate is the page body's own colour)", () => {
    for (const zoom of ["week", "month"] as const) {
      const { unmount } = renderStrip(zoom);
      expect(part("2027-02-01", "figure")?.className).toContain("timelineStripText");
      unmount();
    }
    // A CSS module imported with `?raw` is a class-name proxy, so the stylesheet is read from disk (vitest runs from web/).
    const css = readFileSync(resolve(process.cwd(), "src/theme.module.css"), "utf8");
    const block = /\.timelineStripText \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(block).toContain("background: var(--mantine-color-body)");
  });
});

describe("TimelineLoadStrip's sticky figures under the left columns", () => {
  // happy-dom lays nothing out: the scroller is a labelled region the test scrolls, the figures' widths are stubbed (52 px)
  function renderScrolled(scrollLeft: number) {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(52);
    const view = renderWithProviders(
      <div role="region" aria-label="scroller" data-testid="scroller">
        <TimelineLoadStrip weeks={WEEKS} scale={scaleOf("week")} />
      </div>,
    );
    const scroller = screen.getByTestId("scroller");
    const scrollTo = (left: number) => {
      scroller.scrollLeft = left;
      act(() => {
        scroller.dispatchEvent(new Event("scroll"));
      });
    };
    scrollTo(scrollLeft);
    return { ...view, scrollTo };
  }
  const clipped = (week: string) => part(week, "figure")?.hasAttribute("data-clipped");

  afterEach(() => vi.restoreAllMocks());

  test("no week is cut at the start: every figure shows", () => {
    renderScrolled(0);
    for (const week of ["2027-01-25", "2027-02-01", "2027-02-08", "2027-02-15"]) expect(clipped(week)).toBe(false);
  });

  test("a week the columns have nearly covered loses its figure, the weeks beside it keep theirs, and scrolling back brings it back", () => {
    // 2027-02-01 is the cell at x 196..392; 20 px of it left beside the columns is less than its figure
    const { scrollTo } = renderScrolled(372);
    expect(clipped("2027-02-01")).toBe(true);
    expect(clipped("2027-01-25")).toBe(true);
    expect(clipped("2027-02-08")).toBe(false);
    expect(clipped("2027-02-15")).toBe(false);
    scrollTo(300);
    expect(clipped("2027-02-01")).toBe(false);
    scrollTo(372);
    expect(clipped("2027-02-01")).toBe(true);
  });

  test("the title still carries the figures of a hidden one", () => {
    renderScrolled(372);
    expect(cell("2027-02-01")).toHaveAttribute("title", expect.stringContaining("8.5 of 14 man-days"));
  });

  test("a figure that resizes (the browser's text size changed) is measured again, with no scroll and no window event", () => {
    const callbacks: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        readonly callback: () => void;
        constructor(callback: () => void) {
          this.callback = callback;
        }
        observe() {
          callbacks.push(this.callback);
        }
        disconnect() {}
        unobserve() {}
      },
    );
    let width = 52;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => width);
    renderWithProviders(
      <div role="region" aria-label="scroller" data-testid="scroller">
        <TimelineLoadStrip weeks={WEEKS} scale={scaleOf("week")} />
      </div>,
    );
    const scroller = screen.getByTestId("scroller");
    scroller.scrollLeft = 340;
    act(() => {
      scroller.dispatchEvent(new Event("scroll"));
    });
    // 392 - 340 = 52 px left of 2027-02-01: a 52 px figure plus its 5 px of edge room does not fit
    expect(clipped("2027-02-01")).toBe(true);
    width = 40;
    act(() => callbacks.forEach((callback) => callback()));
    expect(clipped("2027-02-01")).toBe(false);
    vi.unstubAllGlobals();
  });

  test("a page re-render that rebuilds the scale object does not re-attach the listeners", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(52);
    const view = (scale: ReturnType<typeof scaleOf>) => (
      <div role="region" aria-label="scroller" data-testid="scroller">
        <TimelineLoadStrip weeks={WEEKS} scale={scale} />
      </div>
    );
    const { rerender } = renderWithProviders(view(scaleOf("week")));
    const scroller = screen.getByTestId("scroller");
    const attach = vi.spyOn(scroller, "addEventListener");
    rerender(view(scaleOf("week")));
    expect(attach).not.toHaveBeenCalled();
    rerender(view(scaleOf("month")));
    expect(attach).toHaveBeenCalledWith("scroll", expect.any(Function), expect.anything());
  });
});
