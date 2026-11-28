import { useCallback, useRef, useState } from "react";
import type { ParseKeys } from "i18next";
import { useTranslation } from "react-i18next";
import type { OutlineNode } from "../api/outline";
import type { OutlineCommand } from "../utils/outlineKeys";
import {
  addChild,
  addItem,
  assignBelow,
  assignLeaf,
  deleteNode,
  indent,
  moveDown,
  moveTo,
  moveUp,
  outdent,
  renameNode,
  setEstimate,
  setPriority,
  subtreeEnd,
  type OutlineDoc,
  type OutlineEdit,
  type OutlineTarget,
} from "../utils/outlineEdit";
import { parseOutlineEstimate } from "../utils/outlineEstimate";
import { OUTLINE_COLUMNS, outlineAncestorKeys, outlineRows, visibleOutlineRows, type OutlineFocusRequest } from "../utils/outlineTree";
import { newUuid } from "../utils/uuid";
import type { EditHow } from "../components/OutlineCellEditors";
import type { useOutlineFolds } from "./useOutlineFolds";

/** The cell being edited: `initial` is the first typed character (the text starts as it), else the cell's own text is selected; `fresh` is a row just added. */
export interface EditingCell {
  key: string;
  c: number;
  initial: string | null;
  fresh: boolean;
  /** For a row just added: the row the focus goes back to if the addition is taken back. */
  origin?: string | null;
}

/** What the draft gives the editor: the local document and the ways to change it. */
export interface EditableDraft {
  doc: OutlineDoc;
  /** The newest local document, read after a command that just changed it (before the next render). */
  latestDoc: () => OutlineDoc;
  commit: (doc: OutlineDoc) => void;
  undo: () => boolean;
  redo: () => boolean;
}

/** The toolbar's "Add item" button: where the focus goes when the tree has no row left to take it. */
const focusAddButton = () => document.querySelector<HTMLElement>("[data-outline-add]")?.focus();

const COLUMN_ORDER = [OUTLINE_COLUMNS.name, OUTLINE_COLUMNS.estimate, OUTLINE_COLUMNS.priority, OUTLINE_COLUMNS.milestone];

/**
 * The tree's commands and the state around them (`outlines-web.md` "The keys"): which cell is being edited, the one focus request the tree obeys, the page's
 * one polite announcement and the pending delete. Every command is a pure edit of the document (`utils/outlineEdit.ts`) committed to the draft; the focus
 * follows the node by key, and a move, an indent or a delete says what happened in the page's own words. The row, the menu, the toolbar and the keys all
 * call the same functions.
 */
