import { DAY_MS, epochMillisToIsoDate, isoDateToEpochMillis } from "./isoDate";
import { dayCellNeedPx } from "./timelineToday";
import { DEFAULT_WEEK_LETTER, weekCode } from "./weekCode";

/**
 * The Timeline's coordinate model, pure: dates are ISO `YYYY-MM-DD` strings at the component boundary and EPOCH DAYS (whole days
 * since 1970-01-01, UTC) inside; a day is `dayWidth` pixels wide, the range `[from, to]` is inclusive on both ends, and a bar
 * spans from the left edge of its first day to the right edge of its last. Header labels are language-neutral except the week letter (`W37` / Polish `T37`, `2026-09`,
 * `2026-Q3`, day numbers — the `formatDate.ts` rule). The calendar side is ported from Flow's `deepDiveCalendar.ts`
 * (`weekdayOf`, `isoWeekLabel`, the month partition clipped to the range).
 */

export type Zoom = "week" | "month" | "quarter" | "year";

/** The zooms of the milestone pages (the project and the team view): week / month / quarter, exactly as before the Year zoom existed. */
export const MILESTONE_ZOOMS: readonly Zoom[] = ["week", "month", "quarter"];

/** The zooms of the plan pages (the roadmap and the programs view): month / quarter / year — a week is noise over a multi-year plan. */
export const PLAN_ZOOMS: readonly Zoom[] = ["month", "quarter", "year"];

/** Pixels per day at each zoom (the week zoom's grows with the text size: {@link dayWidthFor}). @public the scale tests pin the table; knip's production run sees no importer */
export const DAY_WIDTH: Record<Zoom, number> = { week: 28, month: 8, quarter: 3, year: 1 };

/**
 * Pixels per day at a zoom and the viewer's text scale (`timeline-text.md` "What a large text size would clip"). Week zoom's day number has no shorter form, so its column
 * grows with the text, never below 28 px: the widest number plus the cell's border and padding (`dayCellNeedPx`) up to a multiple of 4 (28 px to a 125 % text size, 36 px at 200 %).
 * The other zooms keep `DAY_WIDTH` (their labels shorten: `HeaderCell.short`).
 * @public a unit test calls it (knip's production run sees no importer)
 */
export function dayWidthFor(zoom: Zoom, textScale: number): number {
  return zoom === "week" ? Math.max(DAY_WIDTH.week, Math.ceil(dayCellNeedPx(textScale) / 4) * 4) : DAY_WIDTH[zoom];
}

const DAYS_PER_WEEK = 7;
/** Saturday and Sunday are the 6th and 7th day of a Monday-start week. */
const WORKING_DAYS_PER_WEEK = 5;

export interface TimelineScale {
  zoom: Zoom;
  /** The viewer's text scale the scale was made for (`makeScale`): the Timeline's rows, header and strip follow the same number as the day column. */
  textScale: number;
  /** First and last day shown, as epoch days. */
  from: number;
  to: number;
  dayWidth: number;
  /** The pixel width of the whole range. */
  totalWidth: number;
  /** The x of the LEFT edge of `day`, from the range start. */
  xOf: (day: number) => number;
  /** The width of the bar covering `start`..`end` inclusive. */
  widthOf: (start: number, end: number) => number;
  /** The day under an x offset from the range start. */
  dayAt: (x: number) => number;
}

/** A whole range in epoch days. */
export interface DayRange {
  from: number;
  to: number;
}

/** `YYYY-MM-DD` to its epoch day. */
export function toEpochDay(iso: string): number {
  return Math.round(isoDateToEpochMillis(iso) / DAY_MS);
}

/** An epoch day to `YYYY-MM-DD`. */
export function toIsoDate(day: number): string {
  return epochMillisToIsoDate(day * DAY_MS);
}

/** Monday = 0 … Sunday = 6 (epoch day 0, 1970-01-01, was a Thursday). */
export function weekdayOf(day: number): number {
  return (((day + 3) % DAYS_PER_WEEK) + DAYS_PER_WEEK) % DAYS_PER_WEEK;
}

export function isWeekend(day: number): boolean {
  return weekdayOf(day) >= WORKING_DAYS_PER_WEEK;
}

