import { useMemo } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { RoadmapProject } from "../api/roadmap";
import type { CrossTeamProposal } from "../api/scheduleProposals";
import { runTeamIds, type ProposedSpans } from "../utils/programsTree";
import { storedCheckState } from "../utils/savedProposal";
import { movesOf, useCrossTeamProposal } from "./useCrossTeamProposal";
import { useProposalFocus } from "./useProposalFocus";
import { useProposalLock } from "./useProposalLock";
import { useProposalRights } from "./useProposalRights";
import { ROADMAP_WRITE_KEY } from "./useRoadmapRanking";
import { MAX_RUN_TEAMS, useRunTeams } from "./useRunTeams";
import { useSavedRun } from "./useSavedRun";
import { useScheduleCheck } from "./useScheduleCheck";
import { useTickedProjects } from "./useTickedProjects";

/** The projects an open run moves that the page shows (`shown`) or does not. */
const runProjects = (run: CrossTeamProposal | null, shownIds: ReadonlySet<number>, shown: boolean) => (run?.projects ?? []).filter((project) => shownIds.has(project.projectId) === shown);

/**
 * The Roadmap overview's schedule proposal (1.33; Prioritization's too, 1.39): ONE cross-team run over the teams that work on the projects the page SHOWS (`runTeamIds`: the program pick
 * and the work stream narrowing, or Prioritization's filters; nothing narrowed = every team with a milestone), previewed for every login on the page's own timeline. The run is the project page's
 * and the old page's (`useCrossTeamProposal`); what this hook adds is the page's side of it:
 * - the rights (`useProposalRights`): only the teams the viewer may accept have ticks and an accept; a viewer with none previews (the check is never asked);
 * - the lock (`useProposalLock`): from the request until Discard the target windows are read-only (`guard` wraps the window write path, which then refuses out loud);
 * - the bars: `proposed` is the span each project that the TICKED moves move gets (`projects`: the run's `projects[]`, or the server's check for the ticked subset, `useTickedProjects`),
 *   `days` the dates the page's range must cover (the whole run's);
 * - Propose waits while a `?proposal=` record is still being read, and never fires by itself (the run and the accept share a per-user rate limit), so `propose` is only ever a click's: also
 *   while a window write runs it answers `false`.
 * `shown` is what the page shows (the overview: `shownProjects`; Prioritization: its visible rows), `teams` the document's teams, `narrowed` that anything is filtered out of the plan;
 * `unsettled` = the address names a work stream the view does not
 * narrow to yet (Propose waits: the team set would be the whole plan's). `saved: false` (Prioritization: no Save, no saved list) reads no `?proposal=` at all.
 * The team set starts as the page's (above) and the viewer may choose any other (`useRunTeams`, 1.38; `picker` is the props of `RunTeamsPicker`; `disabled` while a run is requested or open:
 * the section does not draw it then): `teamIds` is the set Propose asks over,
 * `tooMany` and `proposable` follow it, `outside` counts the projects a saved or chosen-set run moves beyond the shown ones, and the picker is not drawn while a run is requested or open
 * (its sections name the run's teams).
 * A saved proposal named by the address (`?proposal=<id>`, `useSavedRun`) opens in this same run: the bars, the table and the sections are the same.
 * Dependencies stay UNLOCKED while a run is open on purpose: an edit bumps the plan revision, so the accept is refused as stale and the page says so.
 */
