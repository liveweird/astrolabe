import type { OutlineNode } from "../api/outline";

/**
 * The outline's arithmetic, in integer hundredths of a man-day so that 33 leaves of 0.01 total exactly 0.33. The reference is the server's
 * `OutlineKernels.rollUps` / `priorityFigures`; `outlineTotals.test.ts` pins both on the same hand-counted vectors. A won't-do leaf is left out of every sum.
 */

/** Man-days as hundredths (the document carries at most two decimals; rounding drops the float noise of `0.1 + 0.2`). */
export const toCenti = (md: number | null | undefined): number => (md == null ? 0 : Math.round(md * 100));

/** Hundredths back as man-days. */
export const fromCenti = (centi: number): number => centi / 100;

/** A node is a leaf when no deeper node follows it. */
export const isOutlineLeaf = (nodes: readonly OutlineNode[], index: number): boolean => index + 1 >= nodes.length || nodes[index + 1].level <= nodes[index].level;

/** Per node (document order): the sum in hundredths of the leaves' estimates at or under it, won't-do leaves left out. */
export function outlineRollUps(nodes: readonly OutlineNode[]): number[] {
  const sums = new Array<number>(nodes.length).fill(0);
  const parents = new Array<number>(nodes.length).fill(-1);
  const open: number[] = [];
  nodes.forEach((node, index) => {
    while (open.length > 0 && nodes[open[open.length - 1]].level >= node.level) open.pop();
    parents[index] = open.length > 0 ? open[open.length - 1] : -1;
    open.push(index);
  });
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    if (isOutlineLeaf(nodes, index) && nodes[index].wontDo !== true) sums[index] = toCenti(nodes[index].estimateMd);
    if (parents[index] >= 0) sums[parents[index]] += sums[index];
  }
  return sums;
}

/** Hundredths by priority; `none` is the leaves without one. */
export interface PriorityCenti {
  must: number;
  should: number;
  could: number;
  none: number;
}

const SLOT = { MUST: "must", SHOULD: "should", COULD: "could" } as const;

/** Each list entry's assigned leaves' hundredths by priority; an entry no leaf is assigned to is absent. */
export function outlinePriorityFigures(nodes: readonly OutlineNode[]): Map<string, PriorityCenti> {
  const figures = new Map<string, PriorityCenti>();
  nodes.forEach((node, index) => {
    if (!isOutlineLeaf(nodes, index) || node.entryKey == null) return;
    const entry = figures.get(node.entryKey) ?? { must: 0, should: 0, could: 0, none: 0 };
    entry[node.priority == null ? "none" : SLOT[node.priority]] += toCenti(node.estimateMd);
    figures.set(node.entryKey, entry);
  });
  return figures;
}
