import { useIsMutating, useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { proposeTeamSchedule, scheduleTeamMilestones, type ScheduleProposal, type TeamView } from "../api/teams";
import { localIsoDate } from "../utils/isoDate";
import { acceptItems, noteOf, poolsWithoutShare, type SharePeriod } from "../utils/scheduleProposal";
import { applyAcceptedBatch } from "../utils/teamViewUpdate";
import { useProposalCore } from "./useProposalCore";
import { useRefusal } from "./useRefusal";
import { teamViewKey, teamWriteKey } from "./useTeamSchedule";

/** What the "no share" note reads: the team's periods (with their splits) and a pool's name by id. */
export type ShareContext = { periods: readonly SharePeriod[]; poolName: (poolId: number) => string };

const PROPOSE_ERROR_KEYS = {
  forbidden: "teams.proposal.forbidden",
  notFound: "teams.proposal.gone",
  invalid: "teams.proposal.invalid",
  failedStatus: "common.error.actionFailedStatus",
  failed: "common.error.actionFailed",
} as const;

/** `key` is the cache entry the accept was made on (captured at accept time): the answer goes there and nowhere else. */
type AcceptVariables = { expectedRevision: number; scopeHash: string; items: ReturnType<typeof acceptItems>; key: QueryKey };

/**
 * The team page's schedule proposal (the third write path of the page, v0.8). The state and the steps it shares with the cross-team run are `useProposalCore`'s; this
 * hook keeps the per-team route, the page's write key (and what counts as busy on it), its words, and the cached view it patches.
 *
 * `propose()` asks the server for a proposal for the viewer's local calendar day (`asOf`; a computation, nothing is written or stored).
 * A proposal with something to show OPENS (`proposal`, every move selected). One without opens nothing and says why in `note`:
 * "nothing to propose", or "no capacity after {{noteDate}}" (the request's own `asOf`: add a capacity period first). The proposal is
 * page state, not the query cache: a refetch of the view under it (another tab's write) does not discard it, and the server's
 * per-milestone staleness rule is the safety net. `toggle`/`selectAll`/`selectNone` change the selection, `discard()` closes the preview
 * (not while an accept runs), `dismiss()` clears the note, the outcome and the failures.
 *
 * `accept()` sends the SELECTED moves with the proposal's `revision` as ONE batch (`POST /teams/{id}/milestone-schedules`) on the
 * page's `teamWriteKey`, so it is one write among the page's others: a drag, a Move or a Reset while it runs is refused out loud by
 * their own paths, and an accept while any write runs is refused out loud too (`refused`, `project.busy` announced; it answers
 * `false`). It cancels the in-flight `["plan"]` reads first, as every optimistic write does. On success, BEFORE the preview closes, the
 * accepted milestones take their proposed dates in the cached team view and the view adopts the revision the batch answered (a skipped
 * one keeps its old dates), then `["plan"]` is refreshed in the background for the server's derived figures; it leaves the `outcome`
 * (no toast: the page's visible outcome note and the polite sentence carry it, so a toast would be a third reading) (written count, skipped with the server's reasons). A whole-batch stale
 * 409 closes the preview
 * (`stale`) and reloads; any other failure stays inline in `error` (already mapped to words) with the preview open. Every taken step is
 * said in the page's live region (`announce`).
 *
 * The accepted dates and the answered revision go into the entry the accept was made on (`baseline`, the page's pick, captured at accept time)
 * and into no other: a sibling entry (visited earlier) still holds the OLD dates, so the refresh removes the inactive ones (`refreshQueriesAfterMutation`) and
 * they load again when they are shown. `loading` (the shown view is
 * the previous pick's copy while the new one loads) refuses an accept like one made during a write. `chain` (1.27, the Critical path toggle) is the other
 * half of that entry's key and is captured with it: the accepted dates never land in the other document's entry.
 *
 * The batch carries the proposal's `scopeHash`. When the TEAM's plan changed since the proposal (a 409 `stale-scope`: nothing was
 * written) the preview closes and a fresh proposal is requested at once, for a fresh `asOf`; the new preview keeps the ticks of the
 * milestones that were ticked and still move, and `rescoped` says so until the next action. A fresh proposal with nothing to show
 * opens nothing and leaves its usual `note`.
 */
export function useScheduleProposal(
  teamId: number,
  announce: (text: string) => void,
  loading: boolean,
  baseline: number | null,
  chain = false,
  shares?: ShareContext,
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const core = useProposalCore<ScheduleProposal>(announce);
  const { proposal, selected } = core;

  const request = useMutation({
    mutationFn: () => proposeTeamSchedule(teamId, localIsoDate()),
    onSuccess: (result) => {
      const kept = core.takeKept();
      const found = noteOf(result);
      if (found !== null) {
        // No capacity because the split gives the milestones' pool no share (the team itself has capacity): say that, not "add a period".
        const lacking = found === "noCapacity" && shares ? poolsWithoutShare(result.unplaced, shares.periods, result.asOf) : [];
        const text = lacking.length > 0 && shares
          ? t("teams.proposal.noShare", { count: lacking.length, pools: lacking.map(shares.poolName).join(", "), date: result.asOf })
          : null;
        const sentence = text ?? (found === "nothing" ? t("teams.proposal.nothing") : t("teams.proposal.noCapacity", { date: result.asOf }));
        core.leaveNote(text === null ? found : "noShare", result.asOf, sentence, text);
        return;
      }
      const ticks = new Set(result.moves.map((move) => move.milestoneId).filter((id) => kept === null || kept.has(id)));
      core.opened(result, ticks, kept !== null, t("teams.proposal.ready", { count: result.moves.length }));
    },
    onError: core.dropKept,
  });

  const apply = useMutation({
    mutationKey: teamWriteKey(teamId),
    mutationFn: ({ expectedRevision, scopeHash, items }: AcceptVariables) =>
      scheduleTeamMilestones(teamId, { expectedRevision, items, scopeHash }),
    onSuccess: (result, { items, key }) => {
      // The accepted milestones take their proposed dates in the entry the accept was made on at once (a skipped one keeps its old dates) and
      // that entry adopts the answered revision, so the page is right before the background refetch brings the server's derived figures.
      // A sibling entry is never written (its old dates must not take the new revision): the refresh below removes the inactive ones instead.
      queryClient.setQueryData<TeamView>(key, (current) => current && applyAcceptedBatch(current, result, items));
      core.accepted(result, ["plan"]);
    },
    // A stale scope: the team's plan moved on under the proposal and nothing was written, so the core asks again at once (a fresh asOf) and keeps the ticks.
    onError: (err) => core.refused(err, { rescoped: t("teams.proposal.rescoped"), stale: t("teams.proposal.stale"), again: () => request.mutate(), refresh: [["plan"]] }),
  });
  const busy = useIsMutating({ mutationKey: teamWriteKey(teamId) }) > 0;
  // An accept refused because a write of this page was still running: shown and announced until that write is over.
  const [refused, setRefused] = useRefusal(busy || loading);

  /** A fresh start: the previous note, outcome and failures are about the last proposal. */
  const clearMessages = () => core.clear(request, apply);

  const idsOfMoves = proposal?.moves.map((move) => move.milestoneId) ?? [];
  const total = idsOfMoves.length;
  const say = (count: number) => announce(t("teams.proposal.selectedOf", { selected: count, total }));

  return {
    /** The open proposal (a preview), or `null`. */
    proposal,
    /** The milestone ids whose move is ticked. */
    selected,
    /** A proposal that opened nothing: the page says why in a note (`noteDate` is the request's `asOf`: "no capacity after {{date}}"). */
    note: core.note,
    noteDate: core.noteDate,
    /** The sentence of a `noShare` note, already translated; `null` for the other notes. */
    noteText: core.noteText,
    /** What the last accept came to, until the next action. */
    outcome: core.outcome,
    /** The last accept was refused as a whole (the plan is from before the proposal): the preview closed and the view reloaded. */
    stale: core.stale,
    /** The last accept was refused because the team's plan changed since the proposal: the open preview is the fresh one, ticks kept. */
    rescoped: core.rescoped,
    /** The inline failure of the last propose or accept (already words), or `null`. */
    error: core.errorOf(request, apply, PROPOSE_ERROR_KEYS),
    requesting: request.isPending,
    applying: apply.isPending,
    /** Ask the server for a proposal. Answers whether the request was sent (not while a proposal is open or a write is running). */
    propose: (): boolean => {
      if (proposal !== null || busy || request.isPending) return false;
      clearMessages();
      request.mutate();
      return true;
    },
    toggle: (milestoneId: number) => core.toggle(milestoneId),
    selectAll: () => {
      core.setSelected(new Set(idsOfMoves));
      say(total);
    },
    selectNone: () => {
      core.setSelected(new Set());
      say(0);
    },
    /** Close the preview without writing anything. Not while the accept runs. */
    discard: (): boolean => core.discard(request, apply),
    /** Dismiss the note, the outcome and the stale notice. */
    dismiss: clearMessages,
    /** An accept was refused while a write of the page was running (the page shows the "try again" note until that write is over). */
    refused,
    /** Send the selected moves as one batch. Answers whether it was sent (not at zero selected; refused out loud while a write runs). */
    accept: (): boolean => {
      if (proposal === null || selected.size === 0) return false;
      if (busy || loading) {
        setRefused(true);
        announce(t("project.busy"));
        return false;
      }
      // Every `["plan"]` fetch, not just this view: the cache write on success must not be overwritten by a read that began before it.
      void queryClient.cancelQueries({ queryKey: ["plan"] });
      core.sending();
      apply.mutate({ expectedRevision: proposal.revision, scopeHash: proposal.scopeHash, items: acceptItems(proposal, selected), key: teamViewKey(teamId, baseline, chain) });
      return true;
    },
  };
}
