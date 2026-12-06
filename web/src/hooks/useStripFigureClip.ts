import { useEffect, type RefObject } from "react";
import { stripFigureClipped, type LoadWeek } from "../utils/timelineLoad";
import type { TimelineScale } from "../utils/timelineScale";

/** One figure with the numbers the scroll handler needs, measured once (a scroll must not read the layout). */
interface Measured {
  figure: HTMLElement;
  x: number;
  width: number;
  figureWidth: number;
}

/**
 * Hides a load-strip figure (`data-clipped`) while the left columns leave too little of its week to show it whole (`stripFigureClipped`), so a week scrolling under them
 * never leaves a lone digit of its figure at the strip's edge. `root` holds the strip's cells; the scroller is its nearest labelled region (`ScrollRegion`). Imperative on
 * purpose: a scroll event only toggles an attribute on the figures whose state changed, no render. The widths are measured when the weeks or the scale's zoom or range
 * change (the effect depends on those fields, not on the `scale` object, which every page render rebuilds) and when a figure resizes (a `ResizeObserver` on each figure: a change of
 * the browser's text size resizes them and fires no window event), never on a scroll. Without `ResizeObserver` a window resize re-measures.
 */
export function useStripFigureClip(root: RefObject<HTMLElement | null>, weeks: readonly LoadWeek[], scale: TimelineScale): void {
  const { zoom, from, to } = scale;
  useEffect(() => {
    const host = root.current;
    const scroller = host?.closest<HTMLElement>('[role="region"]') ?? null;
    if (host === null || scroller === null) return;
    let measured: Measured[] = [];
    const apply = () => {
      const left = scroller.scrollLeft;
      for (const item of measured) {
        const clipped = stripFigureClipped(item.x, item.width, left, item.figureWidth);
        if (item.figure.hasAttribute("data-clipped") !== clipped) item.figure.toggleAttribute("data-clipped", clipped);
      }
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    const measure = () => {
      measured = Array.from(host.querySelectorAll<HTMLElement>("[data-week]"), (cell) => ({
        figure: cell.querySelector<HTMLElement>('[data-part="figure"]'),
        x: Number.parseFloat(cell.style.left),
        width: Number.parseFloat(cell.style.width),
      }))
        .filter((item): item is { figure: HTMLElement; x: number; width: number } => item.figure !== null)
        .map((item) => ({ ...item, figureWidth: item.figure.offsetWidth }));
      for (const item of measured) observer?.observe(item.figure);
      apply();
    };
    measure();
    scroller.addEventListener("scroll", apply, { passive: true });
    if (observer === null) window.addEventListener("resize", measure);
    return () => {
      scroller.removeEventListener("scroll", apply);
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [root, weeks, zoom, from, to]);
}
