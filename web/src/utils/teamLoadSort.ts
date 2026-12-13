import type { TeamLoadRow } from "../api/teamLoad";
import type { SortDir } from "../components/SortHeader";
import { isOneOf } from "../hooks/useStoredState";
import { compareNames } from "./text";

/** The Teams table's sortable columns, in column order: the two texts, then the five figures. */
const TEAM_SORT_FIELDS = ["name", "manager", "milestones", "unscheduledMilestones", "overloadedWeeks", "wipExceededWeeks", "weeksWithoutCapacity"] as const;
export type TeamSortField = (typeof TEAM_SORT_FIELDS)[number];

export const isTeamSortField = isOneOf<TeamSortField>(TEAM_SORT_FIELDS);

/** The click on a header: the same column flips; a new one starts A to Z for the two texts and largest first for a figure. */
export function nextSort(current: { field: TeamSortField; dir: SortDir }, clicked: TeamSortField): { field: TeamSortField; dir: SortDir } {
  if (clicked === current.field) return { field: clicked, dir: current.dir === "asc" ? "desc" : "asc" };
  return { field: clicked, dir: clicked === "name" || clicked === "manager" ? "asc" : "desc" };
}

/**
 * The rows in the order a header asks for, a new array. `name` ascending is the document's order (the server sorts it), descending its reverse. A figure
 * is a stable sort, so ties keep the document's order in BOTH directions; the manager sorts by name, a team without one last either way.
 */
export function sortTeams(rows: readonly TeamLoadRow[], field: TeamSortField, dir: SortDir): TeamLoadRow[] {
  if (field === "name") return dir === "asc" ? [...rows] : [...rows].reverse();
  const sign = dir === "asc" ? 1 : -1;
  if (field === "manager") {
    return [...rows].sort((a, b) => {
      if (a.managerName === null || b.managerName === null) return Number(a.managerName === null) - Number(b.managerName === null);
      return sign * compareNames(a.managerName, b.managerName);
    });
  }
  return [...rows].sort((a, b) => sign * (a[field] - b[field]));
}
