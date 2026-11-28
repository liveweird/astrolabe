import type { CapacityPeriod, CapacityPoolShare } from "../api/teams";

// A capacity period's split between the pools, as the editors hold it (server rules: teams/CapacityPoolSplit.kt): whole percents 0..100, one per
// pool, adding up to exactly 100; a pool with 0 % is left out of the wire list.

/** Pool id → the percent field's value: a number, or a string while the field is empty or half-typed (Mantine's `NumberInput`). */
export type Percents = Readonly<Record<number, number | string>>;

const WHOLE = 100;

/** One field's percent: empty is 0 %, anything that is no number is `NaN` (never a valid split). */
function percentOf(value: number | string | undefined): number {
  if (value === undefined || value === "") return 0;
  return typeof value === "number" ? value : Number(value);
}

/** The fields' sum (a field that is no number counts as `NaN`, so the total never equals 100). */
export function splitTotal(percents: Percents): number {
  return Object.values(percents).reduce<number>((sum, value) => sum + percentOf(value), 0);
}

/** True when every field is a whole percent 0..100 and they add up to exactly 100. */
export function splitIsValid(percents: Percents): boolean {
  const values = Object.values(percents).map(percentOf);
  return values.every((value) => Number.isInteger(value) && value >= 0 && value <= WHOLE) && values.reduce((sum, value) => sum + value, 0) === WHOLE;
}

/** A period's stored split over the given (active) pools: the pools it does not name are at 0 %, a pool that is no longer active is left out. */
export function percentsOfPeriod(period: Pick<CapacityPeriod, "pools">, activeIds: readonly number[]): Percents {
  const shares = new Map(period.pools.map((pool) => [pool.poolId, pool.percent]));
  return Object.fromEntries(activeIds.map((id) => [id, shares.get(id) ?? 0]));
}

/**
 * The split a NEW period starts from, as the server inherits it (`splitBefore`): the one of the latest period of the team starting strictly before
 * `date`, else the whole to the default pool. No usable date yet: the team's latest period (a new period most often comes after them all).
 */
export function percentsInForce(
  periods: readonly Pick<CapacityPeriod, "effectiveFrom" | "pools">[],
  date: string | null,
  activeIds: readonly number[],
  defaultId: number | null,
): Percents {
  const before = periods.filter((period) => date === null || date === "" || period.effectiveFrom < date);
  const latest = before.reduce<(typeof before)[number] | undefined>((best, period) => (best === undefined || period.effectiveFrom > best.effectiveFrom ? period : best), undefined);
  if (latest !== undefined) return percentsOfPeriod(latest, activeIds);
  return Object.fromEntries(activeIds.map((id) => [id, id === defaultId ? WHOLE : 0]));
}

/** The wire list: the pools with a share, by pool id. */
export function toShares(percents: Percents): CapacityPoolShare[] {
  return Object.entries(percents)
    .map(([id, value]) => ({ poolId: Number(id), percent: percentOf(value) }))
    .filter((share) => share.percent > 0)
    .sort((a, b) => a.poolId - b.poolId);
}

/** True when both hold the same percents (a missing pool is 0 %). */
export function sameSplit(a: Percents, b: Percents): boolean {
  const ids = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...ids].every((id) => percentOf(a[Number(id)]) === percentOf(b[Number(id)]));
}
