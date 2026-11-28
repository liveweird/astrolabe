import type { TFunction } from "i18next";
import type { BaselineCapacityFigure } from "../api/baselines";

// The pool split a baseline froze (2.0, `capacity-pools.md` "Baselines"): the wire's `pools` on a capacity figure or range, names read server-side
// (a deleted pool keeps its name). ABSENT (or empty) = "not recorded" (a baseline taken before 2.0), never "all in one pool". Pure.

/** The wire's frozen split of one capacity period (`undefined` = not recorded). */
export type FrozenSplit = BaselineCapacityFigure["pools"];

const SEPARATOR = " · ";

/** Whether the baseline recorded a split for this period. */
const recorded = (pools: FrozenSplit): pools is NonNullable<FrozenSplit> => pools !== undefined && pools.length > 0;

/** True when the split is a real one: two or more pools. One pool at 100 % is what every team without a split has, so it is not shown. */
export const hasRealSplit = (pools: FrozenSplit): boolean => recorded(pools) && pools.length >= 2;

/** True when BOTH sides recorded a split and they differ by pool or percent (the only case the server lists as a change of its own). */
export function splitDiffers(a: FrozenSplit, b: FrozenSplit): boolean {
  if (!recorded(a) || !recorded(b)) return false;
  const key = (pools: NonNullable<FrozenSplit>) =>
    pools
      .map((pool) => `${pool.poolId}:${pool.percent}`)
      .sort()
      .join(",");
  return key(a) !== key(b);
}

/** The split in a line ("Delivery 70 % · Maintenance 30 %"), the wire's order. `null` = nothing to show: not recorded, or one pool at 100 % unless `always`. */
export function splitLine(pools: FrozenSplit, t: TFunction, always = false): string | null {
  if (!recorded(pools) || (!always && !hasRealSplit(pools))) return null;
  return pools.map((pool) => t("pools.share", { name: pool.name, percent: pool.percent })).join(SEPARATOR);
}

/** A change row whose figures agree in man-days and WIP limit and differ only in the split. */
export function splitOnlyChange(then: BaselineCapacityFigure | null, now: BaselineCapacityFigure | null): boolean {
  return then !== null && now !== null && then.mdPerWeek === now.mdPerWeek && then.wipLimit === now.wipLimit && splitDiffers(then.pools, now.pools);
}
