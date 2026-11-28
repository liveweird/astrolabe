import type { OutlineEntry, OutlineMilestone, OutlineNode } from "../api/outline";

/**
 * The outline editor's operations on the document (`outlines-web.md` "Web"): PURE functions from a document to a document, so undo is a stack of documents and
 * every command is testable without a DOM. The document is the server's flat list (nodes in order, each with a `level`; the first is 1, each at most the
 * previous plus 1), so indent, outdent and "move with the subtree" are splices of one contiguous run and no operation can make a cycle or an orphan.
 * An operation answers the edit (the new document and the node that should hold the focus afterwards), or `null` when it does not apply (nothing to
 * move past, a cap reached): the caller then changes nothing and says so.
 */

export interface OutlineDoc {
  entries: readonly OutlineEntry[];
  nodes: readonly OutlineNode[];
}

export interface OutlineEdit {
  doc: OutlineDoc;
  /** The key of the node the focus follows. */
  focus: string | null;
  /** An indent that made a leaf a parent took its estimate, priority and assignment away: the key of that node. */
  lostFrom?: string;
}

/** What a leaf is assigned to: a list entry, won't do, or nothing yet. */
export type OutlineTarget = { entryKey: string } | "wontDo" | null;

/** The server's caps (`OutlineValidation`): at most this many nodes and list entries. */
const OUTLINE_MAX_NODES = 1000;
const OUTLINE_MAX_ENTRIES = 100;
/** The longest name, in characters (node and entry alike). */
export const OUTLINE_MAX_NAME = 100;

const ZERO = { must: 0, should: 0, could: 0, none: 0 };

const indexOfKey = (nodes: readonly OutlineNode[], key: string): number => nodes.findIndex((node) => node.key === key);

/** The index after the last descendant of the node at `index` (the end of the contiguous run a move carries). */
export function subtreeEnd(nodes: readonly OutlineNode[], index: number): number {
  let end = index + 1;
  while (end < nodes.length && nodes[end].level > nodes[index].level) end += 1;
  return end;
}

type LeafField = "estimateMd" | "priority" | "entryKey" | "wontDo" | "note";

/** The node without the given fields. */
function without(node: OutlineNode, ...fields: LeafField[]): OutlineNode {
  const copy = { ...node };
  for (const field of fields) delete copy[field];
  return copy;
}

const hasLeafFields = (node: OutlineNode): boolean => node.estimateMd != null || node.priority != null || node.entryKey != null || node.wontDo === true;

/** The node without what only a leaf carries. */
const withoutLeafFields = (node: OutlineNode): OutlineNode => without(node, "estimateMd", "priority", "entryKey", "wontDo");

/** Whitespace, a Unicode format character (zero-width space and joiners, BOM, bidi marks) or one of the fillers that render as nothing: the server's `isInvisible`. */
const INVISIBLE_ONLY = /^[\s\p{Cf}\u115F\u1160\u3164\uFFA0\u2800]*$/u;

/** C0 and C1 controls and DEL: the server answers 400 for them in a name. */
// eslint-disable-next-line no-control-regex -- the server refuses control characters in a name; a paste may carry them
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;

/**
 * A name as the server takes it (`sanitizeSingleLine`): controls (C0, DEL, C1) become spaces, the ends are trimmed, a name of only invisible characters is
 * empty, and it is cut to 100 UTF-16 units (the server's count) without splitting a surrogate pair.
 * @public a unit test calls it directly (knip's production run sees no importer)
 */
export function cleanOutlineName(text: string): string {
  const trimmed = text.replace(CONTROLS, " ").trim();
  if (INVISIBLE_ONLY.test(trimmed)) return "";
  const cut = trimmed.slice(0, OUTLINE_MAX_NAME);
  const last = cut.charCodeAt(cut.length - 1);
  return (last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut).trim();
}

const edit = (nodes: readonly OutlineNode[], doc: OutlineDoc, focus: string | null, extra: Partial<OutlineEdit> = {}): OutlineEdit => ({ doc: { ...doc, nodes }, focus, ...extra });

/** A new item below the node (after its whole subtree, at its level); with no node, at the end of the top level. */
export function addItem(doc: OutlineDoc, afterKey: string | null, key: string, name: string): OutlineEdit | null {
  if (doc.nodes.length >= OUTLINE_MAX_NODES) return null;
  const at = afterKey === null ? -1 : indexOfKey(doc.nodes, afterKey);
  if (afterKey !== null && at < 0) return null;
  const level = at < 0 ? 1 : doc.nodes[at].level;
  const end = at < 0 ? doc.nodes.length : subtreeEnd(doc.nodes, at);
  return edit([...doc.nodes.slice(0, end), { key, level, name }, ...doc.nodes.slice(end)], doc, key);
}

