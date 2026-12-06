import { BAR_HEIGHT, type TimelineGeometry, type TimelineRowData } from "./timelineModel";
import { barInsetFor } from "./timelineText";
import { toEpochDay, type TimelineScale } from "./timelineScale";

/**
 * What the overlay slot draws against, from the rows and the scale alone. The id→index map behind `rowIndexOf` is built on first use (an arrow
 * resolves its rows by id), so a timeline without arrows never pays for it; `visibleRows` is the mounted window `first..last`.
 * `rowHeight` is the Timeline's row (36 px, more at a larger text size: `timelineText.ts`).
 */
export function buildTimelineGeometry(rows: readonly TimelineRowData[], scale: TimelineScale, visibleRows: { first: number; last: number }, rowHeight: number): TimelineGeometry {
  let rowIndexById: Map<number | string, number> | null = null;
  return {
    scale,
    rowIndexOf: (rowId) => {
      rowIndexById ??= new Map(rows.map((candidate, index) => [candidate.id, index]));
      return rowIndexById.get(rowId) ?? null;
    },
    xOf: (iso) => scale.xOf(toEpochDay(iso)),
    rowTop: (index) => index * rowHeight,
    rowHeight,
    visibleRows,
    barRect: (index, barId) => {
      const bar = rows[index]?.bars.find((candidate) => candidate.id === barId);
      if (bar === undefined) return null;
      const start = toEpochDay(bar.start);
      return { x: scale.xOf(start), y: index * rowHeight + barInsetFor(rowHeight), width: scale.widthOf(start, toEpochDay(bar.end)), height: BAR_HEIGHT };
    },
  };
}
