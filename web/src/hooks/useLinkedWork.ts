import { useMemo } from "react";
import type { TeamCriticalChain, TeamView } from "../api/teams";
import { linkedEnds, type LinkedEnd } from "../utils/teamLinkedRows";
import { isBoolean, useStoredState } from "./useStoredState";

/** The stored key: the team page's own remembered choice (the project page has no such toggle). */
const LINKED_WORK_KEY = "timeline.linkedWork";

const NONE: LinkedEnd[] = [];

/**
 * The team page's "Linked work" toggle (2.4.0): ONE browser-remembered boolean, **off by default** (the user's answer; a stored value that is not a boolean is ignored), and, while it is
 * on, the linked rows (`linkedEnds`: the far ends of the links of the team's scheduled milestones that the critical chain does not already draw) and whether there is any far end
 * at all (`none`, the page's note). Off, `ends` is empty and nothing is computed; `view` undefined (not loaded yet) is the same. Pure over the view, so no request and no cache key.
 */
export function useLinkedWork(view: Pick<TeamView, "team" | "scheduled" | "dependencies"> | undefined, chain: TeamCriticalChain | undefined): { shown: boolean; setShown: (next: boolean) => void; ends: LinkedEnd[]; none: boolean } {
  const [shown, setShown] = useStoredState<boolean>(LINKED_WORK_KEY, false, isBoolean);
  const team = view?.team;
  const scheduled = view?.scheduled;
  const dependencies = view?.dependencies;
  const found = useMemo(
    () => (!shown || team === undefined || scheduled === undefined || dependencies === undefined ? null : linkedEnds({ team, scheduled, dependencies }, chain)),
    [shown, team, scheduled, dependencies, chain],
  );
  return { shown, setShown, ends: found?.ends ?? NONE, none: found !== null && !found.any };
}
