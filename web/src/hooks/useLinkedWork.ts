import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TeamCriticalChain, TeamView } from "../api/teams";
import { shownChain } from "../utils/drivenChain";
import { linkedEnds, type LinkedEnd } from "../utils/teamLinkedRows";
import { isBoolean, useStoredState } from "./useStoredState";
import { useSwitchOnAnnounce } from "./useSwitchOnAnnounce";

/** The stored key: the team page's own remembered choice (the project page has no such toggle). */
const LINKED_WORK_KEY = "timeline.linkedWork";

const NONE: LinkedEnd[] = [];

/**
 * The team page's "Linked work" toggle (2.4.0): ONE browser-remembered boolean, **off by default** (the user's answer; a stored value that is not a boolean is ignored), and, while it is
 * on, the linked rows (`linkedEnds`: the far ends of the links of the team's scheduled milestones that the critical chain does not already draw). `available` = the team has any
 * far end at all: the page offers the toggle only then (like "Jira dates" only with a site), so a remembered "on" with nothing linked shows nothing. Said once per switch-on made in
 * this mount: how many rows it added (`announce`, the page's polite region). Pure over the view, so no request and no cache key; `view` undefined (not loaded yet) is not available.
 */
export function useLinkedWork(
  view: Pick<TeamView, "team" | "scheduled" | "dependencies"> | undefined,
  chain: TeamCriticalChain | undefined,
  announce: (text: string) => void,
): { shown: boolean; setShown: (next: boolean) => void; ends: LinkedEnd[]; available: boolean } {
  const { t } = useTranslation();
  const [stored, setShown] = useStoredState<boolean>(LINKED_WORK_KEY, false, isBoolean);
  const team = view?.team;
  const scheduled = view?.scheduled;
  const dependencies = view?.dependencies;
  const found = useMemo(
    () => (team === undefined || scheduled === undefined || dependencies === undefined ? null : linkedEnds({ team, scheduled, dependencies }, shownChain(chain))),
    [team, scheduled, dependencies, chain],
  );
  const available = found?.any === true;
  const shown = stored && available;
  // The remembered choice is what the mount found (`stored`), whether or not the view has arrived to show it: a page that opens with it on says nothing.
  useSwitchOnAnnounce(stored, shown && found !== null ? found.ends.length : null, (count) => t(count === 0 ? "teams.view.linked.announceNone" : "teams.view.linked.announce", { count }), announce);
  return { shown, setShown, ends: shown && found !== null ? found.ends : NONE, available };
}
