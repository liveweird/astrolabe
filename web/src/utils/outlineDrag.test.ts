import { describe, expect, test } from "vitest";
import { outlineNode, outlineNodeKey } from "../test/outline";
import { gapAt, projectDrop, runKeys } from "./outlineDrag";
import { moveTo, type OutlineDoc } from "./outlineEdit";
import { outlineRows, visibleOutlineRows } from "./outlineTree";

const key = outlineNodeKey;

/** A > A1, A2; B (a leaf with fields); C > C1 > C1a, C2; D. Keys 1..9. */
function sample(): OutlineDoc {
  return {
    entries: [],
    nodes: [
      outlineNode(1, 1, "A"),
      outlineNode(2, 2, "A1", { estimateMd: 3 }),
      outlineNode(3, 2, "A2"),
      outlineNode(4, 1, "B", { estimateMd: 2.25, priority: "COULD" }),
      outlineNode(5, 1, "C"),
      outlineNode(6, 2, "C1"),
      outlineNode(7, 3, "C1a"),
      outlineNode(8, 2, "C2"),
      outlineNode(9, 1, "D"),
    ],
  };
}

const shownOf = (doc: OutlineDoc, collapsed: string[] = []) => visibleOutlineRows(outlineRows(doc.nodes), new Set(collapsed));
const KEY = { A: key(1), A1: key(2), A2: key(3), B: key(4), C: key(5), C1: key(6), C1a: key(7), C2: key(8), D: key(9) };

/** The other visible rows are numbered 0..n-1 in order; gap g is "after the g-th". */
const plan = (doc: OutlineDoc, name: keyof typeof KEY, gap: number, dx = 0, collapsed: string[] = []) =>
  projectDrop(doc, shownOf(doc, collapsed), KEY[name], gap, dx);

describe("gapAt", () => {
  const rects = [0, 10, 20].map((top) => ({ top, bottom: top + 10 }));
  test("counts the rows whose midpoint is above the pointer", () => {
    expect([-5, 4, 5, 6, 14, 16, 29, 100].map((y) => gapAt(rects, y))).toEqual([0, 0, 0, 1, 1, 2, 3, 3]);
    expect(gapAt([], 50)).toBe(0);
  });
});

