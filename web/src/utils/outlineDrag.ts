import type { OutlineNode } from "../api/outline";
import { moveTo, parentPlace, subtreeEnd, type OutlineDoc } from "./outlineEdit";
import type { OutlineRow } from "./outlineTree";

/** A level indents by this much; nodes below `OUTLINE_INDENT_LEVELS` levels stop moving right (a very deep tree keeps its name column). The drag reads depth from the same width. */
export const OUTLINE_INDENT_PX = 16;
export const OUTLINE_INDENT_LEVELS = 12;

/** What a held row would do if it were let go now (`outlines-web.md` "Drag"): its place as a parent and an index, the level that is, and what the drop would cost. */
export interface DropPlan {
  /** The new parent's key; null at the top level. */
  parentKey: string | null;
  /** The place among the parent's children (0 = first). */
  index: number;
  level: number;
  /** How many children the parent has once the row is among them. */
  size: number;
  /** The gap among the other visible rows, 0 = above the first. */
  gap: number;
  /** The levels the gap allows. */
  minLevel: number;
  maxLevel: number;
  /** The parent is a leaf that carries an estimate, priority or assignment, which the drop clears. */
  lostFrom: string | null;
  /** The row would end up exactly where it is. */
  unchanged: boolean;
}

/** The gap the pointer is in among rows: how many rows' midpoints lie above it (0 = above the first, `rects.length` = below the last). */
export function gapAt(rects: readonly { top: number; bottom: number }[], y: number): number {
  let gap = 0;
  for (const rect of rects) if ((rect.top + rect.bottom) / 2 < y) gap += 1;
  return gap;
}

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/**
 * Where the row `key` (with its subtree) lands when it is let go in the gap `gap` among the OTHER visible rows (`shown` without the row's own run), the
 * pointer `dx` pixels from where it was picked up: the usual tree projection. The level is the row's own plus the offset in indent steps, clamped to what the
 * gap allows (at most one deeper than the row above it, at least the level of the row below it, so that row keeps its parent); a collapsed row above takes the
 * drop after its whole subtree or, a level deeper, as its last child. The levels beside a gap cannot contradict each other and a gap is never in the row's own
 * subtree (those rows are not among the others), so the plan is always a drop `moveTo` accepts. `null` for an unknown key.
 */
export function projectDrop(
  doc: OutlineDoc,
  shown: readonly OutlineRow[],
  key: string,
  gap: number,
  dx: number,
  indentPx = OUTLINE_INDENT_PX,
): DropPlan | null {
  const { nodes } = doc;
  const at = nodes.findIndex((node) => node.key === key);
  if (at < 0) return null;
  const end = subtreeEnd(nodes, at);
  const others = shown.filter((row) => row.index < at || row.index >= end);
  const g = clamp(Math.trunc(gap), 0, others.length);
  const before = others[g - 1];
  const after = others[g];
  const minLevel = after?.node.level ?? 1;
  const maxLevel = before === undefined ? 1 : before.node.level + 1;
  if (minLevel > maxLevel) return null;
  const level = clamp(nodes[at].level + Math.round(dx / indentPx), minLevel, maxLevel);
  // In the document without the run: the drop is before the row below the gap (so after the whole subtree of a collapsed row above it), or at the end.
  const rest = [...nodes.slice(0, at), ...nodes.slice(end)];
  const position = after === undefined ? rest.length : after.index - (after.index >= end ? end - at : 0);
  let parent = position - 1;
  while (parent >= 0 && rest[parent].level >= level) parent -= 1;
  let index = 0;
  let size = 1;
  for (let next = parent + 1; next < rest.length && rest[next].level >= level; next += 1) {
    if (rest[next].level !== level) continue;
    size += 1;
    if (next < position) index += 1;
  }
  const parentKey = parent < 0 ? null : rest[parent].key;
  const moved = moveTo(doc, key, parentKey, index);
  const here = parentPlace(nodes, key);
  return {
    parentKey,
    index,
    level,
    size,
    gap: g,
    minLevel,
    maxLevel,
    lostFrom: moved?.lostFrom ?? null,
    unchanged: moved === null && here?.parentKey === parentKey && here.index === index,
  };
}

/** The keys of a node and everything under it: what a held row carries. */
export function runKeys(nodes: readonly OutlineNode[], key: string): ReadonlySet<string> {
  const at = nodes.findIndex((node) => node.key === key);
  return new Set(at < 0 ? [] : nodes.slice(at, subtreeEnd(nodes, at)).map((node) => node.key));
}
