import { describe, expect, test } from "vitest";
import { OPEN_LEAD_PX, OPEN_ROWS, OPEN_TODAY_SHARE, openRowCount, openRowsFor, openScrollLeft, openSpans, TODAY_PILL_HALF_PX, type OpenSpan } from "./timelineOpen";
import type { TimelineRowData } from "./timelineModel";
import { makeScale, toEpochDay } from "./timelineScale";

// A year of Mondays-to-Sundays at 28 px a day (10,000 px). Today is 2026-06-10; the scroller is 1,000 px wide with a 200 px pane, so the visible grid is 800 px
// and a quarter of it 200 px.
const WEEK = makeScale("week", { from: toEpochDay("2026-01-05"), to: toEpochDay("2026-12-27") }, 1);
const TODAY = toEpochDay("2026-06-10");
const VIEWPORT = 1000;
const PANE = 200;
const VISIBLE = VIEWPORT - PANE;
const span = (start: string, end: string, row = 0): OpenSpan => ({ start: toEpochDay(start), end: toEpochDay(end), row });
const open = (spans: readonly OpenSpan[], viewport = VIEWPORT, pane = PANE, rowCount?: number) => openScrollLeft(WEEK, TODAY, spans, viewport, pane, rowCount);
const todayX = WEEK.xOf(TODAY) + WEEK.dayWidth / 2;

/** Where the Today pill's centre falls in the visible grid for a `scrollLeft`. */
const pillAt = (left: number, visible = VISIBLE) => ({ at: todayX - left, visible });
function expectPillWhole(left: number, visible = VISIBLE) {
  const { at } = pillAt(left, visible);
  const [from, to] = [at - TODAY_PILL_HALF_PX, at + TODAY_PILL_HALF_PX];
  // Whole in the screen, or wholly out of it: never cut at an edge.
  expect((from >= 0 && to <= visible) || to <= 0 || from >= visible).toBe(true);
}

