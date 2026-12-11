import { afterEach, describe, expect, test } from "vitest";
import { HEADER_ROW_HEIGHT, ROW_HEIGHT, STRIP_HEIGHT } from "./timelineModel";
import { buildTimelineGeometry } from "./timelineGeometry";
import { barInsetFor, headerHeight, headerRowHeightFor, ROOT_FONT_BASE_PX, rootFontPx, rowHeightFor, stripHeightFor, textScaleOf, TWO_LINE_REM, twoLineGapPx } from "./timelineText";
import { makeScale, toEpochDay } from "./timelineScale";

describe("textScaleOf", () => {
  test("the default root font size is scale 1, a larger one its multiple, a smaller or unreadable one the default", () => {
    expect(textScaleOf(16)).toBe(1);
    expect(textScaleOf(32)).toBe(2);
    expect(textScaleOf(20)).toBe(1.25);
    expect(textScaleOf(12)).toBe(1);
    expect(textScaleOf(0)).toBe(1);
    expect(textScaleOf(Number.NaN)).toBe(1);
    expect(textScaleOf(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe("rowHeightFor", () => {
  test("the default text size keeps the 36 px row, 200 % doubles it", () => {
    expect(rowHeightFor(1)).toBe(ROW_HEIGHT);
    expect(rowHeightFor(2)).toBe(72);
  });

  test("grows with the scale in steps of 4 px, never shrinks below the default and never decreases", () => {
    let previous = 0;
    for (let scale = 1; scale <= 3; scale += 0.05) {
      const height = rowHeightFor(scale);
      expect(height % 4).toBe(0);
      expect(height).toBeGreaterThanOrEqual(ROW_HEIGHT * scale);
      expect(height).toBeGreaterThanOrEqual(previous);
      previous = height;
    }
  });

  test("always holds the two lines of a name cell, its rule and the focus ring's room (WCAG 1.4.4)", () => {
    for (const scale of [1, 1.1, 1.25, 1.5, 2, 2.5, 3]) {
      expect(rowHeightFor(scale)).toBeGreaterThanOrEqual(TWO_LINE_REM * ROOT_FONT_BASE_PX * scale + 3);
    }
  });
});

describe("the bar in a taller row", () => {
  test("keeps its 24 px, centred: 6 px above it in the default row", () => {
    expect(barInsetFor(36)).toBe(6);
    expect(barInsetFor(72)).toBe(24);
    expect(barInsetFor(rowHeightFor(1.25))).toBe(12);
  });

  test("the overlay's geometry follows the row: row tops, the row height and the bar's rectangle", () => {
    const scale = makeScale("week", { from: toEpochDay("2026-09-14"), to: toEpochDay("2026-10-11") }, 1);
    const rows = [
      { id: 1, cells: [], bars: [{ id: 7, start: "2026-09-16", end: "2026-09-18", label: "A", describe: "A", editable: false }] },
      { id: 2, cells: [], bars: [] },
    ];
    const plain = buildTimelineGeometry(rows, scale, { first: 0, last: 1 }, 36);
    expect([plain.rowHeight, plain.rowTop(1), plain.barRect(0, 7)?.y, plain.barRect(0, 7)?.height]).toEqual([36, 36, 6, 24]);
    const big = buildTimelineGeometry(rows, scale, { first: 0, last: 1 }, 72);
    expect([big.rowHeight, big.rowTop(1), big.barRect(0, 7)?.y, big.barRect(0, 7)?.height]).toEqual([72, 72, 24, 24]);
    expect(big.barRect(0, 7)?.x).toBe(plain.barRect(0, 7)?.x);
  });
});

describe("the header rows and the load strip follow the text size too", () => {
  test("at the default text size every height is exactly what it was: 28 px header rows, a 36 px strip, 56 px (92 px with a strip) of header", () => {
    expect([headerRowHeightFor(1), stripHeightFor(1)]).toEqual([HEADER_ROW_HEIGHT, STRIP_HEIGHT]);
    expect([headerRowHeightFor(1), stripHeightFor(1)]).toEqual([28, 36]);
    expect([headerHeight(false, 1), headerHeight(true, 1)]).toEqual([56, 92]);
  });

  test("200 % doubles them, 125 % rounds up to a step of 4 px", () => {
    expect([headerRowHeightFor(2), stripHeightFor(2)]).toEqual([56, 72]);
    expect([headerHeight(false, 2), headerHeight(true, 2)]).toEqual([112, 184]);
    expect([headerRowHeightFor(1.25), stripHeightFor(1.25)]).toEqual([36, 48]);
  });

  test("never below the default, steps of 4 px, never decreasing; the strip is a body row's height", () => {
    let previous = 0;
    for (let scale = 1; scale <= 3; scale += 0.05) {
      const height = headerRowHeightFor(scale);
      expect(height % 4).toBe(0);
      expect(height).toBeGreaterThanOrEqual(HEADER_ROW_HEIGHT * scale);
      expect(height).toBeGreaterThanOrEqual(previous);
      expect(stripHeightFor(scale)).toBe(rowHeightFor(scale));
      previous = height;
    }
  });

  test("a header row holds the 12 px header text at its 1.2 line height (and the Today pill's 1 rem line with its room) at every scale", () => {
    for (const scale of [1, 1.25, 1.5, 2, 3]) {
      expect(headerRowHeightFor(scale)).toBeGreaterThanOrEqual(ROOT_FONT_BASE_PX * scale + 2 * 4);
    }
  });
});

describe("the two lines of a name cell", () => {
  test("the gap is what the row leaves, never negative", () => {
    expect(twoLineGapPx(1)).toBeCloseTo(1.8, 5);
    for (const scale of [1, 1.1, 1.3, 2]) expect(twoLineGapPx(scale)).toBeGreaterThanOrEqual(0);
  });
});

describe("rootFontPx", () => {
  afterEach(() => document.documentElement.style.removeProperty("font-size"));

  test("reads the document's root font size, the default where there is none", () => {
    document.documentElement.style.fontSize = "32px";
    expect(rootFontPx()).toBe(32);
    document.documentElement.style.fontSize = "";
    expect(rootFontPx()).toBeGreaterThan(0);
  });
});
