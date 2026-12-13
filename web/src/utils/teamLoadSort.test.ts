import { describe, expect, test } from "vitest";
import { teamLoadRow } from "../test/teamLoad";
import { isTeamSortField, nextSort, sortTeams, type TeamSortField } from "./teamLoadSort";

// Document order: A, B, C, D, E (the server sorts the document by name).
const A = teamLoadRow({ id: 1, name: "A", managerName: "Zed", milestones: 5, unscheduledMilestones: 2, overloadedWeeks: 0, wipExceededWeeks: 3, weeksWithoutCapacity: 0 });
const B = teamLoadRow({ id: 2, name: "B", managerName: null, milestones: 9, unscheduledMilestones: 0, overloadedWeeks: 4, wipExceededWeeks: 0, weeksWithoutCapacity: 2 });
const C = teamLoadRow({ id: 3, name: "C", managerName: "alex", milestones: 5, unscheduledMilestones: 2, overloadedWeeks: 4, wipExceededWeeks: 0, weeksWithoutCapacity: 0 });
const D = teamLoadRow({ id: 4, name: "D", managerName: null, milestones: 1, unscheduledMilestones: 7, overloadedWeeks: 0, wipExceededWeeks: 3, weeksWithoutCapacity: 2 });
const E = teamLoadRow({ id: 5, name: "E", managerName: "Mia", milestones: 9, unscheduledMilestones: 0, overloadedWeeks: 1, wipExceededWeeks: 1, weeksWithoutCapacity: 2 });
const ROWS = [A, B, C, D, E];
const TEAM_SORT_FIELDS: readonly TeamSortField[] = ["name", "manager", "milestones", "unscheduledMilestones", "overloadedWeeks", "wipExceededWeeks", "weeksWithoutCapacity"];
const names = (rows: readonly { name: string }[]) => rows.map((row) => row.name).join("");

describe("sortTeams", () => {
  test("name ascending is the rows as given, descending a reversed copy", () => {
    expect(names(sortTeams(ROWS, "name", "asc"))).toBe("ABCDE");
    expect(names(sortTeams(ROWS, "name", "desc"))).toBe("EDCBA");
  });

  test("manager sorts by name ignoring case, a team without one last in BOTH directions, ties in the document's order", () => {
    expect(names(sortTeams(ROWS, "manager", "asc"))).toBe("CEABD");
    expect(names(sortTeams(ROWS, "manager", "desc"))).toBe("AECBD");
  });

  test.each<[TeamSortField, string, string]>([
    ["milestones", "BEACD", "DACBE"],
    ["unscheduledMilestones", "DACBE", "BEACD"],
    ["overloadedWeeks", "BCEAD", "ADEBC"],
    ["wipExceededWeeks", "ADEBC", "BCEAD"],
    ["weeksWithoutCapacity", "BDEAC", "ACBDE"],
  ])("%s: largest first is %s, fewest first is %s, ties keeping the document's order either way", (field, largestFirst, fewestFirst) => {
    expect(names(sortTeams(ROWS, field, "desc"))).toBe(largestFirst);
    expect(names(sortTeams(ROWS, field, "asc"))).toBe(fewestFirst);
  });

  test("two teams with the same manager (one differing only in case) keep the document's order in both directions", () => {
    const F = teamLoadRow({ id: 6, name: "F", managerName: "Alex Rivera" });
    const G = teamLoadRow({ id: 7, name: "G", managerName: "Bo" });
    const H = teamLoadRow({ id: 8, name: "H", managerName: "alex rivera" });
    expect(names(sortTeams([F, G, H], "manager", "asc"))).toBe("FHG");
    expect(names(sortTeams([F, G, H], "manager", "desc"))).toBe("GFH");
  });

  test("never mutates the rows it is given and always answers a new array", () => {
    const given = [...ROWS];
    for (const field of TEAM_SORT_FIELDS) {
      for (const dir of ["asc", "desc"] as const) {
        const sorted = sortTeams(given, field, dir);
        expect(sorted).not.toBe(given);
        expect(names(given)).toBe("ABCDE");
      }
    }
  });

  test("no rows, no problem", () => {
    expect(sortTeams([], "overloadedWeeks", "desc")).toEqual([]);
  });
});

describe("nextSort", () => {
  test("the same column flips", () => {
    expect(nextSort({ field: "name", dir: "asc" }, "name")).toEqual({ field: "name", dir: "desc" });
    expect(nextSort({ field: "name", dir: "desc" }, "name")).toEqual({ field: "name", dir: "asc" });
    expect(nextSort({ field: "overloadedWeeks", dir: "desc" }, "overloadedWeeks")).toEqual({ field: "overloadedWeeks", dir: "asc" });
  });

  test("a new column starts A to Z for the two texts and largest first for a figure, whatever the old direction", () => {
    expect(nextSort({ field: "milestones", dir: "asc" }, "name")).toEqual({ field: "name", dir: "asc" });
    expect(nextSort({ field: "milestones", dir: "desc" }, "manager")).toEqual({ field: "manager", dir: "asc" });
    for (const field of TEAM_SORT_FIELDS.filter((one) => one !== "name" && one !== "manager")) {
      expect(nextSort({ field: "name", dir: "asc" }, field)).toEqual({ field, dir: "desc" });
    }
  });
});

describe("isTeamSortField", () => {
  test("accepts exactly the seven columns", () => {
    expect(TEAM_SORT_FIELDS.every(isTeamSortField)).toBe(true);
    expect(TEAM_SORT_FIELDS).toHaveLength(7);
    for (const value of ["", "Name", "overloaded", null, 3, undefined]) expect(isTeamSortField(value)).toBe(false);
  });
});
