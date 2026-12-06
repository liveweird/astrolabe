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
    const width = headerTextWidthPx(cell.label, textScale, measure);
    if (cellRight < pillLeft - clear || cellLeft > pillRight + clear) continue;
    if (left + width + clear <= pillLeft || left >= pillRight + clear) continue;
    const moved = pillRight + clear;
    if (moved + width + HEAD_CELL_PAD_PX <= cellRight) shifts.set(cell.key, moved - left);
    else stuck.push({ left, right: left + width });
  }
  return { shifts, stuck };
}

/**
 * The placement for today (`todayDay`, an epoch day inside the range) over the group row's cells (`groups`, the header's `groups`): `pillText` is the pill's word as the page
 * shows it. A label that the pill would cover moves to the pill's right edge inside its cell; the pill moves only when some label cannot.
 */
export function placeToday(
  groups: readonly HeaderCell[],
  scale: TimelineScale,
  todayDay: number,
  pillText: string,
  textScale: number,
  measure: TextMeasure | null = null,
): TodayPlacement {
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
