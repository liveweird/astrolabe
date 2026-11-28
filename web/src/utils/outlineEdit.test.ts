import { describe, expect, test } from "vitest";
import type { OutlineNode } from "../api/outline";
import { outlineEntry, outlineNode, outlineNodeKey } from "../test/outline";
import {
  OUTLINE_MAX_ENTRIES,
  OUTLINE_MAX_NODES,
  addChild,
  addEntry,
  addItem,
  assignBelow,
  assignLeaf,
  cleanOutlineName,
  deleteNode,
  indent,
  linkMilestone,
  moveDown,
  moveEntry,
  moveUp,
  outdent,
  removeEntry,
  renameEntry,
  renameNode,
  setEntryTeam,
  setEstimate,
  setPriority,
  type OutlineDoc,
  type OutlineEdit,
} from "./outlineEdit";

const key = outlineNodeKey;
const E1 = key(901);
const E2 = key(902);

/** A(1) > A1 3.00 Must e1, A2 1.50 Should e1; B 2.25 Could e2; C > C1, C2 (no fields yet). Keys 1..7 in that order. */
function sample(): OutlineDoc {
  return {
    entries: [outlineEntry(901, { milestoneId: 11 }), outlineEntry(902, { name: "Build", teamId: 4 })],
    nodes: [
      outlineNode(1, 1, "A"),
      outlineNode(2, 2, "A1", { estimateMd: 3, priority: "MUST", entryKey: E1 }),
      outlineNode(3, 2, "A2", { estimateMd: 1.5, priority: "SHOULD", entryKey: E1 }),
      outlineNode(4, 1, "B", { estimateMd: 2.25, priority: "COULD", entryKey: E2 }),
      outlineNode(5, 1, "C"),
      outlineNode(6, 2, "C1"),
      outlineNode(7, 2, "C2"),
    ],
  };
}

const names = (edit: OutlineEdit | null) => (edit?.doc.nodes ?? []).map((node) => `${node.level}:${node.name}`);
const need = (edit: OutlineEdit | null): OutlineEdit => {
  if (edit === null) throw new Error("expected an edit");
  return edit;
};
const find = (edit: OutlineEdit, name: string): OutlineNode => {
  const node = edit.doc.nodes.find((candidate) => candidate.name === name);
  if (node === undefined) throw new Error(`no node ${name}`);
  return node;
};

/** The shape rule the server enforces: the first level is 1, each at most the previous plus 1; only leaves carry leaf fields. */
function expectValid(doc: OutlineDoc) {
  doc.nodes.forEach((node, index) => {
    expect(node.level).toBeLessThanOrEqual(index === 0 ? 1 : doc.nodes[index - 1].level + 1);
    expect(node.level).toBeGreaterThanOrEqual(1);
    const leaf = index + 1 >= doc.nodes.length || doc.nodes[index + 1].level <= node.level;
    if (!leaf) expect(node.estimateMd == null && node.priority == null && node.entryKey == null && node.wontDo !== true).toBe(true);
  });
  expect(new Set(doc.nodes.map((node) => node.key)).size).toBe(doc.nodes.length);
}

describe("adding", () => {
  test("below a leaf, at its level; below a parent, after its whole subtree", () => {
    expect(names(addItem(sample(), key(4), key(50), "New"))).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:New", "1:C", "2:C1", "2:C2"]);
    expect(names(addItem(sample(), key(1), key(50), "New"))).toEqual(["1:A", "2:A1", "2:A2", "1:New", "1:B", "1:C", "2:C1", "2:C2"]);
    expect(names(addItem(sample(), key(6), key(50), "New"))).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:C", "2:C1", "2:New", "2:C2"]);
  });

  test("into an empty outline, or with no node: at the end of the top level", () => {
    expect(names(addItem({ entries: [], nodes: [] }, null, key(50), "First"))).toEqual(["1:First"]);
    expect(names(addItem(sample(), null, key(50), "Last")).at(-1)).toBe("1:Last");
    expect(addItem(sample(), key(99), key(50), "x")).toBeNull();
  });

  test("a sub-item is the last child; a leaf that gains its first child hands it its estimate, priority and assignment", () => {
    const onParent = need(addChild(sample(), key(1), key(50), "A3"));
    expect(names(onParent)).toEqual(["1:A", "2:A1", "2:A2", "2:A3", "1:B", "1:C", "2:C1", "2:C2"]);
    expect(find(onParent, "A3").estimateMd).toBeUndefined();
    const onLeaf = need(addChild(sample(), key(4), key(50), "B1"));
    expect(names(onLeaf).slice(3, 5)).toEqual(["1:B", "2:B1"]);
    expect(find(onLeaf, "B")).toEqual(outlineNode(4, 1, "B"));
    expect(find(onLeaf, "B1")).toEqual(outlineNode(50, 2, "B1", { estimateMd: 2.25, priority: "COULD", entryKey: E2 }));
    expect(onLeaf.focus).toBe(key(50));
    const noted: OutlineDoc = { entries: [], nodes: [outlineNode(1, 1, "N", { note: "why", estimateMd: 1 })] };
    const moved = need(addChild(noted, key(1), key(50), "N1"));
    expect(find(moved, "N")).toEqual(outlineNode(1, 1, "N"));
    expect(find(moved, "N1").note).toBe("why");
    expectValid(onLeaf.doc);
  });

  test("the caps are 1,000 nodes and 100 list entries", () => {
    const full: OutlineDoc = { entries: [], nodes: Array.from({ length: OUTLINE_MAX_NODES }, (_, index) => outlineNode(index + 1, 1, `n${index}`)) };
    expect(addItem(full, null, key(5000), "x")).toBeNull();
    expect(addChild(full, key(1), key(5000), "x")).toBeNull();
    const entries = Array.from({ length: OUTLINE_MAX_ENTRIES }, (_, index) => outlineEntry(index + 1, { name: `e${index}`, teamId: 4 }));
    expect(addEntry({ entries, nodes: [] }, key(5000), "x", 4)).toBeNull();
  });
});

