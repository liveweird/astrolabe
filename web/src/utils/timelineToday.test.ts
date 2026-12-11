import { afterEach, describe, expect, test, vi } from "vitest";
import { canvasMeasure, dayCellNeedPx, dayNumberNeedPx, HEAD_CELL_PAD_PX, headerTextWidthPx, placeToday, shownLabel, type TextMeasure } from "./timelineToday";
import { headerRows, makeScale, toEpochDay, type HeaderCell, type TimelineScale } from "./timelineScale";

// A week scale at 28 px a day (a week group is 196 px, its label "W37 2026"), a month scale at 8 px a day (a month group about 240 px, its label "2026-09").
const WEEK = makeScale("week", { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-11-08") }, 1);
const MONTH = makeScale("month", { from: toEpochDay("2026-08-01"), to: toEpochDay("2026-12-31") }, 1);
// The plan pages' zooms (PLAN_ZOOMS): a quarter group is about 270 px at 3 px a day, a year group 365 px at 1 px a day.
const QUARTER = makeScale("quarter", { from: toEpochDay("2026-01-01"), to: toEpochDay("2027-12-31") }, 1);
const YEAR = makeScale("year", { from: toEpochDay("2024-01-01"), to: toEpochDay("2030-12-31") }, 1);
// The same ranges at a doubled text size (the week zoom's day is wider there).
const WEEK_2 = makeScale("week", { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-11-08") }, 2);
const MONTH_2 = makeScale("month", { from: toEpochDay("2026-08-01"), to: toEpochDay("2026-12-31") }, 2);
const QUARTER_2 = makeScale("quarter", { from: toEpochDay("2026-01-01"), to: toEpochDay("2027-12-31") }, 2);
const YEAR_2 = makeScale("year", { from: toEpochDay("2024-01-01"), to: toEpochDay("2030-12-31") }, 2);
const WORD = "Today";
/** A measurer wider than the estimate (9 px a glyph at the default size): what a real font may hand in. */
const WIDE: TextMeasure = (text) => text.length * 9;

// The text scale is the scale's (`scale.textScale`): a test that means 200 % builds its scale at 2.
const place = (scale: TimelineScale, day: string, word = WORD, groups: readonly HeaderCell[] = headerRows(scale).groups) =>
  placeToday(groups, scale, toEpochDay(day), word);

/** Every label's drawn extent and the pill's, after the placement; the test is that none overlaps. */
function extents(scale: TimelineScale, day: string, word = WORD, groups: readonly HeaderCell[] = headerRows(scale).groups) {
  const { textScale } = scale;
  const placement = place(scale, day, word, groups);
  const centre = scale.xOf(toEpochDay(day)) + scale.dayWidth / 2 + placement.pillShift;
  const half = (headerTextWidthPx(word, textScale) + 8) / 2;
  const labels = groups.map((cell) => {
    const left = scale.xOf(cell.from) + HEAD_CELL_PAD_PX + (placement.labelShifts.get(cell.key) ?? 0);
    return { cell, left, right: left + headerTextWidthPx(cell.label, textScale) };
  });
  return { placement, pill: { left: centre - half, right: centre + half }, labels };
}
const overlaps = (a: { left: number; right: number }, b: { left: number; right: number }) => a.left < b.right && b.left < a.right;

describe("headerTextWidthPx", () => {
  test("grows with the text and with the text scale", () => {
    expect(headerTextWidthPx("W37 2026", 1)).toBeGreaterThan(headerTextWidthPx("2026-09", 1));
    expect(headerTextWidthPx("2026", 2)).toBe(2 * headerTextWidthPx("2026", 1));
  });
});

describe("placeToday", () => {
  test("a pill clear of every label leaves everything where it is", () => {
    // mid-week: the pill is 100 px in, past the cell's own label and well short of the next one
    expect(place(WEEK, "2026-09-17")).toEqual({ pillShift: 0, labelShifts: new Map() });
  });

  test("a pill over the start of its week's label moves the label aside, not the pill", () => {
    const { placement, pill, labels } = extents(WEEK, "2026-09-14");
    expect(placement.pillShift).toBe(0);
    expect([...placement.labelShifts.keys()]).toEqual(["w" + toEpochDay("2026-09-14")]);
    for (const label of labels) expect(overlaps(pill, label)).toBe(false);
    // the label stays inside its own cell
    const moved = labels[0];
    expect(moved.right + HEAD_CELL_PAD_PX).toBeLessThanOrEqual(WEEK.xOf(moved.cell.from) + WEEK.widthOf(moved.cell.from, moved.cell.to));
  });

  test("a pill over the start of the NEXT week's label (today at the end of its own) moves that label", () => {
    const { placement, pill, labels } = extents(WEEK, "2026-09-20");
    expect(placement.pillShift).toBe(0);
    expect(placement.labelShifts.has("w" + toEpochDay("2026-09-21"))).toBe(true);
    for (const label of labels) expect(overlaps(pill, label)).toBe(false);
  });

  test("the end of a label ('2026-09' under a pill a little in) is covered no more", () => {
    // today a day into the month: the pill's left half lies over the label's end
    for (const day of ["2026-09-01", "2026-09-02", "2026-09-03", "2026-09-05", "2026-09-30"]) {
      const { pill, labels } = extents(MONTH, day);
      for (const label of labels) expect(overlaps(pill, label)).toBe(false);
    }
  });

  test.each([
    ["the estimate", null],
    ["a wide measurer", WIDE],
  ])("never overlaps for any day of the range, at every zoom, at a doubled text size and with %s", (_name, measure) => {
    for (const scale of [WEEK, WEEK_2, MONTH, MONTH_2, QUARTER, QUARTER_2, YEAR, YEAR_2]) {
      const { textScale } = scale;
      const groups = headerRows(scale).groups;
      // a measurer is in px of the page's own font: it grows with the text size like the estimate does
      const at = measure === null ? null : (text: string) => (measure(text) ?? 0) * textScale;
      for (let day = scale.from; day <= scale.to; day += 1) {
        const placement = placeToday(groups, scale, day, "Dziś", at);
        const centre = scale.xOf(day) + scale.dayWidth / 2 + placement.pillShift;
        const half = (headerTextWidthPx("Dziś", textScale, at) + 8) / 2;
        for (const cell of groups) {
          const left = scale.xOf(cell.from) + HEAD_CELL_PAD_PX + (placement.labelShifts.get(cell.key) ?? 0);
          const label = { left, right: left + headerTextWidthPx(cell.label, textScale, at) };
          const cellRight = scale.xOf(cell.from) + scale.widthOf(cell.from, cell.to);
          // a label that fits its cell is never covered; one that cannot even fit alone is clipped by the cell anyway
          if (label.right + HEAD_CELL_PAD_PX > cellRight && !placement.labelShifts.has(cell.key)) continue;
          expect(overlaps({ left: centre - half, right: centre + half }, label), `${scale.zoom} x${textScale} day ${day} cell ${cell.key}`).toBe(false);
        }
      }
    }
  });

  test("a measured width replaces the estimate, and the clear space grows with the text", () => {
    const wide = place(WEEK, "2026-09-21");
    const measured = placeToday(headerRows(WEEK).groups, WEEK, toEpochDay("2026-09-21"), WORD, WIDE);
    const key = "w" + toEpochDay("2026-09-21");
    // "Today" is 45 px measured against 32.5 estimated: its right edge, and so the label, moves further
    expect(measured.labelShifts.get(key)).toBeGreaterThan(wide.labelShifts.get(key) ?? 0);
    // the 4 px clear space is 8 px at a doubled text size; the doubled scale's day is wider too (40 px against 28), so today's centre is 6 px further in
    const doubled = placeToday(headerRows(WEEK_2).groups, WEEK_2, toEpochDay("2026-09-21"), WORD, WIDE);
    const base = placeToday(headerRows(WEEK).groups, WEEK, toEpochDay("2026-09-21"), WORD, WIDE);
    expect(doubled.labelShifts.get(key)).toBe((base.labelShifts.get(key) ?? 0) + 4 + (WEEK_2.dayWidth - WEEK.dayWidth) / 2);
  });

  test("a cell too narrow for its label beside the pill moves the PILL, the least that clears it", () => {
    // a two-day week cut by the range's edge: 56 px, its label does not fit beside a pill
    const cut = makeScale("week", { from: toEpochDay("2026-09-19"), to: toEpochDay("2026-10-04") }, 1);
    const groups = headerRows(cut).groups;
    expect(cut.widthOf(groups[0].from, groups[0].to)).toBe(56);
    const { placement, pill, labels } = extents(cut, "2026-09-19", WORD, groups);
    expect(placement.pillShift).not.toBe(0);
    expect(Math.abs(placement.pillShift)).toBeLessThan(60);
    for (const label of labels) expect(overlaps(pill, label)).toBe(false);
  });
});

describe("shownLabel: the whole label where it fits its cell, else the short form", () => {
  const monthCell = (label: string): HeaderCell => ({ key: "m", label, short: label.slice(-2), from: 0, to: 29, weekend: false });
  // "2027-02" is 4.118 em of the 12 px header text (Inter's digits): 49.4 px, plus 9 px of padding and border, plus the table's slack
  test("fits at the default text size from about 59 px up, and not below", () => {
    expect(shownLabel(monthCell("2027-02"), 60, 1)).toBe("2027-02");
    expect(shownLabel(monthCell("2027-02"), 58, 1)).toBe("02");
  });

  test("a narrow digit makes a narrower label: 2027-11 fits where 2027-04 does not", () => {
    expect(shownLabel(monthCell("2027-11"), 55, 1)).toBe("2027-11");
    expect(shownLabel(monthCell("2027-04"), 55, 1)).toBe("04");
  });

  test("the text size scales the text, not the cell's padding: 200 % needs about 108 px", () => {
    expect(shownLabel(monthCell("2027-02"), 110, 2)).toBe("2027-02");
    expect(shownLabel(monthCell("2027-02"), 100, 2)).toBe("02");
    expect(shownLabel({ ...monthCell("2027-Q1"), short: "Q1" }, 90, 2)).toBe("Q1");
  });

  test("a week cell (month zoom, 7 days at 8 px = 56 px) shows 'W39' up to a 150 % text size and its two digits above it, by the measured W", () => {
    const week: HeaderCell = { key: "w", label: "W39", short: "39", from: 0, to: 6, weekend: false };
    // "W39" is 0.985 + 0.618 + 0.621 em (+ the slack) = 2.254 em: 27.0 px at 100 %, 54.1 px at 200 %, plus 9 px of padding and border
    expect([1, 1.5, 1.7, 1.75, 2].map((scale) => shownLabel(week, 56, scale))).toEqual(["W39", "W39", "W39", "39", "39"]);
    // the widest of "W00".."W53" ("W04", 2.292 em with the slack) fits 56 px up to a 170 % text size
    expect(shownLabel({ ...week, label: "W04", short: "04" }, 56, 1.7)).toBe("W04");
    expect(shownLabel({ ...week, label: "W04", short: "04" }, 56, 1.75)).toBe("04");
  });

  test("a cell with no short form always shows its label", () => {
    const week: HeaderCell = { key: "w", label: "W37 2026", from: 0, to: 0, weekend: false };
    expect(shownLabel(week, 10, 2)).toBe("W37 2026");
  });

  test("the widest real label is within the table: a quarter and a month cell of the quarter zoom at 100 %", () => {
    const { cells } = headerRows(QUARTER);
    // 28 to 31 days at 3 px a day: every month shows whole at the default size, none at 200 %
    expect(cells.every((cell) => shownLabel(cell, QUARTER.widthOf(cell.from, cell.to), 1) === cell.label)).toBe(true);
    expect(cells.every((cell) => shownLabel(cell, QUARTER.widthOf(cell.from, cell.to), 2) === cell.short)).toBe(true);
  });
});

describe("placeToday sizes a label as the header shows it", () => {
  test("a month group too narrow for its whole label is moved by its short form's width", () => {
    // 2026-09-24..30: 7 days at 8 px = 56 px, under the whole label's 59 px, so the cell shows "09" (about 16 px) and it fits beside the pill; the whole label (about 55 px) could not
    const cut = makeScale("month", { from: toEpochDay("2026-09-24"), to: toEpochDay("2026-10-31") }, 1);
    const groups = headerRows(cut).groups;
    expect(cut.widthOf(groups[0].from, groups[0].to)).toBe(56);
    expect(groups[0].short).toBe("09");
    const placement = placeToday(groups, cut, toEpochDay("2026-09-24"), WORD);
    expect(placement.pillShift).toBe(0);
    expect(placement.labelShifts.get(groups[0].key)).toBeCloseTo(27.5, 5);
    // the same cell with no short form (the whole label's width) is stuck, and the pill moves instead
    const whole = groups.map((cell, index) => (index === 0 ? { ...cell, short: undefined } : cell)) as HeaderCell[];
    expect(placeToday(whole, cut, toEpochDay("2026-09-24"), WORD).pillShift).not.toBe(0);
  });
});

describe("canvasMeasure", () => {
  afterEach(() => vi.restoreAllMocks());

  test("measures with the font it was given and asks the canvas once per font and text", () => {
    const measureText = vi.fn((text: string) => ({ width: text.length * 7 }));
    const context = { font: "", measureText } as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
    const measure = canvasMeasure("12px TestSans-1");
    expect(measure).not.toBeNull();
    expect(measure?.("W37 2026")).toBe(56);
    expect(measure?.("W37 2026")).toBe(56);
    expect(measureText).toHaveBeenCalledTimes(1);
    expect(context.font).toBe("12px TestSans-1");
  });
});

describe("the day cell's need", () => {
  test("the widest day number sets it: 7 px of border, padding and gap plus the glyphs, 24 the widest of 1..31", () => {
    // "24" is 0.61 + 0.646 em (+ the 0.03 em slack) of the 12 px text, after the 1 px border and 4 px padding, with 2 px to spare
    expect(dayNumberNeedPx(24, 1)).toBeCloseTo(7 + 1.286 * 12, 6);
    expect(dayCellNeedPx(1)).toBe(dayNumberNeedPx(24, 1));
    expect(dayCellNeedPx(1)).toBeLessThanOrEqual(28);
  });

  test("grows linearly with the text above the fixed 7 px", () => {
    expect(dayCellNeedPx(2) - 7).toBeCloseTo(2 * (dayCellNeedPx(1) - 7), 6);
  });

  test("a single digit needs less than a pair", () => {
    expect(dayNumberNeedPx(1, 1)).toBeLessThan(dayNumberNeedPx(11, 1));
    expect(dayNumberNeedPx(11, 1)).toBeLessThan(dayNumberNeedPx(24, 1));
  });
});