/** A new sub-item, last among the node's children. A leaf that gains its first child hands its estimate, priority and assignment to it. */
export function addChild(doc: OutlineDoc, parentKey: string, key: string, name: string): OutlineEdit | null {
  const at = indexOfKey(doc.nodes, parentKey);
  if (at < 0 || doc.nodes.length >= OUTLINE_MAX_NODES) return null;
  const parent = doc.nodes[at];
  const end = subtreeEnd(doc.nodes, at);
  const first = end === at + 1;
  // The leaf's fields and its note move to the first child (they are not copied: the parent keeps its name only).
  const child: OutlineNode = first ? { ...parent, key, level: parent.level + 1, name } : { key, level: parent.level + 1, name };
  const nodes = [...doc.nodes.slice(0, end), child, ...doc.nodes.slice(end)];
  if (first) nodes[at] = without(withoutLeafFields(parent), "note");
  return edit(nodes, doc, key);
}

function change(doc: OutlineDoc, key: string, fn: (node: OutlineNode, leaf: boolean) => OutlineNode): OutlineEdit | null {
  const at = indexOfKey(doc.nodes, key);
  if (at < 0) return null;
  const leaf = subtreeEnd(doc.nodes, at) === at + 1;
  const next = fn(doc.nodes[at], leaf);
  if (next === doc.nodes[at]) return null;
  return edit(doc.nodes.map((node, index) => (index === at ? next : node)), doc, key);
}

export function renameNode(doc: OutlineDoc, key: string, name: string): OutlineEdit | null {
  const clean = cleanOutlineName(name);
  return clean === "" ? null : change(doc, key, (node) => (node.name === clean ? node : { ...node, name: clean }));
}

/** A leaf's estimate in man-days (two decimals; `null` clears it). A parent has none. */
export function setEstimate(doc: OutlineDoc, key: string, md: number | null): OutlineEdit | null {
  const value = md === null ? null : Math.round(md * 100) / 100;
  return change(doc, key, (node, leaf) => {
    if (!leaf || (node.estimateMd ?? null) === value) return node;
    return value === null ? without(node, "estimateMd") : { ...node, estimateMd: value };
  });
}

export function setPriority(doc: OutlineDoc, key: string, priority: OutlineNode["priority"]): OutlineEdit | null {
  return change(doc, key, (node, leaf) => {
    if (!leaf || (node.priority ?? null) === (priority ?? null)) return node;
    return priority == null ? without(node, "priority") : { ...node, priority };
  });
}

function assigned(node: OutlineNode, target: OutlineTarget): OutlineNode {
  const { entryKey, wontDo } = node;
  const same = target === null ? entryKey == null && wontDo !== true : target === "wontDo" ? wontDo === true : entryKey === target.entryKey && wontDo !== true;
  if (same) return node;
  const rest = without(node, "entryKey", "wontDo");
  return target === null ? rest : target === "wontDo" ? { ...rest, wontDo: true } : { ...rest, entryKey: target.entryKey };
}

/** Where a leaf goes: a list entry, won't do, or (null) nowhere yet. */
export function assignLeaf(doc: OutlineDoc, key: string, target: OutlineTarget): OutlineEdit | null {
  return change(doc, key, (node, leaf) => (leaf ? assigned(node, target) : node));
}

/** Every leaf at or under the node goes to the same place ("Assign all below"). */
export function assignBelow(doc: OutlineDoc, key: string, target: OutlineTarget): OutlineEdit | null {
  const at = indexOfKey(doc.nodes, key);
  if (at < 0) return null;
  const end = subtreeEnd(doc.nodes, at);
  let touched = false;
  const nodes = doc.nodes.map((node, index) => {
    if (index < at || index >= end || subtreeEnd(doc.nodes, index) !== index + 1) return node;
    const next = assigned(node, target);
    touched ||= next !== node;
    return next;
  });
  return touched ? edit(nodes, doc, key) : null;
}

/** The node and everything under it go. The focus lands on what took its place, else on what is above. */
export function deleteNode(doc: OutlineDoc, key: string): OutlineEdit | null {
  const at = indexOfKey(doc.nodes, key);
  if (at < 0) return null;
  const end = subtreeEnd(doc.nodes, at);
  const nodes = [...doc.nodes.slice(0, at), ...doc.nodes.slice(end)];
  return edit(nodes, doc, (nodes[at] ?? nodes[at - 1])?.key ?? null);
}

const shifted = (nodes: readonly OutlineNode[], by: number): OutlineNode[] => nodes.map((node) => ({ ...node, level: node.level + by }));

/**
 * One level deeper, with the subtree, under the node above it (so it ends as that one's last child). A node that was a leaf and becomes a parent loses its
 * estimate, priority and assignment (`lostFrom`: announced, and undoable).
 */