describe("a node's fields", () => {
  test("a name is cleaned like the server does: C0, DEL and C1 controls, names of only invisible characters, a cut at 100 that never splits a pair", () => {
    expect(cleanOutlineName("a\u0085b\u009fc\u007fd")).toBe("a b c d");
    for (const blank of ["\u200b", " \u200b\u200d\ufeff ", "\u3164", "\u2800\u00a0", "\u202e"]) expect(cleanOutlineName(blank)).toBe("");
    expect(cleanOutlineName("Zażółć gęślą jaźń")).toBe("Zażółć gęślą jaźń");
    const emoji = "\u{1F600}";
    const cut = cleanOutlineName("x".repeat(99) + emoji + emoji);
    expect(cut).toBe("x".repeat(99));
    expect(cleanOutlineName(emoji.repeat(50))).toBe(emoji.repeat(50));
    expect(cleanOutlineName(emoji.repeat(51))).toBe(emoji.repeat(50));
    expect(renameNode(sample(), key(1), "\u200b")).toBeNull();
  });

  test("rename cleans control characters, trims and cuts at 100; an empty or unchanged name changes nothing", () => {
    expect(cleanOutlineName("  a\tb\nc  ")).toBe("a b c");
    expect(cleanOutlineName("x".repeat(150))).toHaveLength(100);
    expect(find(need(renameNode(sample(), key(1), "  Alpha ")), "Alpha").key).toBe(key(1));
    expect(renameNode(sample(), key(1), "   ")).toBeNull();
    expect(renameNode(sample(), key(1), "A")).toBeNull();
  });

  test("an estimate belongs to a leaf, has two decimals and can be cleared", () => {
    expect(setEstimate(sample(), key(5), 2)).toBeNull();
    expect(setEstimate(sample(), key(1), 5)).toBeNull();
    expect(find(need(setEstimate(sample(), key(6), 0.1 + 0.2)), "C1").estimateMd).toBeCloseTo(0.3, 10);
    expect(find(need(setEstimate(sample(), key(2), null)), "A1")).not.toHaveProperty("estimateMd");
    expect(setEstimate(sample(), key(2), 3)).toBeNull();
  });

  test("a priority is set and cleared on a leaf only", () => {
    expect(find(need(setPriority(sample(), key(6), "SHOULD")), "C1").priority).toBe("SHOULD");
    expect(find(need(setPriority(sample(), key(2), null)), "A1")).not.toHaveProperty("priority");
    expect(setPriority(sample(), key(1), "MUST")).toBeNull();
    expect(setPriority(sample(), key(2), "MUST")).toBeNull();
  });

  test("an assignment is one entry, won't do or nothing: each replaces the others", () => {
    const wont = need(assignLeaf(sample(), key(2), "wontDo"));
    expect(find(wont, "A1")).toMatchObject({ wontDo: true });
    expect(find(wont, "A1")).not.toHaveProperty("entryKey");
    const back = need(assignLeaf(wont.doc, key(2), { entryKey: E2 }));
    expect(find(back, "A1")).toMatchObject({ entryKey: E2 });
    expect(find(back, "A1")).not.toHaveProperty("wontDo");
    expect(find(need(assignLeaf(back.doc, key(2), null)), "A1")).not.toHaveProperty("entryKey");
    expect(assignLeaf(sample(), key(1), "wontDo")).toBeNull();
    expect(assignLeaf(sample(), key(2), { entryKey: E1 })).toBeNull();
  });

  test("assign all below sets every leaf of the subtree, and nothing outside it", () => {
    const all = need(assignBelow(sample(), key(5), "wontDo"));
    expect(["C1", "C2"].map((name) => find(all, name).wontDo)).toEqual([true, true]);
    expect(find(all, "C")).not.toHaveProperty("wontDo");
    expect(find(all, "B")).not.toHaveProperty("wontDo");
    expect(assignBelow(all.doc, key(5), "wontDo")).toBeNull();
    expect(["A1", "A2"].map((name) => find(need(assignBelow(sample(), key(1), { entryKey: E2 })), name).entryKey)).toEqual([E2, E2]);
  });
});

