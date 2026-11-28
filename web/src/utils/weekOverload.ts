import type { WeekLoad } from "../api/teams";

/**
 * Whether a week counts as overloaded for a COUNT or a TARGET (the team page's badge, the deep link `?load=overloaded`, a proposal's warning
 * figure): the total is over OR some pool is over its share (2.0.0). It is the server's `WeekLoad.warnsOverload`, which also fills the Teams
 * table's and Home's `overloadedWeeks`, so the page and the lists say the same. A figure that colours the TOTAL keeps `week.overloaded`.
 */
export const warnsOverload = (week: Pick<WeekLoad, "overloaded" | "poolOverloaded">): boolean => week.overloaded || week.poolOverloaded === true;
