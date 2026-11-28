import { describe, expect, test } from "vitest";
import type { OutlineNode } from "../api/outline";
import { outlineNode, outlineNodeKey } from "../test/outline";
import {
  addChild,
  addItem,
  deleteNode,
  indent,
  moveDown,
  moveTo,
  moveUp,
  outdent,
  parentPlace,
  subtreeEnd,
  type OutlineDoc,
  type OutlineEdit,
} from "./outlineEdit";

const key = outlineNodeKey;

/** A(1) > A1 3.00 Must, A2 1.50 Should (A1a under A1 is not here: a leaf); B 2.25 Could; C > C1 > C1a, C2; D (a leaf with fields). Keys 1..9 in that order. */
function sample(): OutlineDoc {
  return {
    entries: [],
    nodes: [
      outlineNode(1, 1, "A"),
      outlineNode(2, 2, "A1", { estimateMd: 3, priority: "MUST", entryKey: key(901) }),
      outlineNode(3, 2, "A2", { estimateMd: 1.5, priority: "SHOULD", entryKey: key(901) }),
      outlineNode(4, 1, "B", { estimateMd: 2.25, priority: "COULD", entryKey: key(902) }),
      outlineNode(5, 1, "C"),
      outlineNode(6, 2, "C1"),
      outlineNode(7, 3, "C1a", { estimateMd: 1, wontDo: true }),
      outlineNode(8, 2, "C2"),
      outlineNode(9, 1, "D", { estimateMd: 5, priority: "MUST", entryKey: key(902) }),
    ],
  };
}

const shape = (doc: OutlineDoc) => doc.nodes.map((node) => `${node.level}:${node.name}`);
const need = (edit: OutlineEdit | null): OutlineEdit => {
  if (edit === null) throw new Error("expected an edit");
  return edit;
};
const keyOf = (doc: OutlineDoc, name: string): string => {
  const node = doc.nodes.find((candidate) => candidate.name === name);
  if (node === undefined) throw new Error(`no node ${name}`);
  return node.key;
};
/** `moveTo` by names. */
const drop = (doc: OutlineDoc, name: string, parent: string | null, index: number) =>
  moveTo(doc, keyOf(doc, name), parent === null ? null : keyOf(doc, parent), index);

/** The shape rule the server enforces: the first level is 1, each at most the previous plus 1; only leaves carry leaf fields; keys are unique. */
function expectValid(doc: OutlineDoc) {
  doc.nodes.forEach((node, index) => {
    expect(node.level).toBeLessThanOrEqual(index === 0 ? 1 : doc.nodes[index - 1].level + 1);
    expect(node.level).toBeGreaterThanOrEqual(1);
    const leaf = index + 1 >= doc.nodes.length || doc.nodes[index + 1].level <= node.level;
    if (!leaf) expect(node.estimateMd == null && node.priority == null && node.entryKey == null && node.wontDo !== true).toBe(true);
  });
  expect(new Set(doc.nodes.map((node) => node.key)).size).toBe(doc.nodes.length);
}

/** The parent of every node, by key. */
const parents = (nodes: readonly OutlineNode[]): Map<string, string | null> =>
  new Map(nodes.map((node) => [node.key, parentPlace(nodes, node.key)?.parentKey ?? null]));