describe("deleting", () => {
  test("a node goes with its subtree and the focus lands on what took its place, else on what is above", () => {
    const parent = need(deleteNode(sample(), key(1)));
    expect(names(parent)).toEqual(["1:B", "1:C", "2:C1", "2:C2"]);
    expect(parent.focus).toBe(key(4));
    const last = need(deleteNode(sample(), key(5)));
    expect(names(last)).toEqual(["1:A", "2:A1", "2:A2", "1:B"]);
    expect(last.focus).toBe(key(4));
    expect(need(deleteNode({ entries: [], nodes: [outlineNode(1, 1, "Only")] }, key(1))).focus).toBeNull();
    expect(deleteNode(sample(), key(99))).toBeNull();
    expectValid(parent.doc);
  });
});

describe("indent and outdent", () => {
  test("indent puts the node, with its subtree, under the node above as its last child", () => {
    const edit = need(indent(sample(), key(4)));
    expect(names(edit)).toEqual(["1:A", "2:A1", "2:A2", "2:B", "1:C", "2:C1", "2:C2"]);
    expect(edit.lostFrom).toBeUndefined();
    const sub = need(indent(sample(), key(5)));
    expect(names(sub)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "2:C", "3:C1", "3:C2"]);
    expectValid(sub.doc);
  });

  test("a leaf made a parent by an indent loses its estimate, priority and assignment: said, and the document stays valid", () => {
    const edit = need(indent(sample(), key(5)));
    expect(edit.lostFrom).toBe(key(4));
    expect(find(edit, "B")).toEqual(outlineNode(4, 1, "B"));
    const inner = need(indent(sample(), key(3)));
    expect(inner.lostFrom).toBe(key(2));
    expect(find(inner, "A1")).toEqual(outlineNode(2, 2, "A1"));
    expect(find(inner, "A2").level).toBe(3);
    expectValid(inner.doc);
  });

  test("the first node and a node whose predecessor is shallower cannot be indented", () => {
    expect(indent(sample(), key(1))).toBeNull();
    expect(indent(sample(), key(6))).toBeNull();
    expect(indent(sample(), key(99))).toBeNull();
  });

  test("outdent moves the node, with its subtree, to the end of its old parent's children", () => {
    const edit = need(outdent(sample(), key(2)));
    expect(names(edit)).toEqual(["1:A", "2:A2", "1:A1", "1:B", "1:C", "2:C1", "2:C2"]);
    const last = need(outdent(sample(), key(7)));
    expect(names(last)).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:C", "2:C1", "1:C2"]);
    expectValid(edit.doc);
  });

  test("a top-level node cannot be outdented", () => {
    expect(outdent(sample(), key(1))).toBeNull();
    expect(outdent(sample(), key(99))).toBeNull();
  });

  test("outdent of a parent carries its whole subtree one level up", () => {
    const deep: OutlineDoc = { entries: [], nodes: [outlineNode(1, 1, "R"), outlineNode(2, 2, "P"), outlineNode(3, 3, "P1"), outlineNode(4, 3, "P2"), outlineNode(5, 2, "Q")] };
    const edit = need(outdent(deep, key(2)));
    expect(names(edit)).toEqual(["1:R", "2:Q", "1:P", "2:P1", "2:P2"]);
    expectValid(edit.doc);
  });
});

describe("moving among the siblings, with the subtree", () => {
  test("down swaps with the next sibling's whole run", () => {
    expect(names(moveDown(sample(), key(1)))).toEqual(["1:B", "1:A", "2:A1", "2:A2", "1:C", "2:C1", "2:C2"]);
    expect(names(moveDown(sample(), key(4)))).toEqual(["1:A", "2:A1", "2:A2", "1:C", "2:C1", "2:C2", "1:B"]);
    expect(names(moveDown(sample(), key(2)))).toEqual(["1:A", "2:A2", "2:A1", "1:B", "1:C", "2:C1", "2:C2"]);
  });

  test("up swaps with the previous sibling's whole run", () => {
    expect(names(moveUp(sample(), key(5)))).toEqual(["1:A", "2:A1", "2:A2", "1:C", "2:C1", "2:C2", "1:B"]);
    expect(names(moveUp(sample(), key(4)))).toEqual(["1:B", "1:A", "2:A1", "2:A2", "1:C", "2:C1", "2:C2"]);
    expect(names(moveUp(sample(), key(7)))).toEqual(["1:A", "2:A1", "2:A2", "1:B", "1:C", "2:C2", "2:C1"]);
  });

  test("the first sibling cannot go up, the last cannot go down, and a child never leaves its parent", () => {
    expect(moveUp(sample(), key(1))).toBeNull();
    expect(moveUp(sample(), key(2))).toBeNull();
    expect(moveDown(sample(), key(5))).toBeNull();
    expect(moveDown(sample(), key(3))).toBeNull();
    expect(moveDown(sample(), key(99))).toBeNull();
  });

  test("a parent's moved subtree keeps its internal order and the focus stays on the moved node", () => {
    const edit = need(moveDown(sample(), key(1)));
    expect(edit.focus).toBe(key(1));
    expectValid(edit.doc);
  });
});