export function useOverviewProposal({
  shown,
  teams,
  narrowed,
  unsettled,
  announce,
  saved: savedOpens,
}: {
  shown: readonly RoadmapProject[];
  teams: readonly { id: number }[];
  narrowed: boolean;
  unsettled: boolean;
  announce: (text: string) => void;
  saved: boolean;
}) {
  const { t } = useTranslation();
  const rights = useProposalRights();
  const flow = useCrossTeamProposal(announce, { acceptable: rights.acceptable });
  const lock = useProposalLock(flow, announce);
  const run = flow.proposal;
  const writing = useIsMutating({ mutationKey: ROADMAP_WRITE_KEY }) > 0;
  const busy = flow.requesting || flow.applying;
  // A saved proposal the address names (`?proposal=`) opens in this very run; its stored check describes its stored ticks, any other ticks are asked of the server.
  const savedRun = useSavedRun({ flow, ready: rights.ready, announce, enabled: savedOpens });
  const focus = useProposalFocus(run, busy);
  const { saved } = savedRun;
  const liveCheck = useScheduleCheck({
    teamIds: run?.teams.map((team) => team.teamId) ?? [],
    revision: run?.revision ?? 0,
    scopeHash: run?.scopeHash ?? "",
    moves: movesOf(run),
    selected: flow.selected,
    // A viewer who may accept nothing has no ticks to ask about; a saved run answers from its stored check until its ticks change.
    enabled: run !== null && flow.canAccept && (saved === null || saved.asking),
  });
  const check = saved !== null && !saved.asking ? storedCheckState(saved.record) : liveCheck;
  const pageTeamIds = runTeamIds(teams, shown, narrowed);
  const runTeams = useRunTeams(pageTeamIds);
  const teamIds = runTeams.ids;
  // The projects whose dates follow the TICKS (1.38, the server's own answer): the bars, the node spans and the "Projects whose dates would move" table (whose ROWS stay the run's).
  // The check answers for the ticked moves alone, so only a viewer who may tick EVERY move of the run gets it; anyone else (a manager of some of its teams) previews the whole run, as
  // before. A saved run not being asked live answers from its stored check (complete: Save needs every team), whoever views it; between two ticks the last answer stays.
  const ticksAll = run !== null && flow.tickable.size === movesOf(run).length;
  const { projects } = useTickedProjects(run, check, ticksAll || (saved !== null && !saved.asking));
  const proposed = useMemo<ProposedSpans>(() => new Map(projects.map((project) => [project.projectId, project.after])), [projects]);
  // The range covers the spans of the SHOWN projects only (a moved project outside the pick has no bar) and those of the WHOLE run, whatever is ticked (the range never moves under a tick).
  const shownIds = new Set(shown.map((project) => project.id));
  const days = runProjects(run, shownIds, true).flatMap((project) => [project.after.start, project.after.end]);
  // A run moves what it moved when it was computed (a saved one, or a chosen team set's): projects the current pick hides have no bar (the table lists them) - the page says how many.
  // The default run (the shown projects' own teams) stays silent, as in 1.37; a saved run and a chosen team set say it.
  const outside = saved === null && !runTeams.chosen ? 0 : runProjects(run, shownIds, false).length;
  const tooMany = teamIds.length > MAX_RUN_TEAMS;
  const proposable = rights.ready && !unsettled && teamIds.length > 0 && !tooMany && run === null && !busy && !writing && !savedRun.loading;
  return {
    flow,
    rights,
    lock,
    run,
    check,
    focus,
    /** The saved proposal whose run is on screen (`useSavedRun`), or `null`; the ticks and whether they are the viewer's to change follow it. */
    saved,
    /** The saved proposal's id the page opened, kept while Propose again's request runs (the list's mark). */
    openedId: savedRun.openedId,
    ticked: saved?.ticked ?? flow.selected,
    editable: saved?.editable ?? true,
    /** What a `?proposal=` address named that did not open, the way to dismiss it, and whether its record is still on its way. */
    notice: savedRun.notice,
    dismissNotice: savedRun.dismissNotice,
    opening: savedRun.loading,
    /** Close the run (Discard, or Close for a saved one): the parameter leaves the address too. */
    close: savedRun.close,
    teamIds,
    /** The viewer chose a team set other than the page's. */
    chosenTeams: runTeams.chosen,
    /** The props of the team picker (`RunTeamsPicker`): the set, its change, the page's own set, and `disabled` while a run is requested or open (the section draws no picker then). */
    picker: { value: teamIds, onChange: runTeams.set, defaultIds: pageTeamIds, disabled: run !== null || busy },
    /** The team set involves more teams than a run takes. */
    tooMany,
    /** Propose may be clicked now. */
    proposable,
    unsettled,
    /** A refused change's visible note (the page shows it with the window write's), or `null`. */
    refusal: lock.refused ? (lock.open !== null ? t("teams.proposal.readOnly") : t("project.busy")) : null,
    projects,
    proposed,
    days,
    /** How many projects the open run moves are outside the current pick (a saved run's or a chosen team set's; 0 for the default run). */
    outside,
    /** The page's write path behind the lock: while a proposal is requested or open a change is refused out loud (`lock.refuse`), else `commit` runs. */
    guard:
      <A extends unknown[]>(commit: (...args: A) => boolean) =>
      (...args: A): boolean =>
        lock.locked ? lock.refuse() : commit(...args),
    /** Ask for the run over the shown projects' teams (a click's, never automatic). */
    propose: (): boolean => proposable && flow.propose(teamIds),
  };
}

/** What the page and the section share of the overview's proposal. */
export type OverviewProposal = ReturnType<typeof useOverviewProposal>;
