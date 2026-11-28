import type { OutlineEntry, OutlineNode, ProjectOutline } from "../api/outline";

/** A key in the shape the server demands (a lower-case UUID), made from a small number so tests read `key(3)`. */
export const outlineNodeKey = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** One node of the flat document. */
export function outlineNode(n: number, level: number, name: string, over: Partial<OutlineNode> = {}): OutlineNode {
  return { key: outlineNodeKey(n), level, name, ...over };
}

const NONE = { must: 0, should: 0, could: 0, none: 0 };

/** One list entry: new by default (a `name`), linked when given a `milestone`. */
export function outlineEntry(n: number, over: Partial<OutlineEntry> = {}): OutlineEntry {
  return { key: outlineNodeKey(n), milestoneId: null, name: null, teamId: null, milestone: null, gone: false, byPriority: NONE, ...over };
}

export const emptyOutlinePreview: ProjectOutline["preview"] = {
  hash: "0".repeat(64),
  ready: true,
  blockers: [],
  blockerCounts: [],
  blockersTruncated: false,
  creates: [],
  updates: [],
  kept: [],
  totals: { leafCount: 0, assignedMd: 0, wontDoMd: 0, unassignedMd: 0, unassignedCount: 0, byPriority: NONE },
};

/** A project's outline as `GET /projects/{id}/outline` answers it; the parts a test does not care about are empty. */
export function outlineDocument(over: Partial<ProjectOutline> = {}): ProjectOutline {
  return {
    projectId: 7,
    exists: true,
    revision: 3,
    appliedRevision: null,
    can: { edit: true, apply: true },
    entries: [],
    nodes: [],
    unlisted: [],
    unlistedTruncated: false,
    preview: emptyOutlinePreview,
    lastApplied: null,
    ...over,
  };
}
