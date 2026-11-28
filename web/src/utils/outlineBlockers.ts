import type { TFunction } from "i18next";
import type { OutlineBlocker, ProjectOutline } from "../api/outline";
import { outlineEntryLabel, type OutlineFocusRequest } from "./outlineTree";

/** What a blocker is worded with and where it points: one sentence naming the leaf or entry, and the row to focus (null for an empty outline). */
export interface OutlineBlockerWords {
  sentence: string;
  target: Pick<OutlineFocusRequest, "kind" | "key"> | null;
}

/**
 * The words of the server's blockers (`outlines-web.md` "Web"): the "What's missing" list and the apply dialog say the same sentence per kind, each naming the leaf or
 * list entry it concerns (an unknown key reads as "(no name)"). Built once per document, then called per blocker.
 */
export function outlineBlockerWords(outline: Pick<ProjectOutline, "nodes" | "entries">, t: TFunction): (blocker: OutlineBlocker) => OutlineBlockerWords {
  const nodeNames = new Map(outline.nodes.map((node) => [node.key, node.name]));
  const entryNames = new Map(outline.entries.map((entry) => [entry.key, outlineEntryLabel(entry, t("outline.milestones.gone"))]));
  return (blocker) => {
    const name = (blocker.nodeKey == null ? entryNames.get(blocker.entryKey ?? "") : nodeNames.get(blocker.nodeKey)) ?? t("outline.missing.unnamed");
    return {
      sentence: t(`outline.missing.kind.${blocker.kind}`, { name }),
      target: blocker.nodeKey != null ? { kind: "node", key: blocker.nodeKey } : blocker.entryKey != null ? { kind: "entry", key: blocker.entryKey } : null,
    };
  };
}
