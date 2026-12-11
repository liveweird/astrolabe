import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { ProjectView } from "../api/milestones";
import { ghostRows } from "../utils/projectDependencies";
import { useSwitchOnAnnounce } from "./useSwitchOnAnnounce";

/**
 * The project page's critical chain as rows (2.4.0): the chain comes with the view, so the toggle changes only what is drawn. Says, once per switch-on made in this mount, how many
 * dimmed rows the whole chain added to the neighbours the page always draws (`announce` is the page's one polite status region); nothing is said before the view is here.
 */
export function useProjectChain(view: ProjectView | undefined, shown: boolean, announce: (text: string) => void): void {
  const { t } = useTranslation();
  const added = useMemo(() => (shown && view !== undefined ? ghostRows(view, true).endpoints.length - ghostRows(view, false).endpoints.length : null), [shown, view]);
  useSwitchOnAnnounce(shown, added, (count) => t(count === 0 ? "project.critical.announceNone" : "project.critical.announce", { count }), announce);
}
