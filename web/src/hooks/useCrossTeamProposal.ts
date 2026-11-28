import { useMemo, useRef, useState } from "react";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { SAVED_PROPOSALS_KEY } from "../api/savedProposals";
import { acceptCrossTeamSchedule, proposeCrossTeamSchedule, type CrossTeamProposal } from "../api/scheduleProposals";
import { isStaleRevision } from "../api/roadmap";
import { isStaleScope, type ScheduleProposalMove, type TeamScheduleBatchResponse } from "../api/teams";
import { localIsoDate } from "../utils/isoDate";
import { acceptTeamIdsOf, tickableMoveIds } from "../utils/planProposal";
import { refreshQueriesAfterMutation } from "../utils/queryRefresh";
import { saveErrorMessage } from "../utils/saveError";
import { acceptItems, noteOf, outcomeOf, outcomeSentence, type ProposalNote, type ProposalOutcome, type ProposalWords } from "../utils/scheduleProposal";
import { useRefusal } from "./useRefusal";

const ERROR_KEYS = {
  forbidden: "scheduleProposals.forbidden",
  notFound: "scheduleProposals.gone",
  invalid: "scheduleProposals.invalid",
  failedStatus: "common.error.actionFailedStatus",
  failed: "common.error.actionFailed",
} as const;

/** The write key of the page's one write, the accept (a propose is a computation). */
const ACCEPT_KEY = ["schedule-proposals", "accept"] as const;

type AcceptVariables = { expectedRevision: number; scopeHash: string; teamIds: number[]; acceptTeamIds?: number[]; items: ReturnType<typeof acceptItems> };

/** What a host beside the plan tells the hook about the viewer and the slice of the run it shows (all optional: absent = the pages that only offer a run to its managers). */
export type CrossTeamProposalOptions = {
  /** The ids of the teams whose moves the viewer may accept (`useProposalRights`): only their moves are tickable, and the accept names exactly the teams of the ticked ones (`acceptTeamIds`). */
  acceptable?: ReadonlySet<number>;
  /** Only this project's moves are offered (tickable, ticked, selected all/none): the project page's slice. */
  projectId?: number;
  /** Which of the tickable moves start ticked on a fresh run (default: all of them); a kept selection after a stale scope wins. */
  initialTicks?: (move: ScheduleProposalMove) => boolean;
  /**
   * Called with the answer and the accepted items right after a successful accept, BEFORE the refresh: a host that keeps a cached view (the team page) patches it here, as the team page's
   * own accept does.
   */
  onAccepted?: (result: TeamScheduleBatchResponse, items: AcceptVariables["items"]) => void;
};

/** Every move of every team of a run, in placement order (milestone ids are global, so one selection covers all the sections). */
export const movesOf = (run: Pick<CrossTeamProposal, "teams"> | null) => run?.teams.flatMap((team) => team.moves) ?? [];

