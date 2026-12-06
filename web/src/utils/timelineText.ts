import { BAR_HEIGHT, HEADER_ROW_HEIGHT, ROW_HEIGHT, STRIP_HEIGHT } from "./timelineModel";

/**
 * How the Timeline follows the viewer's text size (`.claude/docs/timeline-text.md` "Rows and the text size"; WCAG 1.4.4), pure. The page's text is in `rem`, so a viewer who
 * sets the browser's text size to 200 % has a root font size of 32 px: the row's name cell (a two-line name) outgrows a fixed 36 px row and its second line is clipped.
 * The rows therefore grow with the root font size, ONE number shared by the rows, the bars' offset, the virtualiser's estimate, the overlay's geometry and the drop arithmetic.
 */

/**
 * The root font size the 36 px row was drawn for (the browsers' default).
 * @public a unit test calls it (knip's production run sees no importer)
 */
export const ROOT_FONT_BASE_PX = 16;

/**
 * The text scale of a root font size: how many times larger than the default the viewer's text is. Never below 1: a smaller text keeps the default rows (the default
 * look is the floor), and a value that is not a positive finite number (a test DOM with no layout, a missing style) is the default.
 */
export function textScaleOf(rootFontPx: number): number {
  return Number.isFinite(rootFontPx) && rootFontPx > ROOT_FONT_BASE_PX ? rootFontPx / ROOT_FONT_BASE_PX : 1;
}

/**
 * A height drawn for the default text size, at a text scale: itself at scale 1, proportional above it, rounded up to a multiple of 4 so what is centred in it sits on a
 * whole pixel. The ONE rule of the body row, the header rows and the load strip.
 */
function scaledHeight(basePx: number, textScale: number): number {
  return Math.ceil((basePx * textScale) / ROW_STEP_PX) * ROW_STEP_PX;
}

const ROW_STEP_PX = 4;

/**
 * The height of a body row at a text scale: the default 36 px at scale 1, proportional above it. Two lines of 1.2 line height (14 px and 12 px text, 31.2 px at scale 1)
 * plus the row's 1 px rule and the focus ring's room always fit it.
 */
export function rowHeightFor(textScale: number): number {
  return scaledHeight(ROW_HEIGHT, textScale);
}

/** One header row (the group row, the cell row) at a text scale: 28 px at the default, so the 12 px header text (and the Today pill) is never clipped at a larger one. */
export function headerRowHeightFor(textScale: number): number {
  return scaledHeight(HEADER_ROW_HEIGHT, textScale);
}

/** The load strip's row at a text scale: 36 px at the default (its figure grows with the text). */
export function stripHeightFor(textScale: number): number {
  return scaledHeight(STRIP_HEIGHT, textScale);
}

/**
 * The sticky header's height, which EVERY consumer must follow: the drop zone's visible top, the virtualiser's `scrollMargin` and `scrollPaddingStart`, `revealFocused`'s clear
 * top and (as `--timeline-head`) the CSS `scroll-margin-top`s. Two header rows, and the strip's row when the page has one: 56 px (92 with a strip) at the default text size.
 * `textScale` is REQUIRED: a forgotten pass is a type error, not a silent default.
 */
export function headerHeight(hasStrip: boolean, textScale: number): number {
  return 2 * headerRowHeightFor(textScale) + (hasStrip ? stripHeightFor(textScale) : 0);
}

/**
 * The two lines of a two-line name cell in `rem`: 1.2 x (0.875 + 0.75), the second line's text being the smaller (`TwoLineName`).
 * @public a unit test calls it (knip's production run sees no importer)
 */
export const TWO_LINE_REM = 1.95;
/** The room a two-line name cell keeps for itself in a row: the row's 1 px rule and 1 px of padding above and below (the focus ring's room). */
const TWO_LINE_FRAME_PX = 3;

/**
 * The gap between the two lines of a name cell at a text scale: what is left of the row once the lines and the frame are in it.
 * @public a unit test calls it (knip's production run sees no importer)
 */
export function twoLineGapPx(textScale: number): number {
  return Math.max(0, rowHeightFor(textScale) - TWO_LINE_FRAME_PX - TWO_LINE_REM * ROOT_FONT_BASE_PX * textScale);
}

/** The gap as CSS: the same arithmetic over the live `--timeline-row` and `rem`, so it follows a text size the page has not been told about yet. */
export const TWO_LINE_GAP_CSS = `max(0px, calc(var(--timeline-row, ${ROW_HEIGHT}px) - ${TWO_LINE_FRAME_PX}px - ${TWO_LINE_REM}rem))`;

/** The gap above (and below) a bar in a row of this height: the bar keeps its 24 px and stays centred (6 px at the default row). */
export function barInsetFor(rowHeight: number): number {
  return (rowHeight - BAR_HEIGHT) / 2;
}

/** The viewer's root font size in px, read from the document ({@link ROOT_FONT_BASE_PX} where there is none to read). */
export function rootFontPx(): number {
  if (typeof document === "undefined") return ROOT_FONT_BASE_PX;
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : ROOT_FONT_BASE_PX;
}