export function useOutlineEditor({ draft, folds }: { draft: EditableDraft; folds: ReturnType<typeof useOutlineFolds> }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<EditingCell | null>(null);
  const [request, setRequest] = useState<OutlineFocusRequest | null>(null);
  const [current, setCurrent] = useState<{ key: string; c: number } | null>(null);
  const [announcement, setAnnouncement] = useState({ text: "", n: 0, at: 0 });
  /** Work that waits for the delete confirmation to be gone (Mantine's focus return would take the focus back from it). */
  const afterDialog = useRef<(() => void) | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const { doc } = draft;

  const say = useCallback((text: string) => setAnnouncement((prev) => ({ text, n: prev.n + 1, at: Date.now() })), []);
  const nameOf = (key: string, of: OutlineDoc = doc) => of.nodes.find((node) => node.key === key)?.name ?? "";
  const placeOf = (of: OutlineDoc, key: string) => outlineRows(of.nodes).find((row) => row.node.key === key);

  /** Focus follows the node by key: its ancestors open, then the tree focuses the cell (the column the focus was in by default). */
  const focus = (key: string, c?: number, edit = false) => {
    folds.open(outlineAncestorKeys(outlineRows(draft.doc.nodes), key));
    setRequest((prev) => ({ kind: "node", key, c: c ?? current?.c ?? OUTLINE_COLUMNS.name, edit, n: (prev?.n ?? 0) + 1 }));
  };

  /** Commits an edit and moves the focus. A null edit changed nothing: it says so (`refusal`) and keeps the document. */
  const apply = (result: OutlineEdit | null, message: (edit: OutlineEdit) => string, refusal: ParseKeys = "outline.say.cannot"): boolean => {
    if (result === null) {
      say(t(refusal));
      return false;
    }
    draft.commit(result.doc);
    folds.open(outlineAncestorKeys(outlineRows(result.doc.nodes), result.focus ?? ""));
    if (result.focus === null) focusAddButton();
    else setRequest((prev) => ({ kind: "node", key: result.focus ?? "", c: current?.c ?? OUTLINE_COLUMNS.name, n: (prev?.n ?? 0) + 1 }));
    say(message(result));
    return true;
  };

  const whereIs = (edit: OutlineEdit) => {
    const row = placeOf(edit.doc, edit.focus ?? "");
    return { name: nameOf(edit.focus ?? "", edit.doc), level: row?.node.level ?? 1, pos: row?.posInSet ?? 1, size: row?.setSize ?? 1 };
  };

  const startNew = (result: OutlineEdit | null, message: string, origin: string | null) => {
    if (result === null || result.focus === null) return say(t("outline.say.limit"));
    draft.commit(result.doc);
    folds.open(outlineAncestorKeys(outlineRows(result.doc.nodes), result.focus));
    setEditing({ key: result.focus, c: OUTLINE_COLUMNS.name, initial: null, fresh: true, origin });
    setRequest((prev) => ({ kind: "node", key: result.focus ?? "", c: OUTLINE_COLUMNS.name, edit: true, n: (prev?.n ?? 0) + 1 }));
    say(message);
  };

  const newName = () => t("outline.tree.newItem");
  const addBelow = (key: string | null) => startNew(addItem(doc, key, newUuid(), newName()), t("outline.say.added"), key);
  const addSub = (key: string) => {
    folds.open([key]);
    startNew(addChild(doc, key, newUuid(), newName()), t("outline.say.addedChild", { parent: nameOf(key) }), key);
  };

  /** How many nodes hang under the node. */
  const below = (key: string): number => {
    const at = doc.nodes.findIndex((node) => node.key === key);
    return at < 0 ? 0 : subtreeEnd(doc.nodes, at) - at - 1;
  };
  const doDelete = (key: string) => {
    const name = nameOf(key);
    const count = below(key);
    apply(deleteNode(doc, key), () => (count === 0 ? t("outline.say.deleted", { name }) : t("outline.say.deletedMany", { name, count })));
  };
  /** The confirmed delete: the document changes now, the focus moves once the dialog has finished closing. */
  const deleteConfirmed = (key: string) => {
    const name = nameOf(key);
    const count = below(key);
    const result = deleteNode(doc, key);
    if (result === null) return;
    draft.commit(result.doc);
    say(count === 0 ? t("outline.say.deleted", { name }) : t("outline.say.deletedMany", { name, count }));
    afterDialog.current = () => (result.focus === null ? focusAddButton() : focus(result.focus));
  };
  const requestDelete = (key: string) => {
    if (below(key) > 0) setPendingDelete(key);
    else doDelete(key);
  };

  const startEdit = (key: string, c: number, initial: string | null = null) => {
    const at = doc.nodes.findIndex((node) => node.key === key);
    if (at < 0 || (c !== OUTLINE_COLUMNS.name && subtreeEnd(doc.nodes, at) !== at + 1)) return;
    setEditing({ key, c, initial, fresh: false });
  };
  const stopEdit = (key: string, c: number) => {
    setEditing(null);
    focus(key, c);
  };

  const assign = (key: string, target: OutlineTarget) => apply(assignLeaf(doc, key, target), () => t("outline.say.assigned", { name: nameOf(key) }), "outline.say.nothingToChange");
  const assignAllBelow = (key: string, target: OutlineTarget) =>
    apply(assignBelow(doc, key, target), () => t("outline.say.assignedBelow", { name: nameOf(key) }), "outline.say.nothingToChange");
  const priority = (key: string, value: OutlineNode["priority"]) => apply(setPriority(doc, key, value), () => t("outline.say.priority", { name: nameOf(key) }), "outline.say.nothingToChange");

  /** What an edit that made a leaf a parent adds to its announcement: that the leaf's estimate, priority and assignment were cleared. */
  const lostNote = (edit: OutlineEdit) => (edit.lostFrom === undefined ? "" : ` ${t("outline.say.lost", { name: nameOf(edit.lostFrom) })}`);

  const move = (kind: "indent" | "outdent" | "up" | "down", key: string) => {
    const operation = { indent, outdent, up: moveUp, down: moveDown }[kind];
    apply(operation(doc, key), (edit) => {
      const place = whereIs(edit);
      return t(`outline.say.${kind}`, { name: place.name, level: place.level, pos: place.pos, size: place.size }) + lostNote(edit);
    });
  };

  /** A drag's drop (`outlines-web.md` "Drag"): the same pure edits and the same commit as the keys, said in the page's one status region. */
  const drop = (key: string, parentKey: string | null, index: number) =>
    apply(
      moveTo(doc, key, parentKey, index),
      (edit) => {
        const place = whereIs(edit);
        return t("outline.drag.dropped", { name: place.name, level: place.level, pos: place.pos, size: place.size }) + lostNote(edit);
      },
      "outline.drag.cannot",
    );

  /** The editable cells in reading order among the rows now visible: the name always, the other columns on a leaf. */
  const cellsAfter = (key: string, c: number, direction: 1 | -1) => {
    const shown = visibleOutlineRows(outlineRows(doc.nodes), folds.collapsed);
    const cells = shown.flatMap((row) => (row.leaf ? COLUMN_ORDER : [OUTLINE_COLUMNS.name]).map((column) => ({ key: row.node.key, c: column })));
    const at = cells.findIndex((cell) => cell.key === key && cell.c === c);
    return cells[at + direction];
  };

  /** An edit ended: the value goes into the document, then the editor moves on (Tab), opens the next sibling of a run of new rows (Enter), or hands the focus back. */
  const commitCell = (key: string, c: number, value: string, how: EditHow) => {
    const fresh = editing?.key === key && editing.fresh;
    let next: OutlineEdit | null;
    if (c === OUTLINE_COLUMNS.name) {
      if (value.trim() === "" && fresh) {
        setEditing(null);
        return doDelete(key);
      }
      next = renameNode(doc, key, value);
    } else if (c === OUTLINE_COLUMNS.estimate) {
      const md = parseOutlineEstimate(value);
      next = md === undefined ? null : setEstimate(doc, key, md);
    } else if (c === OUTLINE_COLUMNS.priority) {
      next = setPriority(doc, key, (value || null) as OutlineNode["priority"]);
    } else {
      next = assignLeaf(doc, key, value === "" ? null : value === "w" ? "wontDo" : { entryKey: value.slice(2) });
    }
    const after = next?.doc ?? doc;
    if (how === "enter" && fresh && c === OUTLINE_COLUMNS.name) {
      const sibling = addItem(after, key, newUuid(), newName());
      if (sibling !== null) {
        // Two steps of the history: Escape on the new row takes back the addition, not the name just typed.
        if (next !== null) draft.commit(next.doc);
        draft.commit(sibling.doc);
        setEditing({ key: sibling.focus ?? "", c: OUTLINE_COLUMNS.name, initial: null, fresh: true, origin: key });
        return say(t("outline.say.added"));
      }
    }
    if (next !== null) draft.commit(next.doc);
    const neighbour = how === "tab" || how === "shiftTab" ? cellsAfter(key, c, how === "tab" ? 1 : -1) : undefined;
    if (neighbour !== undefined) setEditing({ key: neighbour.key, c: neighbour.c, initial: null, fresh: false });
    else if (how === "blur") setEditing(null);
    else stopEdit(key, c);
  };

  const cancelEdit = (key: string, c: number) => {
    // Escape on a row just added takes the addition back (it is the last thing in the history).
    if (editing?.key === key && editing.fresh) {
      setEditing(null);
      draft.undo();
      say(t("outline.say.addCancelled"));
      return editing.origin == null ? undefined : focus(editing.origin, OUTLINE_COLUMNS.name);
    }
    stopEdit(key, c);
  };

  /** After an undo or redo the focused row may be gone: the focus goes to the row that took its place, else to the one above, else to "Add item". */
  const refocusAfterHistory = (before: OutlineDoc) => {
    const after = draft.latestDoc();
    const key = current?.key;
    if (key === undefined || after.nodes.some((node) => node.key === key)) return;
    const at = before.nodes.findIndex((node) => node.key === key);
    const near = after.nodes[Math.min(Math.max(at, 0), after.nodes.length - 1)];
    if (near === undefined) focusAddButton();
    else focus(near.key, current?.c);
  };
  const undo = () => {
    const before = draft.latestDoc();
    say(draft.undo() ? t("outline.say.undone") : t("outline.say.nothingToUndo"));
    refocusAfterHistory(before);
  };
  const redo = () => {
    const before = draft.latestDoc();
    say(draft.redo() ? t("outline.say.redone") : t("outline.say.nothingToRedo"));
    refocusAfterHistory(before);
  };

  /** A key the tree recognised, on the cell `key`/`c`. Answers whether the command was taken (the caller then stops the event). */
  const command = (cmd: OutlineCommand, key: string, c: number): boolean => {
    const leaf = (() => {
      const at = doc.nodes.findIndex((node) => node.key === key);
      return at >= 0 && subtreeEnd(doc.nodes, at) === at + 1;
    })();
    switch (cmd.kind) {
      case "edit":
        if (c > OUTLINE_COLUMNS.milestone) return false;
        startEdit(key, c);
        return true;
      case "type":
        if (c === OUTLINE_COLUMNS.name || (c === OUTLINE_COLUMNS.estimate && leaf && /[\d.,]/.test(cmd.text))) {
          startEdit(key, c, cmd.text);
          return true;
        }
        return false;
      case "priority":
        // A letter that is no priority here is just typing (a name starting with M).
        if (c !== OUTLINE_COLUMNS.priority) return command({ kind: "type", text: cmd.text }, key, c);
        if (!leaf) return false;
        priority(key, cmd.value);
        return true;
      case "addBelow":
        addBelow(key);
        return true;
      case "addChild":
        addSub(key);
        return true;
      case "delete":
        requestDelete(key);
        return true;
      case "undo":
        undo();
        return true;
      case "redo":
        redo();
        return true;
      default:
        move(cmd.kind, key);
        return true;
    }
  };

  return {
    editing,
    focusRequest: request,
    announcement,
    /** The row the toolbar acts on: where the focus last sat, while that row still exists. */
    current: current !== null && doc.nodes.some((node) => node.key === current.key) ? current : null,
    setCurrent: (key: string, c: number) => setCurrent((prev) => (prev?.key === key && prev.c === c ? prev : { key, c })),
    say,
    focus,
    /** The missing list's "Show": a node opens the folds over it and the tree focuses it; an entry's row in the list takes the focus. */
    show: ({ kind, key }: Pick<OutlineFocusRequest, "kind" | "key">) => (kind === "node" ? focus(key, OUTLINE_COLUMNS.name) : setRequest((prev) => ({ kind, key, n: (prev?.n ?? 0) + 1 }))),
    startEdit,
    commitCell,
    cancelEdit,
    command,
    addBelow,
    addSub,
    move,
    drop,
    assign,
    assignAllBelow,
    priority,
    undo,
    redo,
    requestDelete,
    pendingDelete: pendingDelete === null ? null : { key: pendingDelete, name: nameOf(pendingDelete), count: below(pendingDelete) },
    confirmDelete: () => {
      if (pendingDelete !== null) deleteConfirmed(pendingDelete);
      setPendingDelete(null);
    },
    cancelDelete: () => setPendingDelete(null),
    /** The delete confirmation has finished closing: the focus the delete wanted can move now. */
    dialogClosed: () => {
      const run = afterDialog.current;
      afterDialog.current = null;
      run?.();
    },
  };
}

export type OutlineEditor = ReturnType<typeof useOutlineEditor>;
