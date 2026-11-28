import type { ParseKeys } from "i18next";
import type { OutlineNode } from "../api/outline";

/** What a key press asks of the outline's tree (`outlines-web.md` "The keys"). */
export type OutlineCommand =
  | { kind: "edit" }
  | { kind: "type"; text: string }
  | { kind: "priority"; value: OutlineNode["priority"]; text: string }
  | { kind: "addBelow" | "addChild" | "indent" | "outdent" | "up" | "down" | "delete" | "undo" | "redo" };

interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /** Present on a real keyboard event: `AltGraph` is how a layout types its own letters (Polish "ą" on Windows is Ctrl+Alt, "Ś" Shift+AltGr). */
  getModifierState?: (key: "AltGraph") => boolean;
}

/** M, S, C are the English initials; K, W, O the Polish ones (Konieczne, Ważne, Opcjonalne): both are accepted whatever the language, so the keys stay mnemonic in each. */
const PRIORITY_KEYS: Record<string, OutlineNode["priority"]> = { m: "MUST", k: "MUST", s: "SHOULD", w: "SHOULD", c: "COULD", o: "COULD", "-": null };

const ALT_SHIFT_ARROWS: Record<string, "indent" | "outdent" | "up" | "down"> = { ArrowRight: "indent", ArrowLeft: "outdent", ArrowUp: "up", ArrowDown: "down" };

/**
 * The command a key press means in the tree, or null when it is the grid's (arrows, Home, End) or nobody's. The priority letters are returned for every
 * plain letter; the caller applies them only on the priority cell, where typing a name is not a thing. A modifier-less printable character is `type`
 * (it starts an edit and is its first character); the caller applies it to the name and estimate cells only.
 */
export function outlineCommandOf(event: KeyLike): OutlineCommand | null {
  const mod = event.ctrlKey || event.metaKey;
  if (event.altKey && event.shiftKey && !mod) {
    const kind = ALT_SHIFT_ARROWS[event.key];
    if (kind !== undefined) return { kind };
  }
  // A layout's own letters (AltGr on Windows and Linux, Option on a Mac) are typing; an ASCII letter with a plain Alt is a browser shortcut.
  const typed = [...event.key].length === 1 && event.key !== " ";
  const altGraph = event.getModifierState?.("AltGraph") === true;
  if (typed && (altGraph || (event.altKey && !mod && !/^[a-z0-9]$/i.test(event.key)))) return { kind: "type", text: event.key };
  if (event.altKey) return null;
  if (mod) {
    const key = event.key.toLowerCase();
    if (key === "enter") return { kind: event.shiftKey ? "addChild" : "addBelow" };
    if (key === "z") return { kind: event.shiftKey ? "redo" : "undo" };
    return key === "y" && !event.shiftKey ? { kind: "redo" } : null;
  }
  if (event.shiftKey && event.key !== "Shift" && event.key.length > 1) return null;
  if (event.key === "Enter" || event.key === "F2") return { kind: "edit" };
  if (event.key === "Delete") return { kind: "delete" };
  if (typed) {
    const priority = PRIORITY_KEYS[event.key.toLowerCase()];
    if (priority !== undefined) return { kind: "priority", value: priority, text: event.key };
    return { kind: "type", text: event.key };
  }
  return null;
}

/** The keys the help popover lists: the keys, then what they do. */
export const OUTLINE_KEY_HELP: readonly { keys: ParseKeys; does: ParseKeys }[] = [
  { keys: "outline.keys.moveKeys", does: "outline.keys.move" },
  { keys: "outline.keys.foldKeys", does: "outline.keys.fold" },
  { keys: "outline.keys.editKeys", does: "outline.keys.edit" },
  { keys: "outline.keys.priorityKeys", does: "outline.keys.priority" },
  { keys: "outline.keys.addKeys", does: "outline.keys.add" },
  { keys: "outline.keys.addChildKeys", does: "outline.keys.addChild" },
  { keys: "outline.keys.indentKeys", does: "outline.keys.indent" },
  { keys: "outline.keys.moveItemKeys", does: "outline.keys.moveItem" },
  { keys: "outline.keys.deleteKeys", does: "outline.keys.delete" },
  { keys: "outline.keys.undoKeys", does: "outline.keys.undo" },
  { keys: "outline.keys.dragKeys", does: "outline.keys.drag" },
  { keys: "outline.keys.whileEditingKeys", does: "outline.keys.whileEditing" },
];