describe("the whole vocabulary stays a valid document", () => {
  test("a long pseudo-random sequence of structural edits never breaks the shape rule", () => {
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    let doc = sample();
    let created = 100;
    for (let step = 0; step < 400; step += 1) {
      const target = doc.nodes[next(doc.nodes.length)]?.key ?? null;
      const op = next(7);
      let edit: OutlineEdit | null = null;
      if (target !== null && op === 0) edit = indent(doc, target);
      else if (target !== null && op === 1) edit = outdent(doc, target);
      else if (target !== null && op === 2) edit = moveUp(doc, target);
      else if (target !== null && op === 3) edit = moveDown(doc, target);
      else if (target !== null && op === 4 && doc.nodes.length > 3) edit = deleteNode(doc, target);
      else if (op === 5) edit = addItem(doc, target, key(created), "n");
      else if (target !== null) edit = addChild(doc, target, key(created), "n");
      created += 1;
      if (edit !== null) {
        doc = edit.doc;
        expectValid(doc);
      }
    }
  });
});

describe("the list of milestones", () => {
  const milestone = { id: 12, name: "Legacy", teamId: 4, teamName: "Delivery", estimateMd: 2, startDate: null, endDate: null };

  test("a new milestone goes to the end; a blank name is refused", () => {
    expect(addEntry(sample(), key(50), "  Ship ", 4)?.entries.map((entry) => entry.name)).toEqual([null, "Build", "Ship"]);
    expect(addEntry(sample(), key(50), "   ", 4)).toBeNull();
  });

  test("linking adds the milestone once, at the end, keeping its own name", () => {
    const doc = linkMilestone(sample(), key(50), milestone);
    expect(doc?.entries.at(-1)).toMatchObject({ milestoneId: 12, name: null, teamId: null, milestone });
    expect(linkMilestone(doc as OutlineDoc, key(51), milestone)).toBeNull();
  });

  test("a rename is a pending name; typing the milestone's own name clears it; a new entry's name is its name", () => {
    const linked: OutlineDoc = { entries: [outlineEntry(901, { milestoneId: 11, milestone: { ...milestone, id: 11, name: "Design" } })], nodes: [] };
    const renamed = renameEntry(linked, E1, "Design v2");
    expect(renamed?.entries[0].name).toBe("Design v2");
    expect(renameEntry(renamed as OutlineDoc, E1, "Design")?.entries[0].name).toBeNull();
    expect(renameEntry(linked, E1, "Design")).toBeNull();
    expect(renameEntry(sample(), E2, "Compile")?.entries[1].name).toBe("Compile");
    expect(renameEntry(sample(), E2, "")).toBeNull();
  });

  test("the team is a new entry's only", () => {
    expect(setEntryTeam(sample(), E2, 9)?.entries[1].teamId).toBe(9);
    expect(setEntryTeam(sample(), E2, 4)).toBeNull();
    expect(setEntryTeam(sample(), E1, 9)).toBeNull();
  });

  test("the order changes by one place and stops at the ends", () => {
    expect(moveEntry(sample(), E2, -1)?.entries.map((entry) => entry.key)).toEqual([E2, E1]);
    expect(moveEntry(sample(), E1, 1)?.entries.map((entry) => entry.key)).toEqual([E2, E1]);
    expect(moveEntry(sample(), E1, -1)).toBeNull();
    expect(moveEntry(sample(), E2, 1)).toBeNull();
  });

  test("removing an entry unassigns the leaves that pointed at it and leaves the rest", () => {
    const doc = removeEntry(sample(), E1);
    expect(doc?.entries.map((entry) => entry.key)).toEqual([E2]);
    const kinds = doc?.nodes.map((node) => node.entryKey ?? null);
    expect(kinds).toEqual([null, null, null, E2, null, null, null]);
    expect(doc?.nodes[1]).toMatchObject({ estimateMd: 3, priority: "MUST" });
    expect(removeEntry(sample(), key(99))).toBeNull();
  });
});