/**
 * The cross-team schedule proposal (1.8): the team page's `useScheduleProposal` state machine over a RUN of several teams.
 *
 * `propose(teamIds)` asks the server for ONE proposal over the listed teams for the viewer's local calendar day (a computation: nothing is
 * written or stored). A run with something to show OPENS (`proposal`, every move of every team ticked); one with no move anywhere opens
 * nothing and says why in `note` (the same two notes as the team page's). The run is page state: the server's per-milestone staleness
 * rule and the run's `scopeHash` are the safety net. `toggle`, `selectAll(teamId)` and `selectNone(teamId)` change the ONE selection
 * (a team's buttons act on that team's moves), `discard()` closes the preview (not while the accept runs), `dismiss()` clears the notes.
 *
 * `accept()` sends the ticked moves of ALL teams with the run's `revision`, `scopeHash` and team set as ONE request
 * (`POST /schedule-proposals/accept`): one plan write, one revision bump. An accept while one is running (or a proposal is on its way) is
 * refused out loud (`refused`, `project.busy` announced; it answers `false`). On success the plan's cached views are refreshed (no cache
 * patch: the page holds no view), the preview closes and `outcome` says what came of it (written and skipped with the server's reasons;
 * no toast: the visible note and the polite sentence carry it). A whole-request stale-revision 409 closes the preview (`stale`); a
 * `stale-scope` 409 (the run teams' plan changed, nothing was written) closes it and asks the SAME teams again at once, keeping the ticks
 * of the moves that still exist (`rescoped` says so); any other failure stays inline in `error` (already words) with the preview open.
 * Every taken step is said through `announce`, the page's polite status region.
 *
 * `options.onAccepted(result, items)` (1.38) lets a host that holds a cached view (the team page) put the accepted dates into it before the refresh.
 *
 * With `options` (1.33) the viewer is not necessarily a manager of the run's teams: only the moves of `acceptable` teams (and of `projectId`) are
 * TICKABLE, the default ticks are those, select all/none and the "n of N selected" speak of them, `canAccept` says whether there is anything to
 * accept, and the accept body names the teams of the ticked moves (`acceptTeamIds`; without `acceptable` it is the run's `teamIds`, as before).
 *
 * Saved proposals (1.26): `open(run, ticked)` takes a run the SERVER stored as the open one (no request: the accept's own `revision`/`scopeHash`
 * checks stay the guard), and `proposeAgain(teamIds, ticks)` closes the open run and asks for the same teams again, keeping the ticks of the
 * moves that still exist (the stale-scope path's own mechanism). An accept refreshes the saved list too: what it read is now `CHANGED`.
 */
