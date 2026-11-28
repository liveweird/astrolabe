import { describe, expect, test } from "vitest";
import { outlineNodeKey, outlineNode } from "../test/outline";
import { outlineAncestorKeys, outlineParentKeys, outlineRows, visibleOutlineRows } from "./outlineTree";

// A > A1 (leaf), A2 > A2a (leaf), A2b (leaf); B (leaf); C > C1 (leaf)
const NODES = [
  outlineNode(1, 1, "A"),
  outlineNode(2, 2, "A1"),
  outlineNode(3, 2, "A2"),
  outlineNode(4, 3, "A2a"),
  outlineNode(5, 3, "A2b"),
  outlineNode(6, 1, "B"),
  outlineNode(7, 1, "C"),
  outlineNode(8, 2, "C1"),
];

describe("outlineRows", () => {
  test("derives the parent, the leaf flag and the place among the siblings from the levels", () => {
    const rows = outlineRows(NODES);
    expect(rows.map((row) => row.parent)).toEqual([-1, 0, 0, 2, 2, -1, -1, 6]);
    expect(rows.map((row) => row.leaf)).toEqual([false, true, false, true, true, true, false, true]);
    expect(rows.map((row) => [row.posInSet, row.setSize])).toEqual([[1, 3], [1, 2], [2, 2], [1, 2], [2, 2], [2, 3], [3, 3], [1, 1]]);
  });

  test("an empty document has no rows", () => {
    expect(outlineRows([])).toEqual([]);
  });
});

describe("folds", () => {
  const rows = outlineRows(NODES);

  test("the parents are what a fold can close", () => {
    expect(outlineParentKeys(rows)).toEqual([outlineNodeKey(1), outlineNodeKey(3), outlineNodeKey(7)]);
  });

  test("a collapsed node hides its whole subtree and nothing after it", () => {
    const names = (collapsed: string[]) => visibleOutlineRows(rows, new Set(collapsed)).map((row) => row.node.name);
    expect(names([])).toEqual(["A", "A1", "A2", "A2a", "A2b", "B", "C", "C1"]);
    expect(names([outlineNodeKey(1)])).toEqual(["A", "B", "C", "C1"]);
    expect(names([outlineNodeKey(3)])).toEqual(["A", "A1", "A2", "B", "C", "C1"]);
    expect(names([outlineNodeKey(1), outlineNodeKey(7)])).toEqual(["A", "B", "C"]);
  });

  test("a fold on a leaf means nothing", () => {
    expect(visibleOutlineRows(rows, new Set([outlineNodeKey(2)]))).toHaveLength(8);
  });

  test("the ancestors of a node, nearest first", () => {
    expect(outlineAncestorKeys(rows, outlineNodeKey(4))).toEqual([outlineNodeKey(3), outlineNodeKey(1)]);
    expect(outlineAncestorKeys(rows, outlineNodeKey(6))).toEqual([]);
    expect(outlineAncestorKeys(rows, "unknown")).toEqual([]);
  });
});
