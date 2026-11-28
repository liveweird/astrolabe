import { useTranslation } from "react-i18next";
import type { OutlineMilestone } from "../api/outline";
import { addEntry, linkMilestone, moveEntry, removeEntry, renameEntry, setEntryTeam, type OutlineDoc } from "../utils/outlineEdit";
import { newUuid } from "../utils/uuid";

/**
 * The list of milestones' edits (`outlines-web.md` "The keys"): add a new milestone (a name; the team may follow), link one the list did not name, rename, choose a
 * new entry's team, reorder and remove. Each is a pure edit of the document (`utils/outlineEdit.ts`) committed to the draft and said in the page's one
 * announcement; one that does not apply (a cap, a duplicate link) changes nothing and says so. Removing an entry unassigns the leaves that pointed at it.
 */
export function useOutlineEntries({ doc, commit, say }: { doc: OutlineDoc; commit: (doc: OutlineDoc) => void; say: (text: string) => void }) {
  const { t } = useTranslation();
  const nameOf = (key: string) => {
    const entry = doc.entries.find((candidate) => candidate.key === key);
    return entry?.name ?? entry?.milestone?.name ?? "";
  };
  const apply = (next: OutlineDoc | null, message: string): boolean => {
    if (next === null) {
      say(t("outline.say.cannotEntry"));
      return false;
    }
    commit(next);
    say(message);
    return true;
  };
  return {
    add: (name: string, teamId: number | null) => apply(addEntry(doc, newUuid(), name, teamId), t("outline.say.entryAdded", { name: name.trim() })),
    /** Answers the new entry's key (the page focuses its row), or null when the list refused it. */
    link: (milestone: OutlineMilestone): string | null => {
      const key = newUuid();
      return apply(linkMilestone(doc, key, milestone), t("outline.say.entryLinked", { name: milestone.name })) ? key : null;
    },
    /** Answers whether the name changed anything (a blank or unchanged name does not: the field goes back to the shown one). */
    rename: (key: string, name: string): boolean => {
      const next = renameEntry(doc, key, name);
      if (next !== null) commit(next);
      return next !== null;
    },
    setTeam: (key: string, teamId: number | null) => {
      const next = setEntryTeam(doc, key, teamId);
      if (next !== null) commit(next);
    },
    move: (key: string, direction: -1 | 1) => {
      const next = moveEntry(doc, key, direction);
      const at = doc.entries.findIndex((entry) => entry.key === key);
      return apply(next, t("outline.say.entryMoved", { name: nameOf(key), pos: at + direction + 1, size: doc.entries.length }));
    },
    remove: (key: string) => apply(removeEntry(doc, key), t("outline.say.entryRemoved", { name: nameOf(key) })),
  };
}

export type OutlineEntryEditor = ReturnType<typeof useOutlineEntries>;
