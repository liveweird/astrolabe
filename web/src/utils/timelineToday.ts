import type { HeaderCell, TimelineScale } from "./timelineScale";

/**
 * Where the header's "Today" pill and the group row's labels sit so the pill never covers a label (`.claude/docs/timeline-text.md` "The Today pill and the group labels"), pure.
 * The pill is centred on today in the group row while a group's label ("W49 2026", "2026-12") is left-aligned in its cell, so a pill near a cell's start covers its label and one
 * near a cell's end covers the next cell's. The labels are language-neutral digits and the pill's text is the page's language, so the widths are ESTIMATED (a glyph is at most
 * {@link GLYPH_EM} of the 12 px text, scaled with the viewer's text size) unless the caller hands in a `measure` (the header does, once the browser can measure text with the header's
 * own font: {@link canvasMeasure}); the estimate is the fallback where it cannot (a test DOM) and is about the width of a digit, so the clear space is generous.
 * The LABEL moves (right of the pill, inside its own cell); only where no label can (a cell too narrow for its label beside the pill) does the PILL move, the least that clears.
 */

const HEADER_TEXT_PX = 12;
/** A glyph of the labels and of the pill's word, as a share of the font size: about a digit's width (digits ~0.6, a capital W ~0.9). Only the fallback of {@link TextMeasure}. */
const GLYPH_EM = 0.65;
/** The cell's own left padding (`.timelineHeadCell`) and the pill's (`.timelineTodayTag`). */
export const HEAD_CELL_PAD_PX = 4;
/** The 1 px left border of a header cell (`.timelineHeadCell`): with the left padding it is where a cell's text starts. */
const HEAD_CELL_BORDER_PX = 1;
/** What a header cell spends around its text: the padding either side and the left border. */
const HEAD_CELL_CHROME_PX = 2 * HEAD_CELL_PAD_PX + HEAD_CELL_BORDER_PX;

/**
 * The advance of each glyph a month, quarter or week label is made of, in em, in the page's font (Inter, the digits proportional: a "1" is narrow, a "4" wide), measured in a browser; the
 * widest label differs from the sum by at most 0.02 em (kerning), which {@link LABEL_SLACK_EM} covers. A table, not a measurement at render time: the same numbers decide which form
 * a cell shows (`shownLabel`) and how far the Today pill moves a label (`placeToday`), so the two cannot disagree.
 */
const GLYPH_WIDTH_EM: Readonly<Record<string, number>> = { "0": 0.631, "1": 0.407, "2": 0.61, "3": 0.618, "4": 0.646, "5": 0.594, "6": 0.621, "7": 0.566, "8": 0.619, "9": 0.621, "-": 0.46, Q: 0.765, T: 0.646, W: 0.985 };
const LABEL_SLACK_EM = 0.03;
/** The room kept between a day number and the next cell's border (the cell's own right padding is 4 px, but a number may run into it). */
const DAY_CELL_GAP_PX = 2;

/** A month or quarter label's width in em of the header text ("2027-02", "2027-Q1"). */
function labelWidthEm(label: string): number {
  return [...label].reduce((sum, glyph) => sum + (GLYPH_WIDTH_EM[glyph] ?? GLYPH_EM), LABEL_SLACK_EM);
}

const DAYS_IN_A_MONTH = 31;

/**
 * The width a week-zoom day cell needs at a text scale to show the number of ONE day ("1".."31") whole: the text starts after the cell's border and left padding and keeps
 * {@link DAY_CELL_GAP_PX} before the next cell's border (the cell clips at its padding box). The glyph table, as {@link shownLabel}.
 * @public a unit test calls it (knip's production run sees no importer)
 */
export function dayNumberNeedPx(day: number, textScale: number): number {
  return HEAD_CELL_BORDER_PX + HEAD_CELL_PAD_PX + labelWidthEm(String(day)) * HEADER_TEXT_PX * textScale + DAY_CELL_GAP_PX;
}

/**
 * The width a week-zoom day cell needs for its WIDEST number at a text scale. A day number has no shorter form, so the DAY COLUMN grows instead (`dayWidthFor`, `utils/timelineScale.ts`).
 */
export function dayCellNeedPx(textScale: number): number {
  return Math.max(...Array.from({ length: DAYS_IN_A_MONTH }, (_, index) => dayNumberNeedPx(index + 1, textScale)));
}

/**
 * The text a header cell shows: its whole label, or its short form ("02", "Q1": `HeaderCell.short`) where the label does not fit the cell's width at this text scale (a month or quarter
 * cell at a large text size, or one cut by the range's edge). Pure arithmetic over the cell's width and a glyph table (em x the 12 px header text x `textScale`), nothing measured; a cell with
 * no short form always shows its label. The ONE rule of the header's rendering and of `placeToday`.
 */
export function shownLabel(cell: HeaderCell, cellWidthPx: number, textScale: number): string {
  if (cell.short === undefined) return cell.label;
  return labelWidthEm(cell.label) * HEADER_TEXT_PX * textScale + HEAD_CELL_CHROME_PX <= cellWidthPx ? cell.label : cell.short;
}
const PILL_PAD_PX = 4;
/** The clear space kept between the pill and a label, at the default text size (it grows with the text). */
const CLEAR_PX = 4;

