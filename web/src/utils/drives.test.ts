import { describe, expect, test } from "vitest";
import type { TeamCriticalChain, TeamDrivenProject, TeamMilestone } from "../api/teams";
import { drivenRows, drivesByMilestone, isMarked, NO_DRIVES } from "./drives";

const ms = (id: number, critical = false): TeamMilestone => ({ id, name: `m${id}`, projectId: 7, projectName: "Own", slackDays: 3, critical }) as unknown as TeamMilestone;
const project = (projectId: number, projectName: string, milestoneIds: number[]): TeamDrivenProject => ({ projectId, projectName, milestoneIds });
const block = (drivenProjects?: TeamDrivenProject[]): TeamCriticalChain => ({ members: [], links: [], truncated: false, ...(drivenProjects === undefined ? {} : { drivenProjects }) });

describe("drivesByMilestone", () => {
  test("inverts the block: each milestone gets the projects it drives, in the server's order", () => {
    const map = drivesByMilestone(block([project(20, "Alpha", [1, 2]), project(21, "Beta", [2])]));
    expect(map.get(1)?.map((p) => p.projectName)).toEqual(["Alpha"]);
    expect(map.get(2)?.map((p) => p.projectName)).toEqual(["Alpha", "Beta"]);
    expect(map.get(3)).toBeUndefined();
  });

  test("no block, or a block without the key, is empty", () => {
    expect(drivesByMilestone(undefined).size).toBe(0);
    expect(drivesByMilestone(block()).size).toBe(0);
    expect(drivesByMilestone(block([])).size).toBe(0);
  });
});

describe("isMarked", () => {
  test("a milestone is marked when it is critical toward its own project's end or drives another project's end", () => {
    expect(isMarked({ critical: true }, NO_DRIVES)).toBe(true);
    expect(isMarked({ critical: false }, [project(20, "Alpha", [1])])).toBe(true);
    expect(isMarked({ critical: true }, [project(20, "Alpha", [1])])).toBe(true);
    expect(isMarked({ critical: false }, NO_DRIVES)).toBe(false);
  });
});

describe("drivenRows", () => {
  test("one row per scheduled milestone that drives, in the team's order, with its projects; an id the view does not hold has no row", () => {
    const view = { scheduled: [ms(3), ms(1), ms(2, true)] };
    const rows = drivenRows(view, block([project(20, "Alpha", [1, 2, 99]), project(21, "Beta", [2])]));
    expect(rows.map((row) => [row.milestone.id, row.drives.map((p) => p.projectId)])).toEqual([
      [1, [20]],
      [2, [20, 21]],
    ]);
  });

  test("a project page's milestones (no project name of their own) have rows too", () => {
    const view = { scheduled: [{ id: 1, name: "m1", projectId: 7, slackDays: 0, critical: true }] };
    expect(drivenRows(view, block([project(20, "Alpha", [1])])).map((row) => [row.milestone.id, row.drives.length])).toEqual([[1, 1]]);
  });

  test("empty without the block or without the keys", () => {
    const view = { scheduled: [ms(1)] };
    expect(drivenRows(view, undefined)).toEqual([]);
    expect(drivenRows(view, block())).toEqual([]);
  });
});
