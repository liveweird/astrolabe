// Shared fixtures for the Teams page: a row and a document as GET /views/team-load answers them.
import type { components } from "../api/schema";

type Row = components["schemas"]["TeamLoadRow"];
type View = components["schemas"]["TeamLoadView"];

/** One team's row with no warning at all; override any member. */
export function teamLoadRow(over: Partial<Row> = {}): Row {
  return {
    id: 3,
    name: "Backend",
    description: null,
    managerPersonId: 9,
    managerName: "Alex Rivera",
    milestones: 12,
    unscheduledMilestones: 0,
    overloadedWeeks: 0,
    wipExceededWeeks: 0,
    weeksWithoutCapacity: 0,
    ...over,
  };
}

/** A document over the rows given; `totals` default to what the rows add up to (override to model a cut list). */
export function teamLoadView(teams: Row[], over: Partial<View> = {}): View {
  return {
    revision: 1,
    totals: {
      teams: teams.length,
      overloadedTeams: teams.filter((row) => row.overloadedWeeks > 0).length,
      wipExceededTeams: teams.filter((row) => row.wipExceededWeeks > 0).length,
      unscheduledMilestones: teams.reduce((sum, row) => sum + row.unscheduledMilestones, 0),
    },
    teams,
    truncated: false,
    ...over,
  };
}

/** Four teams for the Teams page tests, in the document's (name) order here: Backend and Frontend are overloaded, Backend and Data over WIP, Mobile has weeks without capacity. */
export const FOUR_TEAMS = {
  BOTH: teamLoadRow({ id: 3, name: "Backend", managerName: "Alex Rivera", milestones: 12, unscheduledMilestones: 4, overloadedWeeks: 3, wipExceededWeeks: 1 }),
  OVERLOADED: teamLoadRow({ id: 4, name: "Frontend", managerName: null, milestones: 8, unscheduledMilestones: 0, overloadedWeeks: 1 }),
  WIP: teamLoadRow({ id: 5, name: "Data", managerName: "Sam Lee", milestones: 5, wipExceededWeeks: 2 }),
  QUIET: teamLoadRow({ id: 6, name: "Mobile", managerName: "Kim Park", milestones: 2, unscheduledMilestones: 1, weeksWithoutCapacity: 6 }),
};