/** The header's measurer at a text scale: `xs` text (12 px at the default size) in the page's font; `null` where nothing can measure. */
export function headerMeasure(textScale: number): TextMeasure | null {
  if (typeof document === "undefined") return null;
  return canvasMeasure(`${HEADER_TEXT_PX * textScale}px ${getComputedStyle(document.body).fontFamily}`);
}

/** The drawn width of a text in px, or `null` where it cannot be measured (the estimate is used then). */
export type TextMeasure = (text: string) => number | null;

const measured = new Map<string, number>();

/**
 * A measurer for a CSS `font` (the header's: its family at 0.75 rem), by a 2D canvas context, cached per font and text; `null` where there is no canvas (a test DOM) or it measures nothing.
 * The labels are a handful of digit strings and the pill's word, so the cache stays tiny.
 * @public a unit test calls it (knip's production run sees no importer)
 */
export function canvasMeasure(font: string): TextMeasure | null {
  if (typeof document === "undefined") return null;
  let canvas: CanvasRenderingContext2D | null = null;
  try {
    canvas = document.createElement("canvas").getContext("2d");
  } catch {
    return null;
  }
  if (canvas === null || typeof canvas.measureText !== "function") return null;
  return (text) => {
    const key = `${font}|${text}`;
    let width = measured.get(key);
    if (width === undefined) {
      canvas.font = font;
      width = canvas.measureText(text).width;
      measured.set(key, width);
    }
    return width > 0 ? width : null;
  };
}

/**
 * How wide a text is drawn at the header's 12 px, at a text scale (an estimate: see the file comment).
 * @public a unit test calls it (knip's production run sees no importer)
 */
export function headerTextWidthPx(text: string, textScale: number, measure?: TextMeasure | null): number {
  return measure?.(text) ?? text.length * HEADER_TEXT_PX * GLYPH_EM * textScale;
}

export interface TodayPlacement {
  /** How far the pill moves from the centre of today's day, in px (0 = on it; negative = left). */
  pillShift: number;
  /** The extra left padding, in px, of a group cell whose label moves aside, by the cell's `key`. */
  labelShifts: ReadonlyMap<string, number>;
}

interface Solved {
  shifts: Map<string, number>;
  /** The labels that neither stay clear nor can move: their extents. */
  stuck: { left: number; right: number }[];
}

/** With the pill centred at `centre`: which labels move and where the rest are stuck under it. */
function solve(groups: readonly HeaderCell[], scale: TimelineScale, centre: number, half: number, textScale: number, measure: TextMeasure | null): Solved {
  const clear = CLEAR_PX * textScale;
  const pillLeft = centre - half;
  const pillRight = centre + half;
  const shifts = new Map<string, number>();
  const stuck: Solved["stuck"] = [];
  for (const cell of groups) {
    const cellLeft = scale.xOf(cell.from);
    const cellRight = cellLeft + scale.widthOf(cell.from, cell.to);
    const left = cellLeft + HEAD_CELL_PAD_PX;
    const width = headerTextWidthPx(shownLabel(cell, cellRight - cellLeft, textScale), textScale, measure);
    if (cellRight < pillLeft - clear || cellLeft > pillRight + clear) continue;
    if (left + width + clear <= pillLeft || left >= pillRight + clear) continue;
    const moved = pillRight + clear;
    if (moved + width + HEAD_CELL_PAD_PX <= cellRight) shifts.set(cell.key, moved - left);
    else stuck.push({ left, right: left + width });
  }
  return { shifts, stuck };
}

/**
 * The placement for today (`todayDay`, an epoch day inside the range) over the group row's cells (`groups`, the header's `groups`), at `scale.textScale`: `pillText` is the pill's word as the page
 * shows it. A label that the pill would cover moves to the pill's right edge inside its cell; the pill moves only when some label cannot.
 */
export function placeToday(
  groups: readonly HeaderCell[],
  scale: TimelineScale,
  todayDay: number,
  pillText: string,
  measure: TextMeasure | null = null,
): TodayPlacement {
  const textScale = scale.textScale;
  const clear = CLEAR_PX * textScale;
  const centre = scale.xOf(todayDay) + scale.dayWidth / 2;
  const half = (headerTextWidthPx(pillText, textScale, measure) + 2 * PILL_PAD_PX) / 2;
  const home = solve(groups, scale, centre, half, textScale, measure);
  if (home.stuck.length === 0) return { pillShift: 0, labelShifts: home.shifts };
  // Some label cannot move: slide the pill, the least that clears every label (to a stuck label's left or right edge), and re-settle the labels around it.
  const candidates = home.stuck
    .flatMap((label) => [label.left - clear - half, label.right + clear + half])
    .sort((a, b) => Math.abs(a - centre) - Math.abs(b - centre));
  for (const candidate of candidates) {
    const attempt = solve(groups, scale, candidate, half, textScale, measure);
    if (attempt.stuck.length === 0) return { pillShift: candidate - centre, labelShifts: attempt.shifts };
  }
  return { pillShift: 0, labelShifts: home.shifts };
}