export function indent(doc: OutlineDoc, key: string): OutlineEdit | null {
  const at = indexOfKey(doc.nodes, key);
  if (at <= 0 || doc.nodes[at - 1].level < doc.nodes[at].level) return null;
  const end = subtreeEnd(doc.nodes, at);
  const level = doc.nodes[at].level;
  const nodes = [...doc.nodes.slice(0, at), ...shifted(doc.nodes.slice(at, end), 1), ...doc.nodes.slice(end)];
  let parentAt = at - 1;
  while (doc.nodes[parentAt].level !== level) parentAt -= 1;
  const parent = doc.nodes[parentAt];
  // The node above was a leaf (the node followed it directly): now it has a child, so it carries no leaf fields.
  if (parentAt !== at - 1) return edit(nodes, doc, key);
  nodes[parentAt] = withoutLeafFields(parent);
  return edit(nodes, doc, key, hasLeafFields(parent) ? { lostFrom: parent.key } : {});
}

/** One level up, with the subtree: it moves to the end of its old parent's children (the siblings after it stay with the parent). */
export function outdent(doc: OutlineDoc, key: string): OutlineEdit | null {
  const at = indexOfKey(doc.nodes, key);
  if (at < 0 || doc.nodes[at].level <= 1) return null;
  const end = subtreeEnd(doc.nodes, at);
  const level = doc.nodes[at].level;
  let after = end;
  while (after < doc.nodes.length && doc.nodes[after].level >= level) after += 1;
  const run = shifted(doc.nodes.slice(at, end), -1);
  return edit([...doc.nodes.slice(0, at), ...doc.nodes.slice(end, after), ...run, ...doc.nodes.slice(after)], doc, key);
}

/** The index where the previous sibling's run starts, or -1 at the first child. */
function previousSiblingStart(nodes: readonly OutlineNode[], at: number): number {
  for (let index = at - 1; index >= 0 && nodes[index].level >= nodes[at].level; index -= 1) if (nodes[index].level === nodes[at].level) return index;
  return -1;
}

/** Swaps the node (with its subtree) with the sibling above it. */
export function moveUp(doc: OutlineDoc, key: string): OutlineEdit | null {
  const at = indexOfKey(doc.nodes, key);
  if (at < 0) return null;
  const start = previousSiblingStart(doc.nodes, at);
  if (start < 0) return null;
  const end = subtreeEnd(doc.nodes, at);
  return edit([...doc.nodes.slice(0, start), ...doc.nodes.slice(at, end), ...doc.nodes.slice(start, at), ...doc.nodes.slice(end)], doc, key);
}

/** Swaps the node (with its subtree) with the sibling below it. */
export function moveDown(doc: OutlineDoc, key: string): OutlineEdit | null {
  const at = indexOfKey(doc.nodes, key);
  if (at < 0) return null;
  const end = subtreeEnd(doc.nodes, at);
  if (end >= doc.nodes.length || doc.nodes[end].level !== doc.nodes[at].level) return null;
  const next = subtreeEnd(doc.nodes, end);
  return edit([...doc.nodes.slice(0, at), ...doc.nodes.slice(end, next), ...doc.nodes.slice(at, end), ...doc.nodes.slice(next)], doc, key);
}

/** The node's parent in the document: its key (null at the top) and its index among the parent's children, or null for an unknown key. */
export function parentPlace(nodes: readonly OutlineNode[], key: string): { parentKey: string | null; index: number } | null {
  const at = indexOfKey(nodes, key);
  if (at < 0) return null;
  const level = nodes[at].level;
  let index = 0;
  for (let before = at - 1; before >= 0 && nodes[before].level >= level; before -= 1) if (nodes[before].level === level) index += 1;
  let parent = at - 1;
  while (parent >= 0 && nodes[parent].level >= level) parent -= 1;
  return { parentKey: parent < 0 ? null : nodes[parent].key, index };
}

/**
 * The drag's drop: the node and its whole subtree go under `parentKey` (null: the top level) as its `index`-th child (0 = first, the child count = last). It is
 * the one operation a pointer needs; the keyboard's indent, outdent and move are the same splice by single steps. It answers `null` when the drop is into the
 * node itself or its own subtree, when the parent or the index is unknown, or when nothing would change. A leaf that gains its first child by it loses its
 * estimate, priority and assignment (`lostFrom`, the indent's rule: announced, undoable).
 */
