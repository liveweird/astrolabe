import { useEffect, useState } from "react";
import { rootFontPx, textScaleOf } from "../utils/timelineText";

/**
 * The viewer's text scale (root font size over the default, never below 1), kept current. A change of the browser's text size fires no event, so the hook puts a hidden element one
 * `rem` wide in the document and observes it: its resize is what a text size change looks like to a page (a window resize re-reads too). A PAGE calls it once, next to its zoom, and
 * builds its scale with the number (`makeScale(zoom, range, textScale)`): the week zoom's day column follows the text size, and the Timeline draws at `scale.textScale`, so
 * the scale and the Timeline never read the root font size separately. The row, header and strip heights follow it (`timelineText.ts`) instead of clipping the text.
 */
export function useTimelineTextScale(): number {
  const [textScale, setTextScale] = useState(() => textScaleOf(rootFontPx()));
  useEffect(() => {
    const read = () => setTextScale(textScaleOf(rootFontPx()));
    read();
    window.addEventListener("resize", read);
    const probe = document.createElement("span");
    probe.setAttribute("aria-hidden", "true");
    Object.assign(probe.style, { position: "absolute", width: "1rem", height: "0", visibility: "hidden", pointerEvents: "none" });
    document.body.appendChild(probe);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(probe);
    return () => {
      window.removeEventListener("resize", read);
      observer?.disconnect();
      probe.remove();
    };
  }, []);
  return textScale;
}
