import type { OutlineChanges, OutlineVersion } from "../api/outline";
import { outlineNode, outlineNodeKey } from "./outline";

type OutlineVersionSummary = OutlineVersion["version"];
type OutlineAppliedEntry = OutlineVersion["applied"][number];

const NONE = { must: 0, should: 0, could: 0, none: 0 };

/** One version's header as the list and the version read answer it. */
export function versionSummary(over: Partial<OutlineVersionSummary> = {}): OutlineVersionSummary {
  return {
    id: 31,
    projectId: 7,
    number: 1,
    fromRevision: 4,
    planRevision: 12,
    nodeCount: 4,
    leafCount: 3,
    entryCount: 2,
    createdCount: 1,
    updatedCount: 1,
    totalMd: 6.75,
    wontDoMd: 4,
    createdAt: Date.UTC(2026, 10, 28, 9, 30),
    createdBy: { userId: 1, name: "Ada Admin", personId: 3 },
    ...over,
  };
}

const applied = (n: number, over: Partial<OutlineAppliedEntry>): OutlineAppliedEntry => ({
  key: outlineNodeKey(n),
  action: "UNCHANGED",
  milestoneId: 100 + n,
  name: `Milestone ${n}`,
  nameFrom: null,
  teamName: "Delivery",
  estimateMd: 1,
  estimateFromMd: null,
  leafCount: 1,
  byPriority: NONE,
  ...over,
});

/** A frozen version: A > A1 (3 Must), A2 (1.5 Should) -> "Design" (updated, was 5); B (2.25 Could) -> "Build" (created); C1 4.00 set aside; "Legacy" not named. */
export function frozenVersion(over: Partial<OutlineVersion> = {}): OutlineVersion {
  return {
    version: versionSummary(),
    entries: [{ key: outlineNodeKey(901), milestoneId: 11 }, { key: outlineNodeKey(902), name: "Build", teamId: 4 }],
    nodes: [
      outlineNode(1, 1, "A"),
      outlineNode(2, 2, "A1", { estimateMd: 3, priority: "MUST", entryKey: outlineNodeKey(901) }),
      outlineNode(3, 2, "A2", { estimateMd: 1.5, priority: "SHOULD", entryKey: outlineNodeKey(901) }),
      outlineNode(4, 1, "B", { estimateMd: 2.25, priority: "COULD", entryKey: outlineNodeKey(902) }),
      outlineNode(5, 1, "C1", { estimateMd: 4, wontDo: true }),
    ],
    applied: [
      applied(901, { action: "UPDATED", milestoneId: 11, name: "Design", estimateMd: 4.5, estimateFromMd: 5, leafCount: 2, byPriority: { must: 3, should: 1.5, could: 0, none: 0 } }),
      applied(902, { action: "CREATED", milestoneId: 21, name: "Build", estimateMd: 2.25, leafCount: 1, byPriority: { must: 0, should: 0, could: 2.25, none: 0 } }),
    ],
    unlisted: [{ id: 12, name: "Legacy", teamName: "Delivery", estimateMd: 2, startDate: null, endDate: null }],
    unlistedCount: 1,
    ...over,
  };
}

/** The version above against a draft that renamed A2, moved its estimate, and grew the "Build" milestone. */
export function changesSince(over: Partial<OutlineChanges> = {}): OutlineChanges {
  return {
    versionId: 31,
    number: 1,
    projectId: 7,
    fromRevision: 4,
    revision: 6,
    unchanged: false,
    nodes: [
      {
        key: outlineNodeKey(3),
        kinds: ["RENAMED", "ESTIMATE"],
        nameFrom: "A2",
        nameTo: "A2 renamed",
        estimateFrom: 1.5,
        estimateTo: 2,
        priorityFrom: "SHOULD",
        priorityTo: "SHOULD",
        assignmentFrom: { entryKey: outlineNodeKey(901), wontDo: false },
        assignmentTo: { entryKey: outlineNodeKey(901), wontDo: false },
      },
    ],
    entries: [
      {
        key: outlineNodeKey(901),
        kinds: ["FIGURES"],
        nameFrom: "Design",
        nameTo: "Design",
        figuresFrom: { must: 3, should: 1.5, could: 0, none: 0 },
        figuresTo: { must: 3, should: 2, could: 0, none: 0 },
        totalFromMd: 4.5,
        totalToMd: 5,
      },
      {
        key: outlineNodeKey(902),
        kinds: [],
        nameFrom: "Build",
        nameTo: "Build",
        figuresFrom: { must: 0, should: 0, could: 2.25, none: 0 },
        figuresTo: { must: 0, should: 0, could: 2.25, none: 0 },
        totalFromMd: 2.25,
        totalToMd: 2.25,
      },
    ],
    ...over,
  };
}
