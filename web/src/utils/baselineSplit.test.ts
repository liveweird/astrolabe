import { describe, expect, test } from "vitest";
import type { TFunction } from "i18next";
import { hasRealSplit, splitDiffers, splitLine, splitOnlyChange } from "./baselineSplit";

const t = ((key: string, values: { name: string; percent: number }) => `${key}:${values.name}=${values.percent}`) as unknown as TFunction;
const TWO = [
  { poolId: 1, name: "Delivery", percent: 70 },
  { poolId: 2, name: "Maintenance", percent: 30 },
];
const ONE = [{ poolId: 1, name: "Delivery", percent: 100 }];

describe("baselineSplit (2.0)", () => {
  test("only two or more pools are a real split; absent and empty are not recorded", () => {
    expect(hasRealSplit(TWO)).toBe(true);
    expect(hasRealSplit(ONE)).toBe(false);
    expect(hasRealSplit(undefined)).toBe(false);
    expect(hasRealSplit([])).toBe(false);
  });

  test("the line lists the pools in the wire's order; one pool and an absent split show nothing unless forced", () => {
    expect(splitLine(TWO, t)).toBe("pools.share:Delivery=70 · pools.share:Maintenance=30");
    expect(splitLine(ONE, t)).toBeNull();
    expect(splitLine(undefined, t)).toBeNull();
    expect(splitLine(undefined, t, true)).toBeNull();
    expect(splitLine(ONE, t, true)).toBe("pools.share:Delivery=100");
  });

  test("a split differs only when both sides recorded one", () => {
    expect(splitDiffers(TWO, [{ poolId: 2, name: "Maintenance", percent: 30 }, { poolId: 1, name: "Delivery", percent: 70 }])).toBe(false);
    expect(splitDiffers(TWO, [{ poolId: 1, name: "Delivery", percent: 60 }, { poolId: 2, name: "Maintenance", percent: 40 }])).toBe(true);
    expect(splitDiffers(TWO, ONE)).toBe(true);
    expect(splitDiffers(TWO, undefined)).toBe(false);
    expect(splitDiffers(undefined, undefined)).toBe(false);
  });

  test("a split-only change keeps the man-days and the WIP limit", () => {
    const then = { mdPerWeek: 20, wipLimit: 3, pools: TWO };
    expect(splitOnlyChange(then, { mdPerWeek: 20, wipLimit: 3, pools: ONE })).toBe(true);
    expect(splitOnlyChange(then, { mdPerWeek: 10, wipLimit: 3, pools: ONE })).toBe(false);
    expect(splitOnlyChange(then, { mdPerWeek: 20, wipLimit: 3 })).toBe(false);
    expect(splitOnlyChange(then, null)).toBe(false);
  });
});
