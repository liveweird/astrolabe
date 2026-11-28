import type { OutlineBlocker, OutlineEntry, OutlineMilestone, OutlinePreview, ProjectOutline } from "../api/outline";
import type { OutlineDoc } from "./outlineEdit";
import { fromCenti, isOutlineLeaf, outlinePriorityFigures, toCenti } from "./outlineTotals";

/**
 * The page's view of a draft that has moved ahead of the server's answer (`outlines.md` "Autosave exceptions"): while edits are unsaved or saved but not yet
 * read back, the figures, the missing list and the list of unnamed milestones are local arithmetic over the local document (`outlineTotals.ts`, the twin
 * of the server's kernel); the apply's preview stays the server's. The kinds the client cannot judge (a deleted team, a name clash with another milestone)
 * are the server's last verdict, kept for the entries that still exist.
 */

/** A milestone's estimate reaches the cap when its hundredths do (1,000,000.00 man-days). */
const TOO_LARGE_CENTI = 100_000_000;
const SERVER_ONLY = new Set<OutlineBlocker["kind"]>(["ENTRY_TEAM_GONE", "ENTRY_NAME_DUPLICATE", "ENTRY_NAME_TAKEN"]);
const BLOCKER_CAP = 200;

const NO_FIGURES = { must: 0, should: 0, could: 0, none: 0 };

function figures(centi: { must: number; should: number; could: number; none: number } | undefined) {
  return centi === undefined ? NO_FIGURES : { must: fromCenti(centi.must), should: fromCenti(centi.should), could: fromCenti(centi.could), none: fromCenti(centi.none) };
}

function blockersOf(server: ProjectOutline, doc: OutlineDoc, entries: readonly OutlineEntry[], sums: ReadonlyMap<string, number>): OutlineBlocker[] {
  const blockers: OutlineBlocker[] = [];
  if (doc.nodes.length === 0) blockers.push({ kind: "OUTLINE_EMPTY" });
  doc.nodes.forEach((node, index) => {
    if (!isOutlineLeaf(doc.nodes, index)) return;
    if (node.entryKey == null && node.wontDo !== true) blockers.push({ kind: "LEAF_UNASSIGNED", nodeKey: node.key });
    else if (node.entryKey != null && node.estimateMd == null) blockers.push({ kind: "LEAF_WITHOUT_ESTIMATE", nodeKey: node.key });
  });
  for (const entry of entries) {
    if (entry.milestoneId === null && entry.teamId === null) blockers.push({ kind: "ENTRY_WITHOUT_TEAM", entryKey: entry.key });
    if (entry.milestoneId !== null && entry.gone) blockers.push({ kind: "ENTRY_MILESTONE_GONE", entryKey: entry.key });
    if ((sums.get(entry.key) ?? 0) >= TOO_LARGE_CENTI) blockers.push({ kind: "ENTRY_ESTIMATE_TOO_LARGE", entryKey: entry.key });
  }
  const keys = new Set(entries.map((entry) => entry.key));
  for (const blocker of server.preview.blockers) if (SERVER_ONLY.has(blocker.kind) && blocker.entryKey != null && keys.has(blocker.entryKey)) blockers.push(blocker);
  return blockers;
}

function previewOf(server: ProjectOutline, doc: OutlineDoc, entries: readonly OutlineEntry[], teamNames: ReadonlyMap<number, string>): OutlinePreview {
  const figuresByEntry = outlinePriorityFigures(doc.nodes);
  const sums = new Map([...figuresByEntry].map(([key, f]) => [key, f.must + f.should + f.could + f.none]));
  const blockers = blockersOf(server, doc, entries, sums);
  const counts = new Map<OutlineBlocker["kind"], number>();
  for (const blocker of blockers) counts.set(blocker.kind, (counts.get(blocker.kind) ?? 0) + 1);
  let leafCount = 0;
  let wontDo = 0;
  let unassigned = 0;
  let unassignedCount = 0;
  const assigned = { must: 0, should: 0, could: 0, none: 0 };
  doc.nodes.forEach((node, index) => {
    if (!isOutlineLeaf(doc.nodes, index)) return;
    leafCount += 1;
    if (node.wontDo === true) wontDo += toCenti(node.estimateMd);
    else if (node.entryKey == null) {
      unassigned += toCenti(node.estimateMd);
      unassignedCount += 1;
    } else assigned[node.priority == null ? "none" : (node.priority.toLowerCase() as "must" | "should" | "could")] += toCenti(node.estimateMd);
  });
  return {
    ...server.preview,
    ready: blockers.length === 0,
    blockers: blockers.slice(0, BLOCKER_CAP),
    blockerCounts: [...counts].map(([kind, count]) => ({ kind, count })),
    blockersTruncated: blockers.length > BLOCKER_CAP,
    creates: entries
      .filter((entry) => entry.milestoneId === null)
      .map((entry) => ({ entryKey: entry.key, name: entry.name ?? "", teamId: entry.teamId, teamName: entry.teamId === null ? null : (teamNames.get(entry.teamId) ?? null), estimateMd: fromCenti(sums.get(entry.key) ?? 0) })),
    kept: entries
      .filter((entry) => entry.milestone !== null && !figuresByEntry.has(entry.key))
      .map((entry) => ({ entryKey: entry.key, milestoneId: entry.milestoneId ?? 0, name: entry.name ?? entry.milestone?.name ?? "", estimateMd: entry.milestone?.estimateMd ?? 0, reason: "NOTHING_ASSIGNED" as const })),
    updates: server.preview.updates.filter((update) => entries.some((entry) => entry.key === update.entryKey)),
    totals: {
      leafCount,
      assignedMd: fromCenti(assigned.must + assigned.should + assigned.could + assigned.none),
      wontDoMd: fromCenti(wontDo),
      unassignedMd: fromCenti(unassigned),
      unassignedCount,
      byPriority: figures(assigned),
    },
  };
}

/** The project's milestones the list does not name: the server's, plus those the local list let go of, minus those it linked. */
function unlistedOf(server: ProjectOutline, entries: readonly OutlineEntry[]): OutlineMilestone[] {
  const known = new Map<number, OutlineMilestone>();
  for (const milestone of server.unlisted) known.set(milestone.id, milestone);
  for (const entry of server.entries) if (entry.milestone !== null) known.set(entry.milestone.id, entry.milestone);
  for (const linked of entries) if (linked.milestone !== null) known.set(linked.milestone.id, linked.milestone);
  const named = new Set(entries.flatMap((entry) => (entry.milestoneId === null ? [] : [entry.milestoneId])));
  return [...known.values()].filter((milestone) => !named.has(milestone.id));
}

/** The server's document with the local draft laid over it: the local list and tree, their figures, the missing list and the unlisted milestones. */
export function localOutline(server: ProjectOutline, doc: OutlineDoc, teamNames: ReadonlyMap<number, string>): ProjectOutline {
  const byEntry = outlinePriorityFigures(doc.nodes);
  const entries = doc.entries.map((entry) => ({ ...entry, byPriority: figures(byEntry.get(entry.key)) }));
  return { ...server, entries, nodes: [...doc.nodes], unlisted: unlistedOf(server, entries), preview: previewOf(server, doc, entries, teamNames) };
}