describe("projectDrop", () => {
  test("the level is the row's own plus the offset in indent steps, clamped to what the gap allows", () => {
    // B, held; the others are A, A1, A2, C, C1, C1a, C2, D. Gap 3 = after A2: between A2 (2) and C (1): levels 1..3.
    expect(plan(sample(), "B", 3)).toMatchObject({ level: 1, parentKey: null, index: 1 });
    expect(plan(sample(), "B", 3, 16)).toMatchObject({ level: 2, parentKey: KEY.A, index: 2, minLevel: 1, maxLevel: 3 });
    expect(plan(sample(), "B", 3, 32)).toMatchObject({ level: 3, parentKey: KEY.A2, index: 0 });
    expect(plan(sample(), "B", 3, 400)).toMatchObject({ level: 3 });
    expect(plan(sample(), "B", 3, -400)).toMatchObject({ level: 1 });
    // an offset under half a step rounds away
    expect(plan(sample(), "B", 3, 7)).toMatchObject({ level: 1 });
    expect(plan(sample(), "B", 3, 9)).toMatchObject({ level: 2 });
  });

  test("a gap above a deeper row cannot take its row away from its parent", () => {
    // gap 1 = between A and A1: A1 follows, so the level is A1's (2) only: the first child of A
    expect(plan(sample(), "B", 1, -200)).toMatchObject({ level: 2, parentKey: KEY.A, index: 0, minLevel: 2, maxLevel: 2 });
    expect(plan(sample(), "B", 1, 200)).toMatchObject({ level: 2 });
  });

  test("the top and the end of the list", () => {
    expect(plan(sample(), "B", 0, 300)).toMatchObject({ level: 1, parentKey: null, index: 0, maxLevel: 1 });
    // after the last row (D, a leaf): up to one deeper
    expect(plan(sample(), "B", 8, 0)).toMatchObject({ level: 1, parentKey: null, index: 3 });
    expect(plan(sample(), "B", 8, 16)).toMatchObject({ level: 2, parentKey: KEY.D, index: 0, lostFrom: null });
    expect(plan(sample(), "B", 8, 999)).toMatchObject({ level: 2, maxLevel: 2 });
  });

  test("the row's own run is not among the gaps: a drop over it is its own place, and the horizontal offset alone indents or outdents it", () => {
    // C1 held (with C1a). Others: A, A1, A2, B, C, C2, D. Its own place is after C (gap 5), before C2.
    expect(plan(sample(), "C1", 5)).toMatchObject({ parentKey: KEY.C, index: 0, level: 2, unchanged: true });
    expect(plan(sample(), "C1", 5, -16)).toMatchObject({ parentKey: KEY.C, level: 2, minLevel: 2, maxLevel: 2 });
    // C2 held: its place is the last child of C, between C1a (3) and D (1): levels 1..4, so an outdent is a drop at the top
    expect(plan(sample(), "C2", 7, -16)).toMatchObject({ level: 1, parentKey: null, index: 3, unchanged: false });
    expect(plan(sample(), "C2", 7, 0)).toMatchObject({ level: 2, parentKey: KEY.C, index: 1, unchanged: true });
    // one deeper than the row above (C1a is level 3): C2 would be a child of C1a
    expect(plan(sample(), "C2", 7, 32)).toMatchObject({ level: 4, parentKey: KEY.C1a });
  });

  test("the plan is what moveTo does: a different gap and offset always produce a drop moveTo accepts or an unchanged plan", () => {
    const doc = sample();
    for (const name of Object.keys(KEY) as (keyof typeof KEY)[]) {
      for (let gap = 0; gap <= 9; gap += 1) {
        for (const dx of [-100, -16, 0, 16, 40, 100]) {
          const p = plan(doc, name, gap, dx);
          expect(p).not.toBeNull();
          if (p === null) continue;
          const edit = moveTo(doc, KEY[name], p.parentKey, p.index);
          expect(edit === null, `${name} gap ${gap} dx ${dx}`).toBe(p.unchanged);
          expect(p.level).toBeGreaterThanOrEqual(p.minLevel);
          expect(p.level).toBeLessThanOrEqual(p.maxLevel);
          if (edit !== null) {
            const at = edit.doc.nodes.findIndex((node) => node.key === KEY[name]);
            expect(edit.doc.nodes[at].level).toBe(p.level);
            expect(edit.lostFrom ?? null).toBe(p.lostFrom);
          }
        }
      }
    }
  });

  test("a collapsed row above takes the drop after its whole subtree, or one level deeper as its last child", () => {
    // C collapsed hides C1, C1a, C2: visible A, A1, A2, B, C, D. Holding B: others A, A1, A2, C, D; gap 4 = after C.
    const doc = sample();
    expect(plan(doc, "B", 4, 0, [KEY.C])).toMatchObject({ level: 1, parentKey: null, index: 2 });
    // one deeper: the last child of C, behind its hidden children
    expect(plan(doc, "B", 4, 16, [KEY.C])).toMatchObject({ level: 2, parentKey: KEY.C, index: 2, size: 3, lostFrom: null });
    const edit = moveTo(doc, KEY.B, KEY.C, 2);
    expect(edit?.doc.nodes.map((node) => `${node.level}:${node.name}`)).toEqual(["1:A", "2:A1", "2:A2", "1:C", "2:C1", "3:C1a", "2:C2", "2:B", "1:D"]);
  });

  test("a parent that is a leaf with fields is named as losing them", () => {
    // A1 has an estimate: dropping D under it (after A1, two levels deeper than D)
    expect(plan(sample(), "D", 2, 32)).toMatchObject({ parentKey: KEY.A1, lostFrom: KEY.A1 });
    // an empty leaf loses nothing
    expect(plan(sample(), "D", 3, 32)).toMatchObject({ parentKey: KEY.A2, lostFrom: null });
  });

  test("an unknown key has no plan, and a wild gap is clamped", () => {
    expect(projectDrop(sample(), [], key(99), 0, 0)).toBeNull();
    expect(plan(sample(), "B", -3)).toMatchObject({ gap: 0 });
    expect(plan(sample(), "B", 99)).toMatchObject({ gap: 8 });
  });
});

describe("runKeys", () => {
  test("a node and everything under it", () => {
    expect([...runKeys(sample().nodes, KEY.C)]).toEqual([KEY.C, KEY.C1, KEY.C1a, KEY.C2]);
    expect([...runKeys(sample().nodes, KEY.D)]).toEqual([KEY.D]);
    expect(runKeys(sample().nodes, key(99)).size).toBe(0);
  });
});
