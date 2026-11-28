import type { SpotlightActionData, SpotlightActionGroupData, SpotlightFilterFunction } from "@mantine/spotlight";
import { foldDiacritics } from "./text";

/** How well a page matches the folded query: 0 its name starts with it, 1 its name contains it, 2 only a keyword does, null no match. */
function matchRank(action: SpotlightActionData, folded: string): number | null {
  const label = foldDiacritics(String(action.label ?? ""));
  if (label.startsWith(folded)) return 0;
  if (label.includes(folded)) return 1;
  return [action.keywords ?? []].flat().some((keyword) => foldDiacritics(keyword).includes(folded)) ? 2 : null;
}

/**
 * The command palette's filter: a page matches the folded (accent- and case-insensitive) query on its name or one of its extra keywords, and within a group a name
 * match is listed before a keyword match ("team" lists Teams, not Roadmap through its "cross-team" keyword, first), a prefix before a mere substring; the nav order breaks ties.
 */
export const filterPaletteActions: SpotlightFilterFunction = (query, entries) => {
  const folded = foldDiacritics(query.trim());
  return entries.flatMap((entry): (SpotlightActionData | SpotlightActionGroupData)[] => {
    if (!("actions" in entry)) return [entry];
    const ranked = entry.actions.flatMap((action, index) => {
      const rank = matchRank(action, folded);
      return rank === null ? [] : [{ action, rank, index }];
    });
    ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);
    return ranked.length > 0 ? [{ ...entry, actions: ranked.map((r) => r.action) }] : [];
  });
};
