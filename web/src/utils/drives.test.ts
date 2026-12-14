import { describe, expect, test } from "vitest";
import type { TeamCriticalChain, TeamDrivenProject, TeamMilestone } from "../api/teams";
import { drivenRows, drivesByMilestone, isMarked, NO_DRIVES, startDriven, startDrivesLine, startDrivesSentence } from "./drives";
import i18n from "../i18n";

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

describe("the project's own start (2.8.0)", () => {
  const byStart = (projectId: number, projectName: string, milestoneIds: number[] = []): TeamDrivenProject => ({ projectId, projectName, milestoneIds, drivenByStart: true });

  test("startDriven keeps the entries driven by the start, in the server's order; the empty list is the shared one", () => {
    const chain = block([byStart(21, "Beta"), project(20, "Alpha", [1]), byStart(22, "Gamma", [2])]);
    expect(startDriven(chain).map((p) => p.projectName)).toEqual(["Beta", "Gamma"]);
    expect(startDriven(block([project(20, "Alpha", [1])]))).toBe(NO_DRIVES);
    expect(startDriven(block())).toBe(NO_DRIVES);
    expect(startDriven(undefined)).toBe(NO_DRIVES);
    // `drivenByStart: false` is not a start (the key is present only when true; a false one must not count)
    expect(startDriven(block([{ ...project(20, "Alpha", [1]), drivenByStart: false }]))).toBe(NO_DRIVES);
  });

  test("an entry with no milestone ids adds no milestone row and no milestone mark", () => {
    const chain = block([byStart(21, "Beta")]);
    expect(drivesByMilestone(chain).size).toBe(0);
    expect(drivenRows({ scheduled: [ms(1), ms(2)] }, chain)).toEqual([]);
  });

  test("an entry that is by start and by milestone is in both readings", () => {
    const chain = block([byStart(21, "Beta", [2])]);
    expect(drivesByMilestone(chain).get(2)?.map((p) => p.projectName)).toEqual(["Beta"]);
    expect(startDriven(chain).map((p) => p.projectName)).toEqual(["Beta"]);
  });

  test("the cell's line and the bar's sentence, singular and plural, translated whole", () => {
    const t = i18n.getFixedT("en");
    expect(startDrivesLine(t, [byStart(21, "Beta")])).toBe("start drives Beta");
    expect(startDrivesLine(t, [byStart(21, "Beta"), byStart(22, "Gamma")])).toBe("start drives 2 projects");
    expect(startDrivesSentence(t, [byStart(21, "Beta")])).toBe("its start drives the end of Beta");
    expect(startDrivesSentence(t, [byStart(21, "Beta"), byStart(22, "Gamma")])).toBe("its start drives the end of 2 projects: Beta; Gamma");
  });

  test("Polish plural forms: one, few, many", async () => {
    const t = i18n.getFixedT("pl");
    const names = (n: number) => Array.from({ length: n }, (_, i) => byStart(30 + i, `P${i}`));
    expect(startDrivesLine(t, names(1))).toBe("początek wyznacza koniec: P0");
    expect(startDrivesLine(t, names(3))).toBe("początek wyznacza koniec 3 projektów");
    expect(startDrivesLine(t, names(5))).toBe("początek wyznacza koniec 5 projektów");
    expect(startDrivesSentence(t, names(1))).toBe("jego początek wyznacza koniec projektu P0");
    expect(startDrivesSentence(t, names(2))).toBe("jego początek wyznacza koniec 2 projektów: P0; P1");
  });
});
