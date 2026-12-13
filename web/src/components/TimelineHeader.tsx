import { useEffect, useMemo, useState, type RefObject } from "react";
import { VisuallyHidden } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { NO_HIDDEN_COLUMNS, type TimelineColumn, type TimelineStripData } from "../utils/timelineModel";
import { headerRowHeightFor, stripHeightFor } from "../utils/timelineText";
import { headerMeasure, HEAD_CELL_PAD_PX, placeToday, shownLabel } from "../utils/timelineToday";
import { HEADER_WINDOW_THRESHOLD_PX, headerRows, headerWindow, toEpochDay, type HeaderCell, type TimelineScale } from "../utils/timelineScale";
import { weekLetterOf } from "../utils/weekCode";
import classes from "../theme.module.css";

/**
 * A row of header cells. With `stickyLeft` (the GROUP row) the label is an inner span that sticks `stickyLeft` px from the scroller's left edge, so the label of the cell that
 * straddles the left columns stays beside them and is pushed out by its own cell's end (`.timelineHeadLabel`); the cell row's cells are plain text.
 */
function HeaderCells({ cells, scale, labelShifts, stickyLeft }: { cells: readonly HeaderCell[]; scale: TimelineScale; labelShifts?: ReadonlyMap<string, number>; stickyLeft?: number }) {
  const { t } = useTranslation();
  return cells.map((cell) => {
    const width = scale.widthOf(cell.from, cell.to);
    // the whole label, or the short form where it does not fit (`shownLabel`); the whole label is then the cell's `title`
    const text = shownLabel(cell, width, scale.textScale);
    const title = cell.holiday === undefined ? (text === cell.label ? undefined : cell.label) : t("timeline.holidayTitle", { name: cell.holiday });
    return (
      <div
        key={cell.key}
        className={`${classes.timelineHeadCell} ${stickyLeft === undefined ? "" : classes.timelineHeadGroup} ${cell.weekend || cell.holiday !== undefined ? classes.timelineHeadWeekend : ""}`}
        title={title}
        data-holiday={cell.holiday === undefined ? undefined : "true"}
        data-timeline-header-cell
        style={{
          left: scale.xOf(cell.from),
          width,
          // a label the Today pill would cover moves aside, inside its own cell (`placeToday`)
          ...(labelShifts?.has(cell.key) === true ? { paddingInlineStart: HEAD_CELL_PAD_PX + (labelShifts.get(cell.key) ?? 0) } : {}),
        }}
      >
        {stickyLeft === undefined ? (
          text
        ) : (
          <span className={classes.timelineHeadLabel} style={{ left: stickyLeft }} data-timeline-group-label>
            {text}
          </span>
        )}
      </div>
    );
  });
}

/**
 * The sticky header: a group row (weeks / months / quarters; with the today tag) over a cell row (days / weeks / months), both
 * clipped to the range. The group row is decoration; the cell row is the grid's one header `row` — it names the left columns
 * (the bars' dates are in each bar's accessible name, so the date cells are `aria-hidden` too). An optional third row, the page's
 * `strip` (the load strip), sits under them: a sticky caption over a track part; decorative, like the group row.
 */