/**
 * The scale of a range. `textScale` (the viewer's, `useTimelineTextScale`) is REQUIRED: the week zoom's day column follows it, and a forgotten pass is a type error, not a
 * silent 100 %. The scale carries it, so the Timeline draws at the very text scale its scale was made for.
 */
export function makeScale(zoom: Zoom, range: DayRange, textScale: number): TimelineScale {
  const dayWidth = dayWidthFor(zoom, textScale);
  const from = range.from;
  const to = Math.max(range.to, range.from);
  return {
    zoom,
    textScale,
    from,
    to,
    dayWidth,
    totalWidth: (to - from + 1) * dayWidth,
    xOf: (day) => (day - from) * dayWidth,
    widthOf: (start, end) => (end - start + 1) * dayWidth,
    dayAt: (x) => from + Math.floor(x / dayWidth),
  };
}

// ---- the calendar: month / quarter / week arithmetic on epoch days ---------------------------------------------------

function ymd(day: number): [number, number, number] {
  const date = new Date(day * DAY_MS);
  return [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()];
}

/** The first day of the month `months` after the month containing `day` (negative = before). */
function monthStartShifted(day: number, months: number): number {
  const [year, month] = ymd(day);
  return Date.UTC(year, month + months, 1) / DAY_MS;
}

const monthStart = (day: number) => monthStartShifted(day, 0);
const monthEnd = (day: number) => monthStartShifted(day, 1) - 1;

/** The first month (0-based) of the quarter containing `day`'s month. */
const quarterOffset = (day: number) => ymd(day)[1] % 3;
const quarterStart = (day: number) => monthStartShifted(day, -quarterOffset(day));
const quarterEnd = (day: number) => monthStartShifted(day, 3 - quarterOffset(day)) - 1;

const yearStart = (day: number) => Date.UTC(ymd(day)[0], 0, 1) / DAY_MS;
const yearEnd = (day: number) => Date.UTC(ymd(day)[0] + 1, 0, 1) / DAY_MS - 1;

const weekStart = (day: number) => day - weekdayOf(day);
const weekEnd = (day: number) => weekStart(day) + DAYS_PER_WEEK - 1;

