import { describe, expect, test } from "vitest";
import type { OutlineNode } from "../api/outline";
import { outlineNodeKey, outlineNode } from "../test/outline";
import { fromCenti, outlinePriorityFigures, outlineRollUps, toCenti } from "./outlineTotals";

// The same hand-counted vectors as the server's `OutlineKernelsTest` (`OutlineKernels.rollUps` / `priorityFigures`): the two implementations must agree.

const E1 = outlineNodeKey(901);
const E2 = outlineNodeKey(902);

const leaf = (n: number, level: number, estimateMd: number | null, over: Partial<OutlineNode> = {}) => outlineNode(n, level, `leaf ${n}`, { estimateMd, ...over });

/** The plan's first vector: A > A1 3.00 Must -> e1, A2 1.50 Should -> e1; B 2.25 Could -> e2; C > C1 4.00 won't do, C2 no estimate. */
const vectorOne = (): OutlineNode[] => [
  outlineNode(1, 1, "A"),
  leaf(2, 2, 3, { priority: "MUST", entryKey: E1 }),
  leaf(3, 2, 1.5, { priority: "SHOULD", entryKey: E1 }),
  leaf(4, 1, 2.25, { priority: "COULD", entryKey: E2 }),
  outlineNode(5, 1, "C"),
  leaf(6, 2, 4, { wontDo: true }),
  leaf(7, 2, null),
];

describe("outlineRollUps", () => {
  test("vector one: A sums 4.50, C 0.00 (won't do and no estimate), the leaves their own", () => {
    expect(outlineRollUps(vectorOne())).toEqual([450, 300, 150, 225, 0, 0, 0]);
  });

  test("follows the tree at any depth, and an empty parent sums 0", () => {
    const nodes = [
      outlineNode(1, 1, "a"),
      outlineNode(2, 2, "b"),
      leaf(3, 3, 1, { entryKey: E1 }),
      leaf(4, 3, 2.5, { wontDo: true }),
      leaf(5, 2, 0.5),
      leaf(6, 1, 0.25),
      outlineNode(7, 1, "empty parent"),
      leaf(8, 2, null, { entryKey: E1 }),
    ];
    expect(outlineRollUps(nodes)).toEqual([150, 100, 100, 0, 50, 25, 0, 0]);
    expect(outlineRollUps([])).toEqual([]);
  });

  test("sums are exact hundredths: 0.10 + 0.20 is 0.30 and 33 leaves of 0.01 are 0.33", () => {
    expect(outlineRollUps([outlineNode(1, 1, "p"), leaf(2, 2, 0.1), leaf(3, 2, 0.2)])[0]).toBe(30);
    const thirtyThree = [outlineNode(1, 1, "p"), ...Array.from({ length: 33 }, (_, i) => leaf(10 + i, 2, 0.01))];
    expect(outlineRollUps(thirtyThree)[0]).toBe(33);
    expect(fromCenti(outlineRollUps(thirtyThree)[0])).toBeCloseTo(0.33, 10);
  });

  test("999,999.99 stays under the 1,000,000.00 line, which is the server's ENTRY_ESTIMATE_TOO_LARGE", () => {
    expect(outlineRollUps([leaf(1, 1, 999999.99)])).toEqual([99999999]);
    expect(outlineRollUps([leaf(1, 1, 999999.99), leaf(2, 1, 0.01)])).toEqual([99999999, 1]);
    expect(outlineRollUps([outlineNode(1, 1, "p"), leaf(2, 2, 999999.99), leaf(3, 2, 0.01)])[0]).toBe(100_000_000);
  });
});

describe("outlinePriorityFigures", () => {
  test("an entry mixing priorities, one with none, and an entry no leaf is assigned to is absent", () => {
    const nodes = [...vectorOne(), leaf(8, 1, 0.75, { entryKey: E2 }), leaf(9, 1, 5, { wontDo: true })];
    const figures = outlinePriorityFigures(nodes);
    expect([...figures.keys()].sort()).toEqual([E1, E2]);
    expect(figures.get(E1)).toEqual({ must: 300, should: 150, could: 0, none: 0 });
    expect(figures.get(E2)).toEqual({ must: 0, should: 0, could: 225, none: 75 });
    expect(figures.get(outlineNodeKey(903))).toBeUndefined();
  });

  test("a parent never counts, and a leaf assigned without an estimate adds nothing", () => {
    const nodes = [outlineNode(1, 1, "p", { entryKey: E1 }), leaf(2, 2, null, { entryKey: E1, priority: "MUST" })];
    expect(outlinePriorityFigures(nodes).get(E1)).toEqual({ must: 0, should: 0, could: 0, none: 0 });
  });
});

describe("toCenti", () => {
  test("rounds off the float noise and reads an absent estimate as 0", () => {
    expect(toCenti(0.1 + 0.2)).toBe(30);
    expect(toCenti(999999.99)).toBe(99999999);
    expect(toCenti(null)).toBe(0);
    expect(toCenti(undefined)).toBe(0);
  });
});