export default function TimelineHeader({
  scale,
  columns,
  hidden = NO_HIDDEN_COLUMNS,
  leftWidth,
  today,
  strip,
  holidays,
  scrollRef,
}: {
  scale: TimelineScale;
  columns: readonly TimelineColumn[];
  /** The ids of the columns not drawn (`leftWidth` already leaves them out). */
  hidden?: ReadonlySet<string>;
  leftWidth: number;
  today: string;
  strip?: TimelineStripData;
  /** Public holidays by epoch day: a day cell on one is tinted like a weekend and carries the holiday's name as its `title`. */
  holidays?: ReadonlyMap<number, string>;
  /** The one native Timeline scroller. Only very wide tracks subscribe to its horizontal position and size. */
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  // The viewer's text scale (`useTimelineTextScale`) the scale was made for: the row heights, the pill and the labels are drawn at it.
  const { textScale } = scale;
  const { t } = useTranslation();
  const windowed = scale.totalWidth > HEADER_WINDOW_THRESHOLD_PX;
  const [viewport, setViewport] = useState(() => ({ scrollLeft: 0, width: window.innerWidth }));
  useEffect(() => {
    if (!windowed) return;
    const scroller = scrollRef.current;
    if (scroller === null) return;
    const update = () => {
      const next = { scrollLeft: scroller.scrollLeft, width: scroller.clientWidth };
      setViewport((current) => current.scrollLeft === next.scrollLeft && current.width === next.width ? current : next);
    };
    // Measure once on entering the windowed mode: a zoom change at a non-zero scroll position must not wait for the next scroll or
    // resize event (without ResizeObserver there may be none) while the header sits on the {0, innerWidth} guess.
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resizeObserver?.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      resizeObserver?.disconnect();
    };
  }, [scrollRef, windowed]);
  const visibleRange = windowed ? headerWindow(scale, viewport.scrollLeft, viewport.width, leftWidth) : undefined;
  const { groups, cells } = headerRows(scale, holidays, visibleRange, weekLetterOf(t));
  const todayDay = toEpochDay(today);
  const todayVisible = todayDay >= scale.from && todayDay <= scale.to;
  const trackStyle = { width: scale.totalWidth, height: headerRowHeightFor(textScale) };
  const todayWord = t("timeline.todayTag");
  // The header text is `xs` (0.75 rem) in the page's font: measured once per text size, so the pill and the labels are placed by their real widths (the estimate stands where nothing can measure).
  const measure = useMemo(() => headerMeasure(textScale), [textScale]);
  const placement = todayVisible ? placeToday(groups, scale, todayDay, todayWord, measure) : null;

  return (
    <div role="rowgroup" className={classes.timelineHead}>
      <div className={classes.timelineHeadRow} aria-hidden="true">
        <div className={classes.timelineLeft} style={{ width: leftWidth }} />
        <div className={`${classes.timelineTrack} ${classes.timelineGroupTrack}`} style={trackStyle}>
          <HeaderCells cells={groups} scale={scale} labelShifts={placement?.labelShifts} stickyLeft={leftWidth + HEAD_CELL_PAD_PX} />
          {todayVisible && (
            <span className={classes.timelineTodayTag} style={{ left: scale.xOf(todayDay) + scale.dayWidth / 2 + (placement?.pillShift ?? 0) }}>
              {todayWord}
            </span>
          )}
        </div>
      </div>
      <div role="row" aria-rowindex={1} className={classes.timelineHeadRow}>
        <div role="presentation" className={classes.timelineLeft} style={{ width: leftWidth }}>
          {columns.map((column) =>
            hidden.has(column.id) ? null : (
              <div
                key={column.id}
                role="columnheader"
                className={`${classes.timelineCell} ${classes.timelineHeadCaption}`}
                style={{ width: column.width }}
              >
                {column.iconOnly === true ? <VisuallyHidden>{column.header}</VisuallyHidden> : column.header}
              </div>
            ),
          )}
        </div>
        <div className={classes.timelineTrack} style={trackStyle} aria-hidden="true">
          <HeaderCells cells={cells} scale={scale} />
        </div>
      </div>
      {strip !== undefined && (
        <div className={`${classes.timelineHeadRow} ${classes.timelineStripRow}`} aria-hidden="true">
          <div className={classes.timelineLeft} style={{ width: leftWidth }}>
            <div className={`${classes.timelineCell} ${classes.timelineHeadCaption}`} style={{ width: leftWidth }}>
              {strip.label}
            </div>
          </div>
          <div className={`${classes.timelineTrack} ${classes.timelineStripTrack}`} style={{ width: scale.totalWidth, height: stripHeightFor(textScale) }}>
            {strip.render(scale)}
          </div>
        </div>
      )}
    </div>
  );
}