export function useCrossTeamProposal(announce: (text: string) => void, options: CrossTeamProposalOptions = {}) {
  const { acceptable, projectId, initialTicks, onAccepted } = options;
  // With rights or a slice given, the run's moves are not all the viewer's: the counts and the accept speak of the tickable ones.
  const restricted = acceptable !== undefined || projectId !== undefined;
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [proposal, setProposal] = useState<CrossTeamProposal | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [note, setNote] = useState<ProposalNote | null>(null);
  const [noteDate, setNoteDate] = useState("");
  const [outcome, setOutcome] = useState<ProposalOutcome | null>(null);
  const [stale, setStale] = useState(false);
  const [rescoped, setRescoped] = useState(false);
  // The ticks of the run a stale-scope refusal voided, until the fresh run that replaces it has taken them over.
  const keptTicks = useRef<ReadonlySet<number> | null>(null);
  // Whether the fresh run that takes those ticks over says "the plan changed" (an accept's stale scope, a refused save) or nothing (a saved run asked for again).
  const sayRescoped = useRef(true);
  // Set the moment an accept is sent and cleared when it settles: a second accept in the SAME tick (a double click) sees it before React has re-rendered `writing`.
  const inFlight = useRef(false);
  // The notes this page words itself: they speak of the chosen teams, not of one team and not of a schedule to reload.
  const words: ProposalWords = {
    noCapacity: (date) => t("scheduleProposals.noCapacity", { date }),
    stale: t("scheduleProposals.stale"),
    rescoped: t("scheduleProposals.rescoped"),
  };

  const close = () => {
    setProposal(null);
    setSelected(new Set());
    // The ticked-subset checks belong to the run that closes: drop them before a `["plan"]` refresh can re-ask an active one.
    queryClient.removeQueries({ queryKey: ["plan", "schedule-check"] });
  };

  const request = useMutation({
    mutationFn: (teamIds: number[]) => proposeCrossTeamSchedule({ asOf: localIsoDate(), teamIds }),
    onSuccess: (result) => {
      const kept = keptTicks.current;
      keptTicks.current = null;
      const found = noteOf({ moves: movesOf(result), unchanged: result.teams.flatMap((team) => team.unchanged), unplaced: result.teams.flatMap((team) => team.unplaced) });
      if (found !== null) {
        setNote(found);
        setNoteDate(result.asOf);
        announce(found === "nothing" ? t("teams.proposal.nothing") : words.noCapacity(result.asOf));
        return;
      }
      const moves = movesOf(result);
      const tickableNow = tickableMoveIds(result, acceptable, projectId);
      setProposal(result);
      setSelected(new Set(moves.filter((move) => tickableNow.has(move.milestoneId) && (kept === null ? (initialTicks?.(move) ?? true) : kept.has(move.milestoneId))).map((move) => move.milestoneId)));
      setRescoped(kept !== null && sayRescoped.current);
      // ONE sentence: two announcements in one batch would keep only the last. A run that did not settle says so after the ready sentence.
      // A pure preview (nothing the viewer may tick) announces the moves it shows, not "0 moves".
      const ready = t("teams.proposal.ready", { count: restricted && tickableNow.size > 0 ? tickableNow.size : moves.length });
      announce(result.settled ? ready : `${ready}. ${t("scheduleProposals.facts.unsettled", { count: result.passes })}`);
    },
    onError: () => {
      keptTicks.current = null;
    },
  });

  const apply = useMutation({
    mutationKey: ACCEPT_KEY,
    mutationFn: (body: AcceptVariables) => acceptCrossTeamSchedule(body),
    onSettled: () => {
      inFlight.current = false;
    },
    onSuccess: (result, { items }) => {
      onAccepted?.(result, items);
      // Not awaited: the write is over, so the next change may go at once; every team view and timeline carries these dates.
      void refreshQueriesAfterMutation(queryClient, ["plan"], ["roadmap"], [...SAVED_PROPOSALS_KEY]);
      const done = outcomeOf(result);
      announce(outcomeSentence(done, t));
      setOutcome(done);
      close();
    },
    onError: async (err, { teamIds }) => {
      if (isStaleScope(err)) {
        // The run teams' plan moved on under the proposal and nothing was written: ask again at once (a fresh asOf) and keep the ticks.
        keptTicks.current = selected;
        sayRescoped.current = true;
        close();
        announce(words.rescoped);
        request.mutate(teamIds);
        // NOT awaited: onError settles the accept (`applying`) only when it returns, and the fresh preview must never be shown (or
        // handed the focus) while the accept still reads as running.
        void refreshQueriesAfterMutation(queryClient, ["plan"], [...SAVED_PROPOSALS_KEY]);
        return;
      }
      if (!isStaleRevision(err)) return;
      close();
      setStale(true);
      announce(words.stale);
      await refreshQueriesAfterMutation(queryClient, ["plan"], [...SAVED_PROPOSALS_KEY]);
    },
  });
  const writing = useIsMutating({ mutationKey: ACCEPT_KEY }) > 0;
  // An accept refused because one was still running: shown and announced until that write is over.
  const [refused, setRefused] = useRefusal(writing || request.isPending);

  /** A fresh start: the previous note, outcome and failures are about the last run. */
  const clearMessages = () => {
    setNote(null);
    setOutcome(null);
    setStale(false);
    setRescoped(false);
    request.reset();
    apply.reset();
  };

  const moves = movesOf(proposal);
  // Memoized: a host derives what it draws from it, and a new set on every render would make every such derivation new too.
  const tickable = useMemo(() => tickableMoveIds(proposal, acceptable, projectId), [proposal, acceptable, projectId]);
  const say = (count: number) => announce(t("teams.proposal.selectedOf", { selected: count, total: tickable.size }));
  const idsOf = (teamId: number) => proposal?.teams.find((team) => team.teamId === teamId)?.moves.map((move) => move.milestoneId).filter((id) => tickable.has(id)) ?? [];

  const failure = request.isError
    ? request.error
    : apply.isError && !isStaleRevision(apply.error) && !isStaleScope(apply.error)
      ? apply.error
      : null;

  return {
    /** The open run (a preview), or `null`. */
    proposal,
    /** The milestone ids whose move is ticked, over every team. */
    selected,
    /** A run that opened nothing: the page says why in a note (`noteDate` is the request's `asOf`). */
    note,
    noteDate,
    /** What the last accept came to, until the next action. */
    outcome,
    /** The last accept was refused as a whole (the plan is from before the run): the preview closed. */
    stale,
    /** The last accept was refused because the run teams' plan changed since the run: the open preview is the fresh one, ticks kept. */
    rescoped,
    /** The run words its notes through `words`; only the per-team proposal has a `noShare` sentence. */
    noteText: null,
    /** The sentences this page words itself for the notes (`ProposalNotes`). */
    words,
    /** The inline failure of the last propose or accept (already words), or `null`. */
    error: failure === null ? null : saveErrorMessage(failure, t, ERROR_KEYS),
    requesting: request.isPending,
    applying: apply.isPending,
    /** Ask the server for a run over `teamIds`. Answers whether the request was sent (not while a run is open or being asked for or accepted). */
    propose: (teamIds: number[]): boolean => {
      if (proposal !== null || writing || request.isPending || teamIds.length === 0) return false;
      clearMessages();
      request.mutate(teamIds);
      return true;
    },
    /** Open a stored run with its ticks as the preview (no request). Not while one is open or a write runs. */
    open: (run: CrossTeamProposal, ticked: ReadonlySet<number>): boolean => {
      if (proposal !== null || writing || request.isPending) return false;
      const mine = tickableMoveIds(run, acceptable, projectId);
      setProposal(run);
      setSelected(new Set(restricted ? [...ticked].filter((id) => mine.has(id)) : ticked));
      return true;
    },
    /** Close the open run (if any) and ask for the same `teamIds` again at once, keeping `ticks` for the moves that still exist; `rescoped` false = no "the plan changed" note. */
    proposeAgain: (teamIds: number[], ticks: ReadonlySet<number>, rescoped = true): boolean => {
      if (writing || request.isPending || teamIds.length === 0) return false;
      clearMessages();
      close();
      keptTicks.current = ticks;
      sayRescoped.current = rescoped;
      request.mutate(teamIds);
      return true;
    },
    /** The milestone ids the viewer may tick (a move of an acceptable team, of the project slice). */
    tickable,
    /** Whether the run holds anything the viewer may accept; false = a preview only (no Accept, no check to ask). */
    canAccept: tickable.size > 0,
    toggle: (milestoneId: number) =>
      setSelected((current) => {
        const next = new Set(current);
        if (!next.delete(milestoneId)) {
          if (!tickable.has(milestoneId)) return current;
          next.add(milestoneId);
        }
        return next;
      }),
    /** Tick every move of ONE team (the others keep their ticks). */
    selectAll: (teamId: number) => {
      const next = new Set([...selected, ...idsOf(teamId)]);
      setSelected(next);
      say(next.size);
    },
    /** Untick every move of ONE team. */
    selectNone: (teamId: number) => {
      const drop = new Set(idsOf(teamId));
      const next = new Set([...selected].filter((id) => !drop.has(id)));
      setSelected(next);
      say(next.size);
    },
    /** Close the preview without writing anything. Not while the accept runs. */
    discard: (): boolean => {
      if (apply.isPending) return false;
      close();
      clearMessages();
      return true;
    },
    /** Dismiss the note, the outcome and the stale notice. */
    dismiss: clearMessages,
    /** An accept was refused while one was running (the page shows the "try again" note until that write is over). */
    refused,
    /** Send the ticked moves of all teams as one request. Answers whether it was sent (not at zero ticked; refused out loud while a write runs). */
    accept: (): boolean => {
      if (proposal === null || selected.size === 0) return false;
      // Rights may have shrunk since the ticks were set (the list refetches): only what is still tickable goes out.
      const ticked = restricted ? new Set([...selected].filter((id) => tickable.has(id))) : selected;
      if (ticked.size === 0) return false;
      if (inFlight.current || writing || request.isPending) {
        setRefused(true);
        announce(t("project.busy"));
        return false;
      }
      setOutcome(null);
      setStale(false);
      setRescoped(false);
      inFlight.current = true;
      apply.mutate({
        expectedRevision: proposal.revision,
        scopeHash: proposal.scopeHash,
        teamIds: proposal.teams.map((team) => team.teamId),
        ...(acceptable === undefined ? {} : { acceptTeamIds: acceptTeamIdsOf(proposal, ticked) }),
        items: acceptItems({ moves }, ticked),
      });
      return true;
    },
  };
}
