import { useState } from "react";
import { outlineAncestorKeys, outlineParentKeys, type OutlineRow } from "../utils/outlineTree";

/**
 * Which outline nodes are folded shut. Local to the page and not remembered (folds are per visit); a node is open by default, a fold only ever names a
 * key, so the document can change under it. `reveal` opens every ancestor of a node, so a focus request can land on a row a fold hides.
 */
export function useOutlineFolds(rows: readonly OutlineRow[]) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  return {
    collapsed,
    toggle: (key: string) =>
      setCollapsed((prev) => {
        const next = new Set(prev);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    expandAll: () => setCollapsed(new Set()),
    collapseAll: () => setCollapsed(new Set(outlineParentKeys(rows))),
    /** Opens exactly these nodes (the ancestors of a row the editor is about to focus). */
    open: (keys: readonly string[]) => setCollapsed((prev) => (keys.some((key) => prev.has(key)) ? new Set([...prev].filter((folded) => !keys.includes(folded))) : prev)),
    reveal: (key: string) => setCollapsed((prev) => new Set([...prev].filter((folded) => !outlineAncestorKeys(rows, key).includes(folded)))),
  };
}
