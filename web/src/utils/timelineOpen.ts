import { DEFAULT_MAX_HEIGHT, ROW_HEIGHT, type TimelineRowData } from "./timelineModel";
import { toEpochDay, type TimelineScale } from "./timelineScale";

/**
 * Where every Gantt opens (`.claude/docs/timeline.md` "Where a Gantt opens"), pure: ONE rule for the project page, the team page, the Roadmap's two
 * modes and the programs view, applied by `hooks/useTimelineOpen.ts` through the shared `Timeline`.
 */

/**
 * Today sits this share of the visible grid (the track part of the scroller, the sticky columns excluded) from its left edge.
 * @public the opening tests compute their expectations from it (`timelineOpen.test.ts`); knip's production run sees no importer
 */
export const OPEN_TODAY_SHARE = 0.25;

/**
 * The lead before the first bar when the grid opens at it instead (a bar flush against the sticky columns reads as cut).
 * @public the opening tests compute their expectations from it (`timelineOpen.test.ts`); knip's production run sees no importer
 */
export const OPEN_LEAD_PX = 40;

/**
 * Half the width of the header's "Today" pill, with a margin: a pill whose centre is nearer an edge than this is cut there.
 * @public the opening tests compute their expectations from it (`timelineOpen.test.ts`); knip's production run sees no importer
 */
export const TODAY_PILL_HALF_PX = 32;

/**
 * The rows the first screen shows: the body's default height (`DEFAULT_MAX_HEIGHT`) over a row. Only their bars decide whether the first screen is empty.
 * @public the opening tests compute their expectations from it (`timelineOpen.test.ts`); knip's production run sees no importer
 */
export const OPEN_ROWS = Math.ceil(DEFAULT_MAX_HEIGHT / ROW_HEIGHT);

/**
 * {@link OPEN_ROWS} for a taller row (a larger text size shows fewer rows in the same body).
 * @public a unit test calls it (knip's production run sees no importer)
 */
export const openRowsFor = (rowHeight: number): number => Math.ceil(DEFAULT_MAX_HEIGHT / rowHeight);

/** A bar's days, as epoch days, and the index of its row (the rule counts rows, not bars). */
export interface OpenSpan {
  start: number;
  end: number;
  row: number;
}

/** The drawn bars of the rows the first screen shows (every tone: a milestone, a project span, a window, a baseline, a Jira or a proposal bar). */
export function openSpans(rows: readonly TimelineRowData[], rowHeight: number): OpenSpan[] {
  return rows.slice(0, openRowsFor(rowHeight)).flatMap((row, index) => row.bars.map((bar) => ({ start: toEpochDay(bar.start), end: toEpochDay(bar.end), row: index })));
}

/**
 * How many of the first screen's rows own at least one bar. A row with no bar anywhere (an unscheduled milestone, the Roadmap's divider) can never be
 * filled by scrolling, so it does not count as "empty": only a row whose bars lie off the screen does.
 */
export function openRowCount(rows: readonly TimelineRowData[], rowHeight: number): number {
  return rows.slice(0, openRowsFor(rowHeight)).filter((row) => row.bars.length > 0).length;
}

/**
 * The `scrollLeft` a Gantt opens at, for a scroller `viewport` px wide whose first `leftWidth` px are the sticky columns (the same arithmetic as
 * `scrollLeftToCenter`):
 *
 * 1. today a quarter of the visible grid from its left edge;
 * 2. if most of the `rowCount` rows (the first screen's rows that own a bar at all, `openRowCount`) would show no bar on that screen (fewer than half of them have a bar touching it), the
 *    grid opens at the first bar
 *    instead, `OPEN_LEAD_PX` before it: the earliest bar that is not wholly past, or, with none (all the work is past), the earliest bar of all. A bar that
 *    already covers the screen's left edge is the first bar there: the grid stays on today;
 * 3. no bars at all: rule 1;
 * 4. the header's Today pill is never cut at an edge: a pill straddling the right edge is brought in by scrolling right (opening at a past bar can put today there),
 *    one straddling the left edge by scrolling left (opening at a bar a day or two after today does), which only adds lead before the bar.
 *
 * The browser clamps a `scrollLeft` anyway; the result is clamped here too, so the tests and the "is this still where it opened" check agree.
 */
export function openScrollLeft(
  scale: TimelineScale,
  today: number,
  spans: readonly OpenSpan[],
  viewport: number,
  leftWidth: number,
  rowCount: number = new Set(spans.map((span) => span.row)).size,
): number {
  const visible = viewport - leftWidth;
  if (visible <= 0) return 0;
  const maxLeft = Math.max(0, scale.totalWidth - visible);
  const clamp = (left: number) => Math.min(maxLeft, Math.max(0, left));
  const todayX = scale.xOf(today) + scale.dayWidth / 2;
  const atToday = clamp(todayX - OPEN_TODAY_SHARE * visible);

  let left = atToday;
  const onScreen = spans.filter((span) => scale.xOf(span.start) < atToday + visible && scale.xOf(span.end) + scale.dayWidth > atToday);
  const filledRows = new Set(onScreen.map((span) => span.row)).size;
  if (spans.length > 0 && (rowCount - filledRows) * 2 > rowCount) {
    const notPast = spans.filter((span) => scale.xOf(span.end) + scale.dayWidth > atToday);
    const first = Math.min(...(notPast.length > 0 ? notPast : spans).map((span) => span.start));
    // A bar already covering the screen's left edge (or lying behind it, with all the work past) is not "ahead": only move forward, never back past today.
    if (notPast.length === 0 || scale.xOf(first) >= atToday) left = clamp(scale.xOf(first) - OPEN_LEAD_PX);
  }
  if (today < scale.from || today > scale.to) return left;
  const pillAt = todayX - left;
  // Only an edge can cut it: opening at a bar far ahead or far past puts today wholly off the screen, which is not a cut. Bring a straddling pill in by the deficit.
  if (pillAt + TODAY_PILL_HALF_PX > visible && pillAt - TODAY_PILL_HALF_PX < visible) left += pillAt + TODAY_PILL_HALF_PX - visible;
  else if (pillAt - TODAY_PILL_HALF_PX < 0 && pillAt + TODAY_PILL_HALF_PX > 0) left -= TODAY_PILL_HALF_PX - pillAt;
  return clamp(left);
}
