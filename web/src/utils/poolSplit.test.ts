import { describe, expect, test } from "vitest";
import { percentsInForce, percentsOfPeriod, sameSplit, splitIsValid, splitTotal, toShares } from "./poolSplit";

const period = (effectiveFrom: string, pools: { poolId: number; percent: number }[]) => ({ effectiveFrom, pools: pools.map((pool) => ({ ...pool, mdPerWeek: 0 })) });
const A = period("2027-01-04", [{ poolId: 1, percent: 100 }]);
const B = period("2027-03-01", [{ poolId: 1, percent: 75 }, { poolId: 2, percent: 25 }]);

describe("pool split helpers", () => {
  test("the total sums the fields (an empty one is 0 %); a field that is no number never gives 100", () => {
    expect(splitTotal({ 1: 60, 2: "40" })).toBe(100);
    expect(splitTotal({ 1: 60, 2: "" })).toBe(60);
    expect(splitTotal({ 1: 60, 2: "x" })).toBeNaN();
  });

  test("a split is valid when whole percents 0..100 add up to exactly 100", () => {
    expect(splitIsValid({ 1: 100, 2: 0 })).toBe(true);
    expect(splitIsValid({ 1: 99, 2: 0 })).toBe(false);
    expect(splitIsValid({ 1: 50.5, 2: 49.5 })).toBe(false);
    expect(splitIsValid({ 1: 120, 2: -20 })).toBe(false);
  });

  test("a period's split is read over the active pools: a pool it lacks is 0 %, a pool no longer active is left out", () => {
    expect(percentsOfPeriod(B, [2, 1, 3])).toEqual({ 1: 75, 2: 25, 3: 0 });
    expect(percentsOfPeriod(B, [1])).toEqual({ 1: 75 });
  });

  test("a new period starts from the latest period strictly before its date, else the whole to the default pool", () => {
    const active = [1, 2];
    expect(percentsInForce([A, B], "2027-03-02", active, 1)).toEqual({ 1: 75, 2: 25 });
    expect(percentsInForce([A, B], "2027-03-01", active, 1)).toEqual({ 1: 100, 2: 0 });
    expect(percentsInForce([B, A], "2027-02-01", active, 1)).toEqual({ 1: 100, 2: 0 });
    expect(percentsInForce([A, B], "2027-01-04", active, 2)).toEqual({ 1: 0, 2: 100 });
    expect(percentsInForce([], "2027-01-04", active, 1)).toEqual({ 1: 100, 2: 0 });
  });

  test("a period starting on the very date is not before it: alone, it leaves the whole to the default pool", () => {
    expect(percentsInForce([B], "2027-03-01", [1, 2], 1)).toEqual({ 1: 100, 2: 0 });
    expect(percentsInForce([B], "2027-03-02", [1, 2], 1)).toEqual({ 1: 75, 2: 25 });
  });

  test("without a date the team's latest period is the starting point", () => {
    expect(percentsInForce([A, B], null, [1, 2], 1)).toEqual({ 1: 75, 2: 25 });
    expect(percentsInForce([A, B], "", [1, 2], 1)).toEqual({ 1: 75, 2: 25 });
  });

  test("the wire list names only the pools with a share, by pool id; sameSplit treats a missing pool as 0 %", () => {
    expect(toShares({ 2: "25", 1: 75, 3: 0, 4: "" })).toEqual([{ poolId: 1, percent: 75 }, { poolId: 2, percent: 25 }]);
    expect(sameSplit({ 1: 100 }, { 1: "100", 2: 0 })).toBe(true);
    expect(sameSplit({ 1: 100 }, { 1: 75, 2: 25 })).toBe(false);
  });
});
