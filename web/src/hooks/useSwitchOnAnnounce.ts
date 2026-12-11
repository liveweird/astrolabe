import { useEffect, useRef } from "react";

/**
 * Says, once per switch-on MADE IN THIS MOUNT, what a toggle added to the page (the polite status region, `announce`): never for a toggle that was already on when the page
 * mounted (the remembered choice is not a change), again after it has been off. `count` is the number of rows the toggle brought, `null` while it is not known yet (the view
 * has not arrived: nothing is said until it has); `say` words it. The team page's Critical chain has its own (`useTeamChain`: the block arrives from a request).
 */
export function useSwitchOnAnnounce(shown: boolean, count: number | null, say: (count: number) => string, announce: (text: string) => void): void {
  // Already on when the page mounted: nothing to say until it has been off and on again.
  const said = useRef(shown);
  useEffect(() => {
    if (!shown) {
      said.current = false;
      return;
    }
    if (count === null || said.current) return;
    said.current = true;
    announce(say(count));
  });
}
