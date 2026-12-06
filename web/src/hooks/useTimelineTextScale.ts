import { useEffect, useRef, useState, type RefObject } from "react";
import { rootFontPx, textScaleOf } from "../utils/timelineText";

/**
 * The viewer's text scale (root font size over the default, never below 1), kept current: `probe` goes on a hidden element one `rem` wide, whose
 * resize is what a change of the browser's text size looks like to a page (no event of its own); a window resize re-reads it too. The Timeline
 * derives its row height from it (`timelineText.ts`), so a row grows with the text instead of clipping it.
 */
export function useTimelineTextScale(): { textScale: number; probe: RefObject<HTMLSpanElement | null> } {
  const probe = useRef<HTMLSpanElement | null>(null);
  const [textScale, setTextScale] = useState(() => textScaleOf(rootFontPx()));
  useEffect(() => {
    const read = () => setTextScale(textScaleOf(rootFontPx()));
    read();
    window.addEventListener("resize", read);
    const element = probe.current;
    const observer = typeof ResizeObserver === "undefined" || element === null ? null : new ResizeObserver(read);
    if (element !== null) observer?.observe(element);
    return () => {
      window.removeEventListener("resize", read);
      observer?.disconnect();
    };
  }, []);
  return { textScale, probe };
}
