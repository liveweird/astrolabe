import type { WeekLoad } from "../api/teams";
import type { LoadWeek } from "./timelineLoad";

/**
 * Per-pool load (2.0, `capacity-pools.md` "Load"), pure. The server lists a week's pools in one of two shapes: `poolId` (exactly ONE pool in play: the week's own
 * figures are that pool's) or `pools[]` (two or more); neither = none in play. Everything here reads both, so a screen never branches on the wire.
 */

/** The weeks as these helpers read them: the fields of the server's week row that carry the pools. */
type PooledWeek = Pick<WeekLoad, "load" | "capacity" | "overloaded" | "overloadMd" | "poolId" | "pools">;

/** One pool's week, normalised: `capacity` null exactly when the week's total is; `overloadMd` null unless the pool is over. */
export type PoolFigures = { poolId: number; load: number; capacity: number | null; overloaded: boolean; overloadMd: number | null };

/** A strip or table shows pool detail only while the page's data involves this many pools. */
const MIN_POOLS_FOR_DETAIL = 2;

/** The series the load strip draws: the week's total, or one pool by id. */
export type LoadSeries = "total" | number;

/** The pools in play in ONE week, as the server lists them (none, one, or each of `pools`). */
export function weekPools(week: PooledWeek): PoolFigures[] {
  if (week.pools !== undefined) return week.pools.map((pool) => ({ ...pool, overloadMd: pool.overloadMd ?? null }));
  if (week.poolId !== undefined) return [{ poolId: week.poolId, load: week.load, capacity: week.capacity, overloaded: week.overloaded, overloadMd: week.overloadMd }];
  return [];
}

/** The pool ids in play anywhere in `weeks`, ascending, each once. */
export function poolsInPlay(weeks: readonly PooledWeek[]): number[] {
  const ids = new Set<number>();
  for (const week of weeks) for (const pool of weekPools(week)) ids.add(pool.poolId);
  return [...ids].sort((a, b) => a - b);
}

/** Whether pool detail (the picker, the Pools column, a label on a move) is shown for these ids: the data involves two or more pools. */
export const involvesPools = (ids: readonly number[]): boolean => ids.length >= MIN_POOLS_FOR_DETAIL;

/** The distinct pools a proposal block's moves and unplaced rows name, ascending. */
export const poolsNamedBy = (rows: readonly { poolId: number }[]): number[] => [...new Set(rows.map((row) => row.poolId))].sort((a, b) => a - b);

/** The series to draw: the chosen pool while it is among `choices` (two or more pools in play), else the total (a stored choice never strands the strip on a pool this view lacks). */
export const effectiveSeries = (chosen: LoadSeries, choices: readonly number[]): LoadSeries => (chosen !== "total" && involvesPools(choices) && choices.includes(chosen) ? chosen : "total");

/** The ids of the pools over their share in a week; empty unless the week lists two or more (one pool IS the total, its verdict is `overloaded`). */
export const overPools = (week: Pick<WeekLoad, "pools">): number[] => (week.pools ?? []).filter((pool) => pool.overloaded).map((pool) => pool.poolId);

/**
 * A week as the strip draws it for one series. The total is the week itself, plus the pools over their share (`overPools`: the strip's mark). A pool is that
 * pool's figures against ITS capacity (the peak WIP and the Flow note stay the team's); a pool not in play that week has no load and, while the team has
 * capacity at all, a zero share.
 */
export function seriesWeek(week: WeekLoad, series: LoadSeries): LoadWeek {
  if (series === "total") return { ...week, overPools: overPools(week) };
  const own = weekPools(week).find((pool) => pool.poolId === series);
  const { load, capacity, overloaded, overloadMd } = own ?? { load: 0, capacity: week.capacity === null ? null : 0, overloaded: false, overloadMd: null };
  return { weekStart: week.weekStart, load, capacity, overloaded, overloadMd, maxWip: week.maxWip, wipExceeded: week.wipExceeded, flowCapacity: week.flowCapacity };
}
