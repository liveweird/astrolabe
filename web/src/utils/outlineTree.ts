import type { OutlineEntry, OutlineNode } from "../api/outline";
import { isOutlineLeaf } from "./outlineTotals";

/** One node of the flat document as the tree needs it: where it hangs and its place among its siblings. */
export interface OutlineRow {
  /** The index in the document. */
  index: number;
  node: OutlineNode;
  leaf: boolean;
  /** The index of the parent node, -1 at the top. */
  parent: number;
  /** 1-based place among the siblings, and how many there are (`aria-posinset`, `aria-setsize`). */
  posInSet: number;
  setSize: number;
}

/** Every node as a row: parent, leaf and sibling place from the levels alone (the document cannot hold a cycle or an orphan). */
export function outlineRows(nodes: readonly OutlineNode[]): OutlineRow[] {
  const rows: OutlineRow[] = [];
  const open: number[] = [];
  const children = new Map<number, number[]>();
  nodes.forEach((node, index) => {
    while (open.length > 0 && nodes[open[open.length - 1]].level >= node.level) open.pop();
    const parent = open.length > 0 ? open[open.length - 1] : -1;
    const siblings = children.get(parent) ?? [];
    siblings.push(index);
    children.set(parent, siblings);
    rows.push({ index, node, leaf: isOutlineLeaf(nodes, index), parent, posInSet: siblings.length, setSize: 0 });
    open.push(index);
  });
  for (const row of rows) row.setSize = children.get(row.parent)?.length ?? 1;
  return rows;
}

/** The keys of the rows that have children: what a fold can close. */
export const outlineParentKeys = (rows: readonly OutlineRow[]): string[] => rows.filter((row) => !row.leaf).map((row) => row.node.key);

/** The rows a fold state shows, in order: everything under a collapsed node is skipped. */
export function visibleOutlineRows(rows: readonly OutlineRow[], collapsed: ReadonlySet<string>): OutlineRow[] {
  const shown: OutlineRow[] = [];
  let hiddenUnder: number | null = null;
  for (const row of rows) {
    if (hiddenUnder !== null) {
      if (row.node.level > hiddenUnder) continue;
      hiddenUnder = null;
    }
    shown.push(row);
    if (collapsed.has(row.node.key) && !row.leaf) hiddenUnder = row.node.level;
  }
  return shown;
}

/** The keys of a node's ancestors, nearest first (empty for an unknown key). */
export function outlineAncestorKeys(rows: readonly OutlineRow[], key: string): string[] {
  const keys: string[] = [];
  let at = rows.find((row) => row.node.key === key)?.parent ?? -1;
  while (at >= 0) {
    keys.push(rows[at].node.key);
    at = rows[at].parent;
  }
  return keys;
}

/** The columns of the tree grid, the roving stop's `c`. */
export const OUTLINE_COLUMNS = { name: 0, estimate: 1, priority: 2, milestone: 3, menu: 4 } as const;

/** The label a list entry carries wherever a leaf names it: its pending rename or new name, else the milestone's own, else `deleted` (a link whose milestone is gone). */
export const outlineEntryLabel = (entry: OutlineEntry, deleted: string): string => entry.name ?? entry.milestone?.name ?? deleted;

/** A request to focus a row from outside (the missing list): `n` makes the same key requestable twice. */
export interface OutlineFocusRequest {
  kind: "node" | "entry";
  key: string;
  n: number;
  /** The column to focus (the name by default); `edit` says an editor opens there and takes the focus itself. */
  c?: number;
  edit?: boolean;
}
