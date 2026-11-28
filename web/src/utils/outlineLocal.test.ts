import { describe, expect, test } from "vitest";
import { outlineEntry, outlineNode, outlineNodeKey } from "../test/outline";
import { E1, E2, milestone, vectorOne } from "../test/outlinePage";
import { assignLeaf, removeEntry, setEstimate, type OutlineDoc } from "./outlineEdit";
import { localOutline } from "./outlineLocal";

const NAMES = new Map([[4, "Delivery"]]);
const docOf = (outline: ReturnType<typeof vectorOne>): OutlineDoc => ({ entries: outline.entries, nodes: outline.nodes });

describe("the local view of a draft", () => {
  test("the plan's first vector: the figures by priority, the totals and the one blocker, as the server counted them", () => {
    const server = vectorOne();
    const local = localOutline(server, docOf(server), NAMES);
    expect(local.entries.map((entry) => entry.byPriority)).toEqual(server.entries.map((entry) => entry.byPriority));
    expect(local.preview.totals).toEqual(server.preview.totals);
    expect(local.preview.blockers).toEqual([{ kind: "LEAF_UNASSIGNED", nodeKey: outlineNodeKey(7) }]);
    expect(local.preview.blockerCounts).toEqual([{ kind: "LEAF_UNASSIGNED", count: 1 }]);
    expect(local.preview.ready).toBe(false);
    expect(local.preview.creates).toEqual([{ entryKey: E2, name: "Build", teamId: 4, teamName: "Delivery", estimateMd: 2.25 }]);
    expect(local.unlisted.map((item) => item.name)).toEqual(["Legacy"]);
  });

  test("an edit moves the figures and the verdict at once: an assignment without an estimate blocks, a won't do does not", () => {
    const server = vectorOne();
    const assigned = assignLeaf(docOf(server), outlineNodeKey(7), { entryKey: E2 });
    const noEstimate = localOutline(server, assigned?.doc as OutlineDoc, NAMES);
    expect(noEstimate.preview.blockers).toEqual([{ kind: "LEAF_WITHOUT_ESTIMATE", nodeKey: outlineNodeKey(7) }]);
    const estimated = setEstimate(assigned?.doc as OutlineDoc, outlineNodeKey(7), 0.75);
    const local = localOutline(server, estimated?.doc as OutlineDoc, NAMES);
    expect(local.preview.ready).toBe(true);
    expect(local.entries[1].byPriority).toEqual({ must: 0, should: 0, could: 2.25, none: 0.75 });
    expect(local.preview.totals).toMatchObject({ assignedMd: 7.5, unassignedCount: 0, wontDoMd: 4 });
    const wont = localOutline(server, assignLeaf(docOf(server), outlineNodeKey(7), "wontDo")?.doc as OutlineDoc, NAMES);
    expect(wont.preview.ready).toBe(true);
  });

  test("0.1 + 0.2 is 0.3 and 33 leaves of 0.01 are 0.33; a sum of 1,000,000.00 blocks", () => {
    const server = vectorOne({ nodes: [], entries: [outlineEntry(901, { name: "Build", teamId: 4 })] });
    const leaves = (values: number[]): OutlineDoc => ({
      entries: server.entries,
      nodes: values.map((md, index) => outlineNode(index + 1, 1, `n${index}`, { estimateMd: md, entryKey: E1 })),
    });
    expect(localOutline(server, leaves([0.1, 0.2]), NAMES).entries[0].byPriority.none).toBeCloseTo(0.3, 10);
    expect(localOutline(server, leaves(new Array<number>(33).fill(0.01)), NAMES).entries[0].byPriority.none).toBeCloseTo(0.33, 10);
    const large = localOutline(server, leaves([999_999.99]), NAMES);
    expect(large.preview.blockers).toEqual([]);
    expect(localOutline(server, leaves([999_999.99, 0.01]), NAMES).preview.blockers).toEqual([{ kind: "ENTRY_ESTIMATE_TOO_LARGE", entryKey: E1 }]);
  });

  test("an empty tree, a new entry without a team, and a deleted milestone block; the server-only kinds are kept for the entries that remain", () => {
    const base = vectorOne({
      entries: [outlineEntry(901, { milestoneId: 13, milestone: null, gone: true }), outlineEntry(902, { name: "Build", teamId: null })],
      nodes: [],
    });
    base.preview.blockers = [{ kind: "ENTRY_NAME_TAKEN", entryKey: E2 }, { kind: "ENTRY_TEAM_GONE", entryKey: outlineNodeKey(999) }];
    const local = localOutline(base, docOf(base), NAMES);
    expect(local.preview.blockers.map((blocker) => blocker.kind)).toEqual(["OUTLINE_EMPTY", "ENTRY_MILESTONE_GONE", "ENTRY_WITHOUT_TEAM", "ENTRY_NAME_TAKEN"]);
  });

  test("a linked entry with no leaf keeps its estimate (kept), and one removed from the list is unlisted again", () => {
    const server = vectorOne();
    const removed = removeEntry(docOf(server), E1) as OutlineDoc;
    const local = localOutline(server, removed, NAMES);
    expect(local.unlisted.map((item) => item.id).sort()).toEqual([11, 12]);
    const kept = localOutline(server, { entries: server.entries, nodes: [] }, NAMES);
    expect(kept.preview.kept).toEqual([{ entryKey: E1, milestoneId: 11, name: "Design", estimateMd: 5, reason: "NOTHING_ASSIGNED" }]);
    expect(milestone(11, "Design", 5).estimateMd).toBe(5);
  });
});
