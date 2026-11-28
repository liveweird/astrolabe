import { useLayoutEffect, useRef, type RefObject } from "react";
import { centreDayOf, scrollLeftToCentreDay, type TimelineScale, type Zoom } from "../utils/timelineScale";

/**
 * A zoom change keeps the date at the CENTRE of the visible chart (`timeline.md` "Where a Gantt opens"): the toolbar's choice is wrapped to remember that date
 * (read from the scroller as it is, before the new scale redraws it), and a layout effect puts it back at the centre when the page hands over the scale of the
 * new zoom; the first render that still has the old zoom drops it (the page refused). The pixel offset is not kept: the range and the day width both change, so it would land on another date.
 *
 * `settleOpen` is called with the choice so the open rule never moves the grid afterwards. Nothing happens in a scroller with no layout (a test DOM, a hidden tab).
 */
export function useTimelineZoomAnchor(
  scrollRef: RefObject<HTMLDivElement | null>,
  scale: TimelineScale,
  leftWidth: number,
  onZoomChange: (zoom: Zoom) => void,
  settleOpen: () => void,
): (zoom: Zoom) => void {
  const pending = useRef<{ centre: number; zoom: Zoom } | null>(null);

  useLayoutEffect(() => {
    const target = pending.current;
    const scroller = scrollRef.current;
    if (target === null || scroller === null) return;
    // The choice is answered by the render that follows it (the page's state change). A render that still has the old zoom means the page did not take it
    // (a refusal changes nothing, so a later render is another story): forget the centre, so a zoom that arrives from elsewhere never uses it.
    pending.current = null;
    if (scale.zoom === target.zoom || scroller.clientWidth <= 0) return;
    scroller.scrollLeft = scrollLeftToCentreDay(scale, target.centre, scroller.clientWidth, leftWidth);
  });

  return (zoom) => {
    const scroller = scrollRef.current;
    if (scroller !== null && scroller.clientWidth > 0 && zoom !== scale.zoom) {
      pending.current = { centre: centreDayOf(scale, scroller.scrollLeft, scroller.clientWidth, leftWidth), zoom: scale.zoom };
    }
    settleOpen();
    onZoomChange(zoom);
  };
}