describe("openScrollLeft", () => {
  test("today in range with a bar in the first screen: today a quarter of the visible grid from the left", () => {
    const left = open([span("2026-06-08", "2026-06-19")]);
    expect(left).toBe(todayX - OPEN_TODAY_SHARE * VISIBLE);
    expect(pillAt(left).at).toBe(200);
  });

  test("a bar that only reaches into the first screen from the left keeps the today rule", () => {
    // Ends the day before the screen starts + 1: its last day is the screen's first pixel column.
    const screenStart = todayX - 200;
    const endDay = WEEK.dayAt(screenStart);
    expect(open([{ start: endDay - 20, end: endDay, row: 0 }])).toBe(screenStart);
  });

  test("no bars at all: the today rule", () => {
    expect(open([])).toBe(todayX - 200);
  });

  test("all the work in the future: the first bar, a lead before it", () => {
    const left = open([span("2027-01-04", "2027-01-31"), span("2026-11-02", "2026-11-13")]);
    expect(left).toBe(WEEK.xOf(toEpochDay("2026-11-02")) - OPEN_LEAD_PX);
  });

  test("all the work in the past: the first (earliest) bar", () => {
    const left = open([span("2026-02-09", "2026-02-20"), span("2026-03-02", "2026-03-13")]);
    expect(left).toBe(WEEK.xOf(toEpochDay("2026-02-09")) - OPEN_LEAD_PX);
  });

  test("work in the past and the future with nothing around today: the next work, not the oldest", () => {
    const left = open([span("2026-02-09", "2026-02-20"), span("2026-09-07", "2026-09-18")]);
    expect(left).toBe(WEEK.xOf(toEpochDay("2026-09-07")) - OPEN_LEAD_PX);
  });

  describe("most rows empty on the first screen (2.2.0)", () => {
    const screenStart = todayX - OPEN_TODAY_SHARE * VISIBLE;
    // A bar wholly inside the screen's right part, and the day its row starts on.
    const insideDay = WEEK.dayAt(screenStart + 700);
    const inside = (row: number): OpenSpan => ({ start: insideDay, end: insideDay + 4, row });
    const opensAtInside = WEEK.xOf(insideDay) - OPEN_LEAD_PX;

    test("one row of eleven with a bar on the screen: the grid opens at that bar, not on today", () => {
      expect(open([inside(3)], VIEWPORT, PANE, 11)).toBe(opensAtInside);
    });

    test("exactly half of the rows with a bar on the screen keeps today", () => {
      expect(open([inside(0), inside(1)], VIEWPORT, PANE, 4)).toBe(screenStart);
      expect(open([inside(0), inside(1)], VIEWPORT, PANE, 5)).toBe(opensAtInside);
    });

    test("two bars in one row count as one row", () => {
      expect(open([inside(0), { ...inside(0), start: insideDay + 6, end: insideDay + 8 }], VIEWPORT, PANE, 5)).toBe(opensAtInside);
    });

    test("without a row count the rows are the bars' own: every row has a bar, so today stays", () => {
      expect(open([inside(0), inside(1), inside(2)])).toBe(screenStart);
    });

    test("a bar already covering the screen's left edge is the first bar there: the grid stays on today", () => {
      const covering: OpenSpan = { start: WEEK.dayAt(screenStart) - 10, end: WEEK.dayAt(screenStart) + 10, row: 0 };
      expect(open([covering], VIEWPORT, PANE, 11)).toBe(screenStart);
      // ... and with a later bar too: the earliest bar that is not past is the covering one.
      expect(open([covering, inside(5)], VIEWPORT, PANE, 11)).toBe(screenStart);
    });

    test("the first bar is the earliest one not wholly past, whatever its row; past bars are ignored", () => {
      const past: OpenSpan = { start: insideDay - 200, end: insideDay - 190, row: 1 };
      const later: OpenSpan = { start: insideDay + 5, end: insideDay + 9, row: 2 };
      expect(open([past, later, inside(4)], VIEWPORT, PANE, 11)).toBe(opensAtInside);
    });

    test("a bar ahead of the screen and one on it: the screen's own bar, the earliest, is the first", () => {
      const ahead: OpenSpan = { start: insideDay + 200, end: insideDay + 205, row: 1 };
      expect(open([ahead, inside(2)], VIEWPORT, PANE, 11)).toBe(opensAtInside);
    });
  });

  test("a bar that starts just after the first screen is not in it", () => {
    const afterScreen = WEEK.dayAt(todayX - 200 + VISIBLE) + 1;
    expect(open([{ start: afterScreen, end: afterScreen + 3, row: 0 }])).toBe(WEEK.xOf(afterScreen) - OPEN_LEAD_PX);
  });

  test("the result stays inside the track: a first bar at the very start opens at 0, one near the end at the last full screen", () => {
    expect(open([span("2026-01-05", "2026-01-09")])).toBe(0);
    expect(open([span("2026-12-21", "2026-12-27")])).toBe(WEEK.totalWidth - VISIBLE);
  });

  test("a narrow scroller takes the quarter of what is visible, not of the screen", () => {
    // 400 px with a 190 px pane: 210 px visible, 52.5 px for the quarter.
    expect(open([], 400, 190)).toBe(todayX - 52.5);
  });

  test("a scroller with no room for a grid opens at 0", () => {
    expect(open([], 200, 200)).toBe(0);
    expect(open([], 100, 200)).toBe(0);
  });

  test("the range's start clamps the today rule at 0", () => {
    const early = makeScale("week", { from: TODAY - 7, to: TODAY + 200 }, 1);
    expect(openScrollLeft(early, TODAY, [], 1800, 200)).toBe(0);
  });

  test("a Today pill straddling the right edge after a first-bar open is brought into the screen", () => {
    // The bar lies 26 days before today: the pill's centre lands 782 px into the 800 px grid, 14 px short of whole.
    const bar = TODAY - 26;
    const left = open([{ start: bar, end: bar + 2, row: 0 }]);
    expect(left).toBe(WEEK.xOf(bar) - OPEN_LEAD_PX + (782 + TODAY_PILL_HALF_PX - VISIBLE));
    expectPillWhole(left);
  });

  test("a bar a day or two after today opens a lead before the bar, and the Today pill, which would straddle the left edge, is brought whole into the screen", () => {
    const bar = TODAY + 2;
    // Nine of ten rows own a bar far ahead, one a bar 2 days after today: most rows are empty on the first screen, the first bar is the near one.
    const spans = [{ start: bar, end: bar + 3, row: 0 }, ...Array.from({ length: 9 }, (_, i) => ({ start: TODAY + 400, end: TODAY + 410, row: i + 1 }))];
    const left = open(spans, VIEWPORT, PANE, 10);
    expect(left).toBe(WEEK.xOf(bar) - OPEN_LEAD_PX - (TODAY_PILL_HALF_PX - (todayX - (WEEK.xOf(bar) - OPEN_LEAD_PX))));
    expect(pillAt(left).at).toBe(TODAY_PILL_HALF_PX);
    expectPillWhole(left);
  });

  test("the Today pill is never cut, whatever the data and the width", () => {
    for (const bar of [-200, -120, -80, -60, -45, -30, -27, -26, -25, -10, 0, 1, 2, 3, 5, 10, 25, 26, 27, 28, 40, 60, 90, 150]) {
      for (const [viewport, pane] of [[1000, 200], [1400, 390], [700, 250], [400, 190], [360, 158]] as const) {
        const day = TODAY + bar;
        const left = openScrollLeft(WEEK, TODAY, [{ start: day, end: day + 1, row: 0 }], viewport, pane);
        expectPillWhole(left, viewport - pane);
        // The same with most rows empty on the screen (rowCount above the filled rows): the first-bar jump runs, and the pill is still whole.
        for (const rowCount of [2, 5, 11]) expectPillWhole(openScrollLeft(WEEK, TODAY, [{ start: day, end: day + 1, row: 0 }], viewport, pane, rowCount), viewport - pane);
      }
    }
  });
});