export function moveTo(doc: OutlineDoc, key: string, parentKey: string | null, index: number): OutlineEdit | null {
  const at = indexOfKey(doc.nodes, key);
  if (at < 0 || !Number.isInteger(index) || index < 0) return null;
  const end = subtreeEnd(doc.nodes, at);
  const run = doc.nodes.slice(at, end);
  const rest = [...doc.nodes.slice(0, at), ...doc.nodes.slice(end)];
  const parentAt = parentKey === null ? -1 : indexOfKey(rest, parentKey);
  // An unknown parent, or the node itself or a node of its own subtree (those left `rest` with the run), is no place to drop.
  if (parentKey !== null && parentAt < 0) return null;
  const level = parentKey === null ? 1 : rest[parentAt].level + 1;
  const stop = parentKey === null ? rest.length : subtreeEnd(rest, parentAt);
  // The children's starts, in order; the new place is before the index-th, or at the end of the parent's subtree.
  const children: number[] = [];
  for (let next = parentAt + 1; next < stop; next += 1) if (rest[next].level === level) children.push(next);
  if (index > children.length) return null;
  const position = index < children.length ? children[index] : stop;
  const moved = shifted(run, level - run[0].level);
  const nodes = [...rest.slice(0, position), ...moved, ...rest.slice(position)];
  if (nodes.every((node, i) => node.key === doc.nodes[i].key && node.level === doc.nodes[i].level)) return null;
  // A parent that had no child was a leaf: now it has one, so it carries no leaf fields (the same rule as an indent).
  const parent = parentKey !== null && children.length === 0 ? rest[parentAt] : undefined;
  if (parent !== undefined) nodes[parentAt] = withoutLeafFields(parent);
  return edit(nodes, doc, key, parent !== undefined && hasLeafFields(parent) ? { lostFrom: parent.key } : {});
}

// ---- the list of milestones ----

const withEntries = (doc: OutlineDoc, entries: readonly OutlineEntry[]): OutlineDoc => ({ ...doc, entries });

/** A new milestone at the end of the list; its team is chosen before an apply (`null` for now). */
export function addEntry(doc: OutlineDoc, key: string, name: string, teamId: number | null): OutlineDoc | null {
  const clean = cleanOutlineName(name);
  if (clean === "" || doc.entries.length >= OUTLINE_MAX_ENTRIES) return null;
  return withEntries(doc, [...doc.entries, { key, milestoneId: null, name: clean, teamId, milestone: null, gone: false, byPriority: ZERO }]);
}

/** A milestone of the project that the list did not name, linked at the end of the list (it keeps its own name until a rename is typed). */
export function linkMilestone(doc: OutlineDoc, key: string, milestone: OutlineMilestone): OutlineDoc | null {
  if (doc.entries.length >= OUTLINE_MAX_ENTRIES || doc.entries.some((entry) => entry.milestoneId === milestone.id)) return null;
  return withEntries(doc, [...doc.entries, { key, milestoneId: milestone.id, name: null, teamId: null, milestone, gone: false, byPriority: ZERO }]);
}

function changeEntry(doc: OutlineDoc, key: string, fn: (entry: OutlineEntry) => OutlineEntry): OutlineDoc | null {
  const found = doc.entries.find((entry) => entry.key === key);
  if (found === undefined) return null;
  const next = fn(found);
  return next === found ? null : withEntries(doc, doc.entries.map((entry) => (entry === found ? next : entry)));
}

/** A new entry's name, or a linked entry's pending rename (typing the milestone's own name clears it: the entry follows the plan again). */
export function renameEntry(doc: OutlineDoc, key: string, name: string): OutlineDoc | null {
  const clean = cleanOutlineName(name);
  if (clean === "") return null;
  return changeEntry(doc, key, (entry) => {
    const own = entry.milestoneId !== null && entry.milestone?.name === clean ? null : clean;
    return entry.name === own ? entry : { ...entry, name: own };
  });
}

/** The team of a NEW entry (a linked milestone's team is not edited in the outline). */
export function setEntryTeam(doc: OutlineDoc, key: string, teamId: number | null): OutlineDoc | null {
  return changeEntry(doc, key, (entry) => (entry.milestoneId !== null || entry.teamId === teamId ? entry : { ...entry, teamId }));
}

export function moveEntry(doc: OutlineDoc, key: string, direction: -1 | 1): OutlineDoc | null {
  const at = doc.entries.findIndex((entry) => entry.key === key);
  const to = at + direction;
  if (at < 0 || to < 0 || to >= doc.entries.length) return null;
  const entries = [...doc.entries];
  [entries[at], entries[to]] = [entries[to], entries[at]];
  return withEntries(doc, entries);
}

/** The entry leaves the list; the leaves assigned to it are unassigned again. */
export function removeEntry(doc: OutlineDoc, key: string): OutlineDoc | null {
  if (!doc.entries.some((entry) => entry.key === key)) return null;
  const nodes = doc.nodes.map((node) => (node.entryKey === key ? assigned(node, null) : node));
  return { entries: doc.entries.filter((entry) => entry.key !== key), nodes };
}
