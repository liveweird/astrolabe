import { useRef } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useStripFigureClip } from "../hooks/useStripFigureClip";
import { formatMd, manDaysText } from "../utils/formatNumber";
import { stripCells, type LoadWeek, type StripCell } from "../utils/timelineLoad";
import type { TimelineScale } from "../utils/timelineScale";
import classes from "../theme.module.css";

/** The cell's full sentence (`title`): the figures, the peak of milestones in progress and, when flagged, the WIP verdict and the Flow capacity note. */
function titleOf(t: TFunction, cell: StripCell, pools: PoolNames | undefined): string {
  const base =
    cell.capacity === null
      ? t("timeline.strip.cellNoCapacity", { week: cell.weekStart, load: manDaysText(t, cell.load) })
      : t("timeline.strip.cell", { week: cell.weekStart, load: formatMd(t, cell.load), capacity: manDaysText(t, cell.capacity) });
  const wip = cell.maxWip > 0 ? t("timeline.strip.wip", { count: cell.maxWip }) : "";
  const flow = cell.flowCapacity === null ? "" : t("timeline.strip.flowCapacity");
  const series = pools?.series == null ? "" : t("timeline.strip.pool", { pool: pools.series });
  const over = cell.overPools.length === 0 ? "" : t("timeline.strip.poolOver", { pools: cell.overPools.map((id) => pools?.nameOf(id) ?? `#${id}`).join(", ") });
  return `${base}${series}${wip}${cell.wipExceeded ? t("timeline.strip.wipExceeded") : ""}${over}${flow}`;
}

/** How the strip names pools (2.0): `series` is the pool a pool series draws (null = the total), `nameOf` names the pools a total cell marks as over. */
export type PoolNames = { series: string | null; nameOf: (poolId: number) => string };

/**
 * The weekly load, drawn into the Timeline's `strip` slot: one cell per ISO week at `scale.xOf(weekStart)`. The column rises from
 * the baseline to load / capacity of 24 px (the hairline across the cell is the capacity; a column past it is the overload — orange,
 * a warning); a week with NO capacity has no column and no line, only its figure, dimmed. A week over the WIP limit also carries a
 * small dashed chip (a dot at quarter zoom) — a shape, not a hue, tells it from the overload. A week whose sprint's capacity differs from
 * Flow (1.9) carries a corner mark in the top-left, again a SHAPE per severity: a solid orange triangle for a warning, a hollow gray ring for an
 * info. A TOTAL cell where a pool is over its share (2.0) carries a small solid diamond in the bottom-right corner (`data-pool-overloaded`, `data-part="pool-over"`, the pools named
 * in the `title`): another shape again, so the overload fill, the WIP chip, the Flow corner and this mark never read alike. Decorative (the header row is
 * `aria-hidden`): the page's weekly table is the accessible surface, so nothing here is named, focusable or announced.
 * A week the left columns have nearly covered hides its figure (`data-clipped`, `useStripFigureClip`).
 * `data-week`/`data-overloaded`/`data-wip-exceeded`/`data-flow-capacity` (and the `data-part` of each mark) are what tests and e2e read — never colour.
 */
export default function TimelineLoadStrip({ weeks, scale, pools }: { weeks: readonly LoadWeek[]; scale: TimelineScale; pools?: PoolNames }) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const cells = stripCells(weeks, scale, t);
  useStripFigureClip(host, weeks, scale);
  return (
    // `display: contents`: the cells stay positioned against the strip's track; the host only gives the clip hook its root
    <div ref={host} style={{ display: "contents" }} data-part="strip-cells">
      {cells.map((cell) => (
        <div
          key={cell.weekStart}
          className={classes.timelineStripCell}
          style={{ left: cell.x, width: cell.width }}
          title={titleOf(t, cell, pools)}
          data-week={cell.weekStart}
          data-overloaded={cell.overloaded}
          data-wip-exceeded={cell.wipExceeded}
          data-flow-capacity={cell.flowCapacity ?? undefined}
          data-pool-overloaded={cell.overPools.length > 0 ? true : undefined}
        >
          {cell.hasCapacity && <span className={classes.timelineStripLine} data-part="capacity-line" />}
          {cell.fillHeight > 0 && (
            <span
              className={`${classes.timelineStripFill} ${cell.overloaded ? classes.timelineStripFillOverloaded : ""}`}
              data-part="fill"
              style={{ height: cell.fillHeight }}
            />
          )}
          {cell.text !== "" && (
            <span className={`${classes.timelineStripText} ${cell.hasCapacity ? "" : classes.timelineStripTextDim}`} data-part="figure">
              {cell.text}
            </span>
          )}
          {cell.wipExceeded && (
            <span className={`${classes.timelineStripWip} ${cell.wipText === "" ? classes.timelineStripWipDot : ""}`} data-part="wip">
              {cell.wipText}
            </span>
          )}
          {cell.overPools.length > 0 && <span className={classes.timelineStripPoolOver} data-part="pool-over" />}
          {cell.flowCapacity !== null && (
            <span
              className={cell.flowCapacity === "WARNING" ? classes.timelineStripFlowWarning : classes.timelineStripFlowInfo}
              data-part="flow-capacity"
              data-severity={cell.flowCapacity}
            />
          )}
        </div>
      ))}
    </div>
  );
}
