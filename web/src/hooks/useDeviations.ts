import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getDeviations, type DeviationConnection, type DeviationFilter } from "../api/deviations";
import { DEVIATIONS_POLL_MS } from "../utils/syncRuns";
import { useBoundedPoll } from "./useBoundedPoll";

/**
 * The deviations queries live under the `["jira"]` prefix (a bind, an unlink, a refresh and the connection page's mutations refresh it) and
 * under NO plan prefix. Reading never touches a timeline view; the writes that change the Jira flags those views carry (a bind, an unlink, the
 * import, an acknowledgement) also re-read `["plan"]` and `["roadmap"]` (`refreshJiraAndTimelines`).
 */
const deviationsKey = (filter: DeviationFilter) => ["jira", "deviations", "view", filter] as const;

/** Names what is running: every connection whose newest run is running, by connection and run id (the bounded poll's latch key); null = nothing. */
function runningKey(connections: readonly DeviationConnection[] | undefined): string | null {
  const running = (connections ?? []).filter((connection) => connection.lastRun?.running).map((connection) => `${connection.id}:${connection.lastRun?.id}`);
  return running.length === 0 ? null : running.join(",");
}

/**
 * The Deviations page's document. It refetches when the window regains focus (the react-query default, stated) and, while the SERVER says a
 * run is running (`lastRun.running`), at the bounded poll's period - the response that first reports the run finished carries the new data, so
 * "after a run completes" needs no invalidation of anything else.
 */
export function useDeviations(filter: DeviationFilter) {
  const poll = useBoundedPoll(DEVIATIONS_POLL_MS);
  return useQuery({
    queryKey: deviationsKey(filter),
    queryFn: () => getDeviations(filter),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => poll(runningKey(query.state.data?.connections)),
  });
}
