import { describe, expect, test } from "vitest";
import type { WeekLoad } from "../api/teams";
import { effectiveSeries, involvesPools, overPools, poolsInPlay, poolsNamedBy, seriesWeek, weekPools } from "./poolLoad";

const week = (over: Partial<WeekLoad> = {}): WeekLoad => ({ weekStart: "2027-02-01", load: 14, capacity: 14, overloaded: false, overloadMd: null, maxWip: 2, wipExceeded: false, ...over });

/** Two pools in play: the total is within its capacity, B is over its share. */
const TWO = week({
  poolOverloaded: true,
  pools: [
    { poolId: 3, load: 8, capacity: 7, overloaded: true, overloadMd: 1 },
    { poolId: 1, load: 6, capacity: 7, overloaded: false },
  ],
  flowCapacity: "INFO",
});
const ONE = week({ load: 5, capacity: 10, poolId: 3 });

describe("weekPools", () => {
  test("reads the wire's two shapes as one: pools[], the one pool's own figures, or nothing", () => {
    expect(weekPools(TWO)).toEqual([
      { poolId: 3, load: 8, capacity: 7, overloaded: true, overloadMd: 1 },
      { poolId: 1, load: 6, capacity: 7, overloaded: false, overloadMd: null },
    ]);
    expect(weekPools(ONE)).toEqual([{ poolId: 3, load: 5, capacity: 10, overloaded: false, overloadMd: null }]);
    expect(weekPools(week())).toEqual([]);
  });
});

describe("poolsInPlay and involvesPools", () => {
  test("the distinct pools of every week, ascending; two or more is pool detail", () => {
    expect(poolsInPlay([TWO, ONE, week()])).toEqual([1, 3]);
    expect(involvesPools(poolsInPlay([TWO]))).toBe(true);
    expect(poolsInPlay([ONE, week({ weekStart: "2027-02-08", poolId: 3 })])).toEqual([3]);
    expect(involvesPools([3])).toBe(false);
    expect(involvesPools([])).toBe(false);
  });

  test("a proposal block's moves and unplaced rows name their pools, each once", () => {
    expect(poolsNamedBy([{ poolId: 2 }, { poolId: 1 }, { poolId: 2 }])).toEqual([1, 2]);
  });
});

describe("effectiveSeries", () => {
  test("a chosen pool is drawn while it is among two or more pools in play, else the total", () => {
    expect(effectiveSeries(3, [1, 3])).toBe(3);
    expect(effectiveSeries(9, [1, 3])).toBe("total");
    expect(effectiveSeries(3, [3])).toBe("total");
    expect(effectiveSeries("total", [1, 3])).toBe("total");
  });
});

describe("seriesWeek", () => {
  test("the total is the week itself plus the pools over their share", () => {
    const total = seriesWeek(TWO, "total");
    expect(total).toMatchObject({ load: 14, capacity: 14, overloaded: false, overPools: [3], flowCapacity: "INFO" });
    expect(overPools(TWO)).toEqual([3]);
  });

  test("a week of one pool (poolId) has no pool mark: that pool IS the total", () => {
    expect(seriesWeek(ONE, "total").overPools).toEqual([]);
    expect(seriesWeek(week({ overloaded: true, overloadMd: 2, poolId: 3 }), "total").overPools).toEqual([]);
  });

  test("a pool is its own load against its own share and verdict, the peak WIP and the Flow note stay the team's", () => {
    expect(seriesWeek(TWO, 3)).toEqual({ weekStart: "2027-02-01", load: 8, capacity: 7, overloaded: true, overloadMd: 1, maxWip: 2, wipExceeded: false, flowCapacity: "INFO" });
    expect(seriesWeek(TWO, 1)).toMatchObject({ load: 6, capacity: 7, overloaded: false, overloadMd: null });
    expect(seriesWeek(ONE, 3)).toMatchObject({ load: 5, capacity: 10 });
  });

  test("a pool not in play that week has no load against a zero share, and none at all while the team has no capacity", () => {
    expect(seriesWeek(ONE, 1)).toMatchObject({ load: 0, capacity: 0, overloaded: false });
    expect(seriesWeek(week({ capacity: null, load: 3 }), 1)).toMatchObject({ load: 0, capacity: null, overloaded: false });
  });
});
