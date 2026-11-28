import { useQuery } from "@tanstack/react-query";
import { listEveryTeam, type TeamListItem } from "../api/teams";
import type { TeamColour } from "../utils/teamColours";

/** One name, id and colour per team: all a filter select, a swatch and the colour editor need. */
export type TeamOption = { id: number; name: string; colour: TeamColour };

/** Stable between renders while the read has not answered. */
const NONE: readonly TeamListItem[] = [];

/**
 * EVERY team by name for the filter selects (Milestones, Dependencies, Deviations), as ONE cached query under `["teams","options"]` - the prefix every
 * team write refreshes (Lettuce's `useAllUsers` shape: one key, one shape under it, so no picker hides the people past one page of 100).
 * `settled` is true once a read has succeeded (a failed re-read keeps the last copy): a select says "Team 12" for an id the list lacks only then,
 * never while the list is on its way or failed - nothing is said about a team from data that has not arrived.
 * `failed` is true while the read has failed and nothing was ever read (a field that holds a team id then stops waiting and says "Team 12"); `error` is that failure.
 * `enabled: false` (a page whose reader never needs the teams) makes no read at all: no teams, never settled, never failed. Every row is the list's whole item
 * (a `TeamOption` is the part a select needs), so a page that lists the teams a person manages reads `managerPersonId` off the same cached read.
 */
export function useTeamOptions({ enabled = true }: { enabled?: boolean } = {}): { teams: readonly TeamListItem[]; settled: boolean; failed: boolean; error: Error | null } {
  const query = useQuery({ queryKey: ["teams", "options"], queryFn: listEveryTeam, enabled });
  // A disabled hook is empty even when the shared key holds a copy another page read: its reader never looks at the teams.
  if (!enabled) return { teams: NONE, settled: false, failed: false, error: null };
  const { data, isError, error } = query;
  return { teams: data ?? NONE, settled: data !== undefined, failed: isError && data === undefined, error };
}