/** The ISO week a day belongs to: the year and number of the Thursday of its Monday-start week. */
export function isoWeekOf(day: number): { year: number; week: number } {
  const thursday = weekStart(day) + 3;
  const year = ymd(thursday)[0];
  const dayOfYear = thursday - Date.UTC(year, 0, 1) / DAY_MS;
  return { year, week: Math.floor(dayOfYear / DAYS_PER_WEEK) + 1 };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

// ---- the header ------------------------------------------------------------------------------------------------------

export interface HeaderCell {
  /** Unique within its header row. */
  key: string;
  label: string;
  /**
   * A shorter form of `label` ("02" for "2027-02", "Q1", "39" for "W39") for a cell too narrow for the whole label (a month or quarter cell at a large text size or cut by the range's edge).
   * The header shows it where the label does not fit (`shownLabel` in `timelineToday.ts`; the label stays the cell's `title`). Absent on the grains whose label has no shorter form.
   */
  short?: string;
  /** First and last day of the cell, CLIPPED to the range. */
  from: number;
  to: number;
  /** A day cell that is a Saturday or Sunday (the other grains are never "weekend"). */
  weekend: boolean;
  /** The public holiday's name on a DAY cell (the other grains never carry one). Absent on every other cell. */
  holiday?: string;
}

export interface TimelineHeaderRows {
  groups: HeaderCell[];
  cells: HeaderCell[];
}

/** Tracks wider than this window their header cells; ordinary planning ranges keep the exact full-row path. */
export const HEADER_WINDOW_THRESHOLD_PX = 12_000;
const MIN_HEADER_OVERSCAN_PX = 800;

/**
 * The date range worth mounting in a very wide header. `scrollLeft` is already the track's first visible x because the sticky
 * columns occupy the same width before the track and over its scrolled part. One visible track width (at least 800 px) is kept
 * on either side, so a scroll never exposes an empty header while React commits the next window.
 */
export function headerWindow(scale: TimelineScale, scrollLeft: number, viewportWidth: number, leftWidth: number): DayRange {
  const visibleWidth = Math.max(scale.dayWidth, viewportWidth - leftWidth);
  const overscan = Math.max(MIN_HEADER_OVERSCAN_PX, visibleWidth);
  const firstX = Math.max(0, Math.min(scale.totalWidth - scale.dayWidth, scrollLeft - overscan));
  const lastX = Math.max(firstX, Math.min(scale.totalWidth - 1, scrollLeft + visibleWidth + overscan - 1));
  return {
    from: Math.max(scale.from, scale.dayAt(firstX)),
    to: Math.min(scale.to, scale.dayAt(lastX)),
  };
}

type Grain = "day" | "week" | "month" | "quarter" | "year";

interface GrainSpec {
  end: (day: number) => number;
  key: (day: number) => string;
  label: (day: number, weekLetter: string) => string;
  /** The shorter form of the label, where it has one. */
  short?: (day: number) => string;
}

const SPEC: Record<Grain, GrainSpec> = {
  day: {
    end: (day) => day,
    key: (day) => `d${day}`,
    label: (day) => String(ymd(day)[2]),
  },
  week: {
    end: weekEnd,
    key: (day) => `w${weekStart(day)}`,
    label: (day, weekLetter) => weekCode(weekLetter, isoWeekOf(day).week),
    short: (day) => pad2(isoWeekOf(day).week),
  },
  month: {
    end: monthEnd,
    key: (day) => `m${monthStart(day)}`,
    label: (day) => `${ymd(day)[0]}-${pad2(ymd(day)[1] + 1)}`,
    short: (day) => pad2(ymd(day)[1] + 1),
  },
  quarter: {
    end: quarterEnd,
    key: (day) => `q${quarterStart(day)}`,
    label: (day) => `${ymd(day)[0]}-Q${Math.floor(ymd(day)[1] / 3) + 1}`,
    short: (day) => `Q${Math.floor(ymd(day)[1] / 3) + 1}`,
  },
  year: {
    end: yearEnd,
    key: (day) => `y${yearStart(day)}`,
    label: (day) => String(ymd(day)[0]),
  },
};

/** The cells of one grain partitioning the range, each clipped to it; a day cell on a holiday carries its name. */
function partition(range: DayRange, grain: Grain, weekLetter: string, groupLabels = false, holidays?: ReadonlyMap<number, string>): HeaderCell[] {
  const spec = SPEC[grain];
  const out: HeaderCell[] = [];
  for (let start = range.from; start <= range.to; ) {
    const to = Math.min(range.to, spec.end(start));
    const label =
      groupLabels && grain === "week" ? weekCode(weekLetter, isoWeekOf(start).week, isoWeekOf(start).year) : spec.label(start, weekLetter);
    const holiday = grain === "day" ? holidays?.get(start) : undefined;
    // a week GROUP ("W49 2026") keeps its whole label: it is 7 days wide
    const short = groupLabels && grain === "week" ? undefined : spec.short?.(start);
    out.push({ key: spec.key(start), label, ...(short === undefined ? {} : { short }), from: start, to, weekend: grain === "day" && isWeekend(start), ...(holiday === undefined ? {} : { holiday }) });
    start = to + 1;
  }
  return out;
}

const HEADER_GRAINS: Record<Zoom, { group: Grain; cell: Grain }> = {
  week: { group: "week", cell: "day" },
  month: { group: "month", cell: "week" },
  quarter: { group: "quarter", cell: "month" },
  year: { group: "year", cell: "quarter" },
};

/**
 * The two header rows: the group row (weeks / months / quarters) over the cell row (days / weeks / months) at week / month /
 * quarter zoom, and the year row over the quarter row at year zoom. Both PARTITION the range, so a group or cell crossing the range edge is clipped, never dropped.
 * `holidays` (epoch day to name, {@link holidayDayMap}) names the day cells (week zoom) on a public holiday; `weekLetter` is the language's (`weekLetterOf`: W / Polish T).
 */
export function headerRows(scale: TimelineScale, holidays?: ReadonlyMap<number, string>, visibleRange?: DayRange, weekLetter = DEFAULT_WEEK_LETTER): TimelineHeaderRows {
  const range = visibleRange ?? { from: scale.from, to: scale.to };
  const grains = HEADER_GRAINS[scale.zoom];
  return { groups: partition(range, grains.group, weekLetter, true), cells: partition(range, grains.cell, weekLetter, false, holidays) };
}

// ---- the weekend hatch -----------------------------------------------------------------------------------------------

/** The zooms at which weekends are drawn: at 3 px per day (and at the year's 1) the pattern is noise. */
const HATCHED_ZOOMS: readonly Zoom[] = ["week", "month"];

/**
 * The weekend pattern as ONE periodic background per row: a `repeating-linear-gradient(90deg, …)` whose period is a week
 * (`7 × dayWidth`), transparent on Monday–Friday and `ink` on Saturday–Sunday, phased so that its first Monday sits at the
 * right x (a repeating gradient repeats in both directions, so the phase may be negative). `null` where nothing is drawn.
 * @public a unit test calls it directly (knip's production run sees no importer)
 */
export function weekendBackground(scale: TimelineScale, ink = "var(--timeline-hatch)"): string | null {
  if (!HATCHED_ZOOMS.includes(scale.zoom)) return null;
  const { dayWidth } = scale;
  const period = DAYS_PER_WEEK * dayWidth;
  // The x of the Monday on or before the range start, folded into one period so the stops stay small.
  const phase = (((scale.xOf(weekStart(scale.from)) % period) + period) % period) - period;
  const workEnd = phase + WORKING_DAYS_PER_WEEK * dayWidth;
  return `repeating-linear-gradient(90deg, transparent ${phase}px ${workEnd}px, ${ink} ${workEnd}px ${phase + period}px)`;
}

// ---- the public holidays ---------------------------------------------------------------------------------------------

/** A public holiday as the Timeline takes it: the dictionary row without its id. */
export interface TimelineHoliday {
  /** `YYYY-MM-DD`. */
  date: string;
  name: string;
}

/** The holidays by epoch day (the header's lookup). A later row for the same date wins; the server allows one per date. */
export function holidayDayMap(holidays: ReadonlyArray<TimelineHoliday>): Map<number, string> {
  return new Map(holidays.map((holiday) => [toEpochDay(holiday.date), holiday.name]));
}

/**
 * The holidays a viewer is told about (the visually hidden "Public holidays shown" paragraph): those inside the range, and only at the
 * zooms that draw them. A holiday on a weekend is listed too: the weekend stripe hides it, but it is still news.
 */
export function holidaysShown(scale: TimelineScale, holidays: ReadonlyMap<number, string>): TimelineHoliday[] {
  if (!HATCHED_ZOOMS.includes(scale.zoom)) return [];
  return [...holidays.entries()]
    .filter(([day]) => day >= scale.from && day <= scale.to)
    .sort(([a], [b]) => a - b)
    .map(([day, name]) => ({ date: toIsoDate(day), name }));
}

/** The most holidays the hidden paragraph names; above it, it counts them and names the next ones. */
const MAX_LISTED_HOLIDAYS = 10;

/**
 * What the visually hidden paragraph says: every holiday in view when there are at most {@link MAX_LISTED_HOLIDAYS}; otherwise the count
 * and the next ones (the first ten on or after `today`, or the last ten when the whole view lies in the past).
 */
export function holidayListing(shown: readonly TimelineHoliday[], today: string): { count: number; listed: TimelineHoliday[]; truncated: boolean } {
  if (shown.length <= MAX_LISTED_HOLIDAYS) return { count: shown.length, listed: [...shown], truncated: false };
  const upcoming = shown.filter((holiday) => holiday.date >= today);
  const listed = upcoming.length > 0 ? upcoming.slice(0, MAX_LISTED_HOLIDAYS) : shown.slice(-MAX_LISTED_HOLIDAYS);
  return { count: shown.length, listed, truncated: true };
}

/**
 * The public holidays as ONE `linear-gradient(90deg, …)` over the whole track (the track is `totalWidth` wide, so the stops are plain x
 * offsets): transparent except `ink` over each run of consecutive holiday WORKING days (a holiday on a weekend is already striped by
 * {@link weekendBackground}, and the translucent ink would compound). The same ink and zooms as the weekend hatch: week and month.
 * `null` where nothing is drawn.
 * @public a unit test calls it directly (knip's production run sees no importer)
 */
export function holidayBackground(scale: TimelineScale, holidays: ReadonlyMap<number, string>, ink = "var(--timeline-hatch)"): string | null {
  if (!HATCHED_ZOOMS.includes(scale.zoom)) return null;
  const days = [...holidays.keys()].filter((day) => day >= scale.from && day <= scale.to && !isWeekend(day)).sort((a, b) => a - b);
  if (days.length === 0) return null;
  const stops: string[] = [];
  let cursor = 0;
  for (let i = 0; i < days.length; ) {
    let last = i;
    while (last + 1 < days.length && days[last + 1] === days[last] + 1) last += 1;
    const x0 = scale.xOf(days[i]);
    const x1 = scale.xOf(days[last]) + scale.dayWidth;
    stops.push(`transparent ${cursor}px ${x0}px`, `${ink} ${x0}px ${x1}px`);
    cursor = x1;
    i = last + 1;
  }
  stops.push(`transparent ${cursor}px`);
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

/** The row hatch: the holiday layer over the weekend layer (the same ink; the two never overlap), or `null` where neither is drawn. */
export function trackBackground(scale: TimelineScale, holidays: ReadonlyMap<number, string>): string | null {
  const layers = [holidayBackground(scale, holidays), weekendBackground(scale)].filter((layer) => layer !== null);
  return layers.length === 0 ? null : layers.join(", ");
}

// ---- the default range -----------------------------------------------------------------------------------------------

interface RangeRule {
  start: (day: number) => number;
  end: (day: number) => number;
  /** `n` units after the unit containing `day` (negative = before), landing on some day of that unit. */
  shift: (day: number, n: number) => number;
  /** Units of padding around the data / around today when nothing is scheduled. */
  pad: number;
  emptyPad: number;
}

const RANGE_RULES: Record<Zoom, RangeRule> = {
  week: { start: weekStart, end: weekEnd, shift: (day, n) => day + n * DAYS_PER_WEEK, pad: 2, emptyPad: 6 },
  month: { start: monthStart, end: monthEnd, shift: monthStartShifted, pad: 1, emptyPad: 3 },
  quarter: { start: quarterStart, end: quarterEnd, shift: (day, n) => monthStartShifted(day, 3 * n), pad: 1, emptyPad: 2 },
  year: { start: yearStart, end: yearEnd, shift: (day, n) => monthStartShifted(day, 12 * n), pad: 1, emptyPad: 1 },
};

/**
 * The range a page opens with: the min and max of `dates` (ISO) together with `today`, padded ±2 weeks / ±1 month / ±1 quarter / ±1 year
 * and snapped outward to whole Monday–Sunday weeks / months / quarters / years; with no dates, today ±6 weeks / ±3 months / ±2 quarters / ±1 year.
 */
export function defaultRange(dates: readonly string[], today: string, zoom: Zoom): DayRange {
  const rule = RANGE_RULES[zoom];
  const todayDay = toEpochDay(today);
  const days = dates.map(toEpochDay);
  const pad = days.length === 0 ? rule.emptyPad : rule.pad;
  const low = Math.min(todayDay, ...days);
  const high = Math.max(todayDay, ...days);
  return { from: rule.start(rule.shift(low, -pad)), to: rule.end(rule.shift(high, pad)) };
}

/** The `scrollLeft` that centres `day` in the track part of a viewport (`viewport` wide, the first `left` px being the sticky columns). */
export function scrollLeftToCenter(scale: TimelineScale, day: number, viewport: number, left: number): number {
  return Math.max(0, scale.xOf(day) + scale.dayWidth / 2 - (viewport - left) / 2);
}

/** The (fractional) epoch day at the centre of the visible track of a scroller `viewport` wide, its first `left` px being the sticky columns, scrolled to `scrollLeft`. */
export function centreDayOf(scale: TimelineScale, scrollLeft: number, viewport: number, left: number): number {
  return scale.from + (scrollLeft + (viewport - left) / 2) / scale.dayWidth;
}

/** The `scrollLeft` that puts the (fractional) epoch day `centre` at the centre of the visible track: the inverse of `centreDayOf` on another scale. */
export function scrollLeftToCentreDay(scale: TimelineScale, centre: number, viewport: number, left: number): number {
  return Math.max(0, (centre - scale.from) * scale.dayWidth - (viewport - left) / 2);
}