describe("openSpans", () => {
  const row = (id: number, ...bars: Array<[string, string, TimelineRowData["bars"][number]["tone"]?]>): TimelineRowData => ({
    id,
    cells: [],
    bars: bars.map(([start, end, tone], index) => ({ id: `${id}:${index}`, start, end, label: "b", describe: "b", editable: false, tone })),
  });

  test("every bar of a row counts, whatever its tone, as epoch days, with the row's index", () => {
    const spans = openSpans([row(1, ["2026-06-01", "2026-06-05"], ["2026-06-02", "2026-06-03", "baseline"], ["2026-05-01", "2026-07-01", "window"])], 36);
    expect(spans).toEqual([span("2026-06-01", "2026-06-05"), span("2026-06-02", "2026-06-03"), span("2026-05-01", "2026-07-01")]);
    expect(openSpans([row(1), row(2, ["2026-06-01", "2026-06-05"])], 36).map((one) => one.row)).toEqual([1]);
  });

  test("only the rows of the first screen count", () => {
    const rows = Array.from({ length: OPEN_ROWS + 5 }, (_, i) => row(i, ["2026-06-01", "2026-06-02"]));
    expect(openSpans(rows, 36)).toHaveLength(OPEN_ROWS);
  });

  test("rows without bars add nothing", () => {
    expect(openSpans([row(1), row(2)], 36)).toEqual([]);
  });

  test("only the first screen's rows that own a bar count: a row with no bar anywhere can never be filled by scrolling", () => {
    expect(openRowCount([row(1), row(2)], 36)).toBe(0);
    expect(openRowCount([row(1, ["2026-06-01", "2026-06-02"]), row(2), row(3, ["2027-06-01", "2027-06-02"])], 36)).toBe(2);
    expect(openRowCount(Array.from({ length: OPEN_ROWS + 9 }, (_, i) => row(i, ["2026-06-01", "2026-06-02"])), 36)).toBe(OPEN_ROWS);
    expect(openRowCount([], 36)).toBe(0);
  });

  test("ten rows with no bar and one with a bar on the screen: the page is not mostly empty (nothing to scroll to), today stays; ten rows with bars far ahead: the first bar", () => {
    const screen = ["2026-06-22", "2026-07-03"] as const;
    const far = ["2027-03-01", "2027-03-12"] as const;
    const bare = Array.from({ length: 10 }, (_, i) => row(i));
    const withBars = (rows: TimelineRowData[]) => openScrollLeft(WEEK, TODAY, openSpans(rows, 36), VIEWPORT, PANE, openRowCount(rows, 36));
    expect(withBars([...bare, row(10, [...screen])])).toBe(todayX - 200);
    const farRows = Array.from({ length: 10 }, (_, i) => row(i, [...far]));
    expect(withBars([...farRows, row(10, [...screen])])).toBe(WEEK.xOf(toEpochDay(screen[0])) - OPEN_LEAD_PX);
  });
});

describe("the rows the first screen shows follow the row's height", () => {
  const many: TimelineRowData[] = Array.from({ length: 40 }, (_, i) => ({
    id: i,
    cells: [],
    bars: [{ id: i, start: "2026-06-08", end: "2026-06-19", label: "b", describe: "b", editable: false }],
  }));

  test("a 72 px row (200 % text) shows half as many rows in the same body", () => {
    expect(openRowsFor(36)).toBe(OPEN_ROWS);
    expect(openRowsFor(72)).toBe(Math.ceil(OPEN_ROWS / 2));
    expect(openSpans(many, 36)).toHaveLength(OPEN_ROWS);
    expect(openSpans(many, 72)).toHaveLength(openRowsFor(72));
    expect(openRowCount(many, 72)).toBe(openRowsFor(72));
  });
});