describe("moveTo: a subtree to a parent and an index", () => {
  test("reorders among siblings, with the subtree", () => {
    expect(shape(need(drop(sample(), "C", null, 0)).doc)).toEqual(["1:C", "2:C1", "3:C1a", "2:C2", "1:A", "2:A1", "2:A2", "1:B", "1:D"]);
    expect(shape(need(drop(sample(), "A", null, 2)).doc)).toEqual(["1:B", "1:C", "2:C1", "3:C1a", "2:C2", "1:A", "2:A1", "2:A2", "1:D"]);
    // the last place is the child count of the parent without the node
    expect(shape(need(drop(sample(), "A", null, 3)).doc)).toEqual(["1:B", "1:C", "2:C1", "3:C1a", "2:C2", "1:D", "1:A", "2:A1", "2:A2"]);
    expect(shape(need(drop(sample(), "C2", "C", 0)).doc)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:C", "2:C2", "2:C1", "3:C1a", "1:D"]);
  });

  test("reparents with the subtree and shifts its levels", () => {
    const edit = need(drop(sample(), "C1", "A", 1));
    expect(shape(edit.doc)).toEqual(["1:A", "2:A1", "2:C1", "3:C1a", "2:A2", "1:B", "1:C", "2:C2", "1:D"]);
    expect(edit.focus).toBe(key(6));
    expect(edit.lostFrom).toBeUndefined();
    // up a level: a grandchild's whole run becomes a top-level item
    expect(shape(need(drop(sample(), "C1", null, 3)).doc)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:C", "2:C2", "1:C1", "2:C1a", "1:D"]);
    // down two levels at once: into a deeper parent
    expect(shape(need(drop(sample(), "B", "C1", 1)).doc)).toEqual(["1:A", "2:A1", "2:A2", "1:C", "2:C1", "3:C1a", "3:B", "2:C2", "1:D"]);
  });

  test("a leaf that gains its first child loses its estimate, priority and assignment (the indent's rule), and the node itself keeps its own", () => {
    const edit = need(drop(sample(), "B", "D", 0));
    expect(shape(edit.doc)).toEqual(["1:A", "2:A1", "2:A2", "1:C", "2:C1", "3:C1a", "2:C2", "1:D", "2:B"]);
    expect(edit.lostFrom).toBe(key(9));
    const parent = edit.doc.nodes.find((node) => node.name === "D");
    expect(parent).toEqual({ key: key(9), level: 1, name: "D" });
    expect(edit.doc.nodes.find((node) => node.name === "B")).toMatchObject({ estimateMd: 2.25, priority: "COULD", entryKey: key(902) });
    expectValid(edit.doc);
    // a leaf without fields becomes a parent silently
    expect(need(drop(sample(), "B", "C1a", 0)).lostFrom).toBe(key(7));
    expect(need(drop(sample(), "D", "C2", 0)).lostFrom).toBeUndefined();
  });

  test("is never a drop into the node itself or its own subtree", () => {
    expect(drop(sample(), "C", "C", 0)).toBeNull();
    expect(drop(sample(), "C", "C1", 0)).toBeNull();
    expect(drop(sample(), "C", "C1a", 0)).toBeNull();
    expect(drop(sample(), "A", "A2", 0)).toBeNull();
  });

  test("answers null for what changes nothing, an unknown node or parent and a bad index", () => {
    expect(drop(sample(), "A", null, 0)).toBeNull();
    expect(drop(sample(), "B", null, 1)).toBeNull();
    expect(drop(sample(), "C2", "C", 1)).toBeNull();
    expect(drop(sample(), "A2", "A", 1)).toBeNull();
    expect(moveTo(sample(), key(99), null, 0)).toBeNull();
    expect(moveTo(sample(), key(2), key(99), 0)).toBeNull();
    expect(drop(sample(), "B", null, -1)).toBeNull();
    expect(drop(sample(), "B", null, 4)).toBeNull();
    expect(drop(sample(), "B", null, 0.5)).toBeNull();
    // the only child put back as its parent's first child is no change either (the parent is no leaf)
    expect(drop(sample(), "C1a", "C1", 0)).toBeNull();
  });

  test("a parent whose only child leaves is a leaf again, and the document stays valid", () => {
    const edit = need(drop(sample(), "C1a", null, 0));
    expectValid(edit.doc);
    expect(shape(edit.doc)).toEqual(["1:C1a", "1:A", "2:A1", "2:A2", "1:B", "1:C", "2:C1", "2:C2", "1:D"]);
  });

  test("does not change the document it was given", () => {
    const doc = sample();
    const before = JSON.stringify(doc);
    need(drop(doc, "B", "D", 0));
    expect(JSON.stringify(doc)).toBe(before);
  });
});

/** How many children the node `parent` has (null: the top level). */
function childCount(nodes: readonly OutlineNode[], parent: string | null): number {
  const at = parent === null ? -1 : nodes.findIndex((node) => node.key === parent);
  const level = at < 0 ? 1 : nodes[at].level + 1;
  let count = 0;
  for (let next = at + 1; next < nodes.length && nodes[next].level >= level; next += 1) if (nodes[next].level === level) count += 1;
  return count;
}

/** What a drop that is taken leaves: the same nodes, the run intact at its place, everyone else where they were under their old parents. */
function expectDropTaken(doc: OutlineDoc, node: OutlineNode, parent: string | null, index: number, result: OutlineEdit) {
  expectValid(result.doc);
  const at = doc.nodes.indexOf(node);
  const run = doc.nodes.slice(at, subtreeEnd(doc.nodes, at));
  const runKeys = new Set(run.map((member) => member.key));
  expect(new Set(result.doc.nodes.map((member) => member.key))).toEqual(new Set(doc.nodes.map((member) => member.key)));
  expect(parentPlace(result.doc.nodes, node.key)).toEqual({ parentKey: parent, index });
  const moved = result.doc.nodes.findIndex((member) => member.key === node.key);
  const movedRun = result.doc.nodes.slice(moved, subtreeEnd(result.doc.nodes, moved));
  const relative = (members: readonly OutlineNode[]) => members.map((member) => [member.key, member.level - members[0].level, member.name, member.estimateMd]);
  expect(relative(movedRun)).toEqual(relative(run));
  const others = result.doc.nodes.filter((member) => !runKeys.has(member.key));
  expect(others.map((member) => member.key)).toEqual(doc.nodes.filter((member) => !runKeys.has(member.key)).map((member) => member.key));
  const before = parents(doc.nodes);
  const after = parents(result.doc.nodes);
  for (const member of others) {
    expect(after.get(member.key)).toBe(before.get(member.key));
    const original = doc.nodes.find((candidate) => candidate.key === member.key);
    // only the new parent can lose its leaf fields, and only when it had no child
    if (member.key === result.lostFrom) expect(original).toMatchObject({ key: member.key, name: member.name });
    else expect(member).toEqual(original);
  }
  if (result.lostFrom !== undefined) expect(result.lostFrom).toBe(parent);
}

/** Every index around the children of every parent, for one node: returns how many drops were taken. */
function sweepNode(doc: OutlineDoc, node: OutlineNode): number {
  const at = doc.nodes.indexOf(node);
  const runKeys = new Set(doc.nodes.slice(at, subtreeEnd(doc.nodes, at)).map((member) => member.key));
  const rest = doc.nodes.filter((member) => !runKeys.has(member.key));
  const here = parentPlace(doc.nodes, node.key);
  let taken = 0;
  for (const parent of [null, ...doc.nodes.map((candidate) => candidate.key)]) {
    const inRun = parent !== null && runKeys.has(parent);
    const count = inRun ? 0 : childCount(rest, parent);
    for (let index = -1; index <= count + 1; index += 1) {
      const edit = moveTo(doc, node.key, parent, index);
      const same = here?.parentKey === parent && here.index === index;
      if (inRun || index < 0 || index > count || same) {
        expect(edit, `${node.name} -> ${parent} @ ${index}`).toBeNull();
      } else {
        expectDropTaken(doc, node, parent, index, need(edit));
        taken += 1;
      }
    }
  }
  return taken;
}

describe("moveTo over every node, parent and index of small documents", () => {
  const docs: OutlineDoc[] = [
    sample(),
    { entries: [], nodes: [outlineNode(1, 1, "a"), outlineNode(2, 2, "b"), outlineNode(3, 3, "c"), outlineNode(4, 4, "d")] },
    { entries: [], nodes: [outlineNode(1, 1, "a", { estimateMd: 1 }), outlineNode(2, 1, "b"), outlineNode(3, 1, "c", { priority: "MUST" })] },
    {
      entries: [],
      nodes: [
        outlineNode(1, 1, "a"),
        outlineNode(2, 2, "b"),
        outlineNode(3, 2, "c"),
        outlineNode(4, 3, "d"),
        outlineNode(5, 2, "e"),
        outlineNode(6, 1, "f"),
        outlineNode(7, 2, "g"),
      ],
    },
  ];

  test("every drop is either refused for a stated reason or yields a valid document with the run intact", () => {
    const taken = docs.flatMap((doc) => doc.nodes.map((node) => sweepNode(doc, node))).reduce((sum, count) => sum + count, 0);
    expect(taken).toBeGreaterThan(100);
  });
});

describe("moveTo in a random sequence of the whole structural vocabulary", () => {
  test("never breaks the shape rule", () => {
    let seed = 11;
    const next = (n: number) => {
      // mulberry32: a full-period 32-bit generator in integer arithmetic (a 31-bit LCG in doubles loses its low bits)
      seed = (seed + 0x6d2b79f5) | 0;
      let z = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z;
      return ((z ^ (z >>> 14)) >>> 0) % n;
    };
    let doc = sample();
    let created = 100;
    let drops = 0;
    for (let step = 0; step < 600; step += 1) {
      const target = doc.nodes[next(doc.nodes.length)]?.key ?? null;
      const op = next(8);
      let edit: OutlineEdit | null = null;
      if (target !== null && op === 0) edit = indent(doc, target);
      else if (target !== null && op === 1) edit = outdent(doc, target);
      else if (target !== null && op === 2) edit = moveUp(doc, target);
      else if (target !== null && op === 3) edit = moveDown(doc, target);
      else if (target !== null && op === 4 && doc.nodes.length > 3) edit = deleteNode(doc, target);
      else if (op === 5) edit = addItem(doc, target, key(created), "n");
      else if (target !== null && op === 6) edit = addChild(doc, target, key(created), "n");
      else if (target !== null) {
        const parent = next(doc.nodes.length + 1) === 0 ? null : doc.nodes[next(doc.nodes.length)].key;
        edit = moveTo(doc, target, parent, next(5));
        if (edit !== null) drops += 1;
      }
      created += 1;
      if (edit !== null) {
        doc = edit.doc;
        expectValid(doc);
      }
    }
    expect(drops).toBeGreaterThan(20);
  });
});
