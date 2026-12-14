import { useRef, useState } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { isStaleRevision } from "../api/roadmap";
import { isStaleScope, type TeamScheduleBatchResponse } from "../api/teams";
import { refreshQueriesAfterMutation } from "../utils/queryRefresh";
import { saveErrorMessage, type SaveErrorKeys } from "../utils/saveError";
import { outcomeOf, outcomeSentence, type ProposalNote, type ProposalOutcome } from "../utils/scheduleProposal";

/** What the core reads of the two mutations its wrapper owns: the request (a computation) and the accept (the write). */
type Step = { isPending: boolean; isError: boolean; error: unknown; reset: () => void };

/** What a refused accept needs of its wrapper: its two sentences, the request to repeat and the cached reads to refresh. */
type Refusal = { rescoped: string; stale: string; again: () => void; refresh: QueryKey[] };

/**
 * The core of a schedule proposal's flow (the 1.24 checkup's extraction): the state and the steps the team page's own proposal (`useScheduleProposal`) and the
 * cross-team run (`useCrossTeamProposal`) share, so the two stay in step. A wrapper owns what differs: the two wire calls and their mutations, the write key and
 * what counts as busy, the words, which moves are ticked, and the page's own cache.
 */
export function useProposalCore<P>(announce: (text: string) => void) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [proposal, setProposal] = useState<P | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [note, setNote] = useState<ProposalNote | null>(null);
  const [noteDate, setNoteDate] = useState("");
  const [noteText, setNoteText] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ProposalOutcome | null>(null);
  const [stale, setStale] = useState(false);
  const [rescoped, setRescoped] = useState(false);
  // The ticks of the proposal a stale-scope refusal voided, until the fresh proposal that replaces it has taken them over.
  const keptTicks = useRef<ReadonlySet<number> | null>(null);

  const close = () => {
    setProposal(null);
    setSelected(new Set());
    // The ticked-subset checks (1.8) belong to the proposal that closes: drop them before a `["plan"]` refresh can re-ask an active one.
    queryClient.removeQueries({ queryKey: ["plan", "schedule-check"] });
  };

  /** A fresh start: the previous note, outcome and failures are about the last proposal. */
  const clear = (request: Step, apply: Step) => {
    setNote(null);
    setNoteText(null);
    setOutcome(null);
    setStale(false);
    setRescoped(false);
    request.reset();
    apply.reset();
  };

  return {
    proposal,
    selected,
    note,
    noteDate,
    noteText,
    outcome,
    stale,
    rescoped,
    setSelected,
    close,
    clear,
    /** Keep these ticks for the answer that is on its way (a stale scope's fresh proposal, a "propose again"). */
    keep: (ticks: ReadonlySet<number>) => {
      keptTicks.current = ticks;
    },
    /** The kept ticks, taken ONCE by the answer that arrived (`null` = an ordinary proposal). */
    takeKept: (): ReadonlySet<number> | null => {
      const kept = keptTicks.current;
      keptTicks.current = null;
      return kept;
    },
    /** The request failed: the kept ticks must not leak into the next proposal. */
    dropKept: () => {
      keptTicks.current = null;
    },
    /** An answer with nothing to show opens nothing and says why (`text`: the sentence of a note the wrapper words itself). */
    leaveNote: (found: ProposalNote, asOf: string, sentence: string, text: string | null = null) => {
      setNote(found);
      setNoteDate(asOf);
      setNoteText(text);
      announce(sentence);
    },
    /** Show a proposal as the preview with these ticks, saying nothing (a stored run). */
    show: (result: P, ticks: ReadonlySet<number>) => {
      setProposal(result);
      setSelected(ticks);
    },
    /** An answer opens the preview with these ticks; `kept` = it replaces a proposal whose ticks were kept, and the page says so. */
    opened: (result: P, ticks: ReadonlySet<number>, kept: boolean, sentence: string) => {
      setProposal(result);
      setSelected(ticks);
      setRescoped(kept);
      announce(sentence);
    },
    toggle: (milestoneId: number, tickable?: ReadonlySet<number>) =>
      setSelected((current) => {
        const next = new Set(current);
        if (!next.delete(milestoneId)) {
          if (tickable !== undefined && !tickable.has(milestoneId)) return current;
          next.add(milestoneId);
        }
        return next;
      }),
    /** An accept is about to be sent: the last one's outcome and refusals are over. */
    sending: () => {
      setOutcome(null);
      setStale(false);
      setRescoped(false);
    },
    /** The accept went through: `refresh` is re-read in the background, the outcome is said and kept, the preview closes. */
    accepted: (result: Pick<TeamScheduleBatchResponse, "accepted" | "skipped">, ...refresh: QueryKey[]) => {
      // Not awaited: the write is over, so the next change may go at once; the refetch brings the server's dates and figures.
      void refreshQueriesAfterMutation(queryClient, ...refresh);
      const done = outcomeOf(result);
      announce(outcomeSentence(done, t));
      setOutcome(done);
      close();
    },
    /**
     * The accept was refused. A stale scope (nothing was written): keep the ticks, close, say so and ask again at once. A stale revision: close, say so and
     * reload. Anything else stays inline (`errorOf`) with the preview open. The wrapper's `onError` RETURNS this promise: the accept reads as running until it settles.
     */
    refused: async (err: unknown, how: Refusal) => {
      if (isStaleScope(err)) {
        keptTicks.current = selected;
        close();
        announce(how.rescoped);
        how.again();
        // NOT awaited: onError settles the accept (`applying`) only when it returns, and the fresh preview must never be shown (or
        // handed the focus) while the accept still reads as running - the refetch finishes whenever it does.
        void refreshQueriesAfterMutation(queryClient, ...how.refresh);
        return;
      }
      if (!isStaleRevision(err)) return;
      close();
      setStale(true);
      announce(how.stale);
      await refreshQueriesAfterMutation(queryClient, ...how.refresh);
    },
    /** Close the preview without writing anything. Not while the accept runs. */
    discard: (request: Step, apply: Step): boolean => {
      if (apply.isPending) return false;
      close();
      clear(request, apply);
      return true;
    },
    /** The inline failure of the last propose or accept, in words, or `null` (a stale refusal is a note, not a failure). */
    errorOf: (request: Step, apply: Step, keys: SaveErrorKeys): string | null => {
      const failure = request.isError ? request.error : apply.isError && !isStaleRevision(apply.error) && !isStaleScope(apply.error) ? apply.error : null;
      return failure === null ? null : saveErrorMessage(failure, t, keys);
    },
  };
}
