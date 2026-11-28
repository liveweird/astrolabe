import { describe, expect, test } from "vitest";
import i18n from "../i18n";
import type { ScheduleCheckTeam } from "../api/scheduleProposals";
import type { ScheduleProposal, ScheduleProposalEnd, ScheduleProposalLink, ScheduleProposalMove, TeamMilestone } from "../api/teams";
import {
  acceptItems,
  changeSentence,
  drawnMoves,
  endpointText,
  linksAtMove,
  linkTotals,
  newlyScheduledCount,
  noteOf,
  poolsWithoutShare,
  outcomeOf,
  outcomeSentence,
  overlayCheck,
  proposalBars,
  proposalDays,
  proposalRows,
  requiredEdge,
} from "./scheduleProposal";

const t = i18n.getFixedT("en");
const tPl = i18n.getFixedT("pl");

const move = (milestoneId: number, over: Partial<ScheduleProposalMove> = {}): ScheduleProposalMove => ({
  milestoneId,
  name: `m${milestoneId}`,
  projectId: 7,
  projectName: "Invoices",
  poolId: 1,
  estimateMd: 4,
  from: null,
  to: { start: "2042-01-07", end: "2042-01-10" },
  workingDays: 4,
  shiftDays: null,
  ...over,
});

const milestone = (id: number): TeamMilestone =>
  ({ id, name: `m${id}`, projectId: 7, projectName: "Invoices", startDate: null, endDate: null }) as TeamMilestone;

const proposal = (over: Partial<ScheduleProposal> = {}): Pick<ScheduleProposal, "moves" | "unchanged" | "unplaced" | "asOf"> => ({
  moves: [],
  unchanged: [],
  unplaced: [],
  asOf: "2042-01-05",
  ...over,
});

describe("proposalBars", () => {
  test("one read-only proposal-toned bar per move, on the proposed span, named in words", () => {
    const bars = proposalBars([move(3), move(5, { to: { start: "2042-02-03", end: "2042-02-04" } })], t);
    expect([...bars.keys()]).toEqual([3, 5]);
    expect(bars.get(3)).toEqual({
      id: "proposal:3",
      start: "2042-01-07",
      end: "2042-01-10",
      label: "m3",
      describe: "Proposed: m3, 2042-01-07 to 2042-01-10",
      editable: false,
      tone: "proposal",
    });
    expect(bars.get(5)?.start).toBe("2042-02-03");
  });
});

describe("proposalRows", () => {
  test("the tray milestones the proposal schedules, in the tray's order (not the moves' order); other moves add nothing", () => {
    const tray = { unscheduled: [milestone(9), milestone(4), milestone(6)] };
    expect(proposalRows(tray, [move(6), move(2), move(9)]).map((m) => m.id)).toEqual([9, 6]);
    expect(proposalRows(tray, [])).toEqual([]);
  });
});

describe("proposalDays", () => {
  test("every proposed first and last day", () => {
    expect(proposalDays([move(1), move(2, { to: { start: "2042-03-03", end: "2042-03-05" } })])).toEqual([
      "2042-01-07",
      "2042-01-10",
      "2042-03-03",
      "2042-03-05",
    ]);
  });
});

describe("changeSentence", () => {
  test("newly scheduled: the dates and the working days, singular and plural", () => {
    expect(changeSentence(move(1), t)).toBe("Unscheduled → 2042-01-07 to 2042-01-10, 4 working days");
    expect(changeSentence(move(1, { workingDays: 1 }), t)).toBe("Unscheduled → 2042-01-07 to 2042-01-10, 1 working day");
  });

  test("moved: how far the start shifts, earlier or later, and the same-start case", () => {
    expect(changeSentence(move(1, { shiftDays: -34 }), t)).toBe("34 working days earlier");
    expect(changeSentence(move(1, { shiftDays: -1 }), t)).toBe("1 working day earlier");
    expect(changeSentence(move(1, { shiftDays: 3 }), t)).toBe("3 working days later");
    expect(changeSentence(move(1, { shiftDays: 1 }), t)).toBe("1 working day later");
    expect(changeSentence(move(1, { shiftDays: 0 }), t)).toBe("Same start, 4 working days long");
  });

  test("Polish plurals use few/many", () => {
    expect(changeSentence(move(1, { shiftDays: -1 }), tPl)).toBe("1 dzień roboczy wcześniej");
    expect(changeSentence(move(1, { shiftDays: -3 }), tPl)).toBe("3 dni robocze wcześniej");
    expect(changeSentence(move(1, { shiftDays: 5 }), tPl)).toBe("5 dni roboczych później");
    expect(changeSentence(move(1, { workingDays: 22 }), tPl)).toBe("Niezaplanowany → od 2042-01-07 do 2042-01-10, 22 dni robocze");
  });
});

describe("noteOf", () => {
  test("a move opens the preview whatever else it says", () => {
    expect(noteOf(proposal({ moves: [move(1)] }))).toBeNull();
    expect(noteOf(proposal({ moves: [move(1)], unplaced: [{ milestoneId: 2, name: "x", projectId: 1, projectName: "p", poolId: 1, reason: "NO_CAPACITY" }] }))).toBeNull();
  });

  test("nothing moves and nothing is unplaced: nothing to propose", () => {
    expect(noteOf(proposal())).toBe("nothing");
    expect(noteOf(proposal({ unchanged: [4] }))).toBe("nothing");
  });

  test("nothing moves, nothing stays and every movable milestone lacks capacity: the no-capacity note; anything else opens the preview", () => {
    const unplaced = (reason: "NO_CAPACITY" | "NO_ROOM") => ({ milestoneId: 2, name: "x", projectId: 1, projectName: "p", poolId: 1, reason });
    expect(noteOf(proposal({ unplaced: [unplaced("NO_CAPACITY"), unplaced("NO_CAPACITY")] }))).toBe("noCapacity");
    expect(noteOf(proposal({ unplaced: [unplaced("NO_CAPACITY"), unplaced("NO_ROOM")] }))).toBeNull();
    expect(noteOf(proposal({ unplaced: [unplaced("NO_CAPACITY")], unchanged: [9] }))).toBeNull();
  });
});

describe("poolsWithoutShare", () => {
  const period = (effectiveFrom: string, mdPerWeek: number, ...pools: [number, number][]) => ({
    effectiveFrom,
    mdPerWeek,
    pools: pools.map(([poolId, percent]) => ({ poolId, percent, mdPerWeek: (mdPerWeek * percent) / 100 })),
  });
  const rows = (...poolIds: number[]) => poolIds.map((poolId) => ({ poolId }));

  test("the team has capacity and no period from asOf on gives the unplaced milestones' pool a share: that pool", () => {
    expect(poolsWithoutShare(rows(2, 2), [period("2042-01-01", 10, [1, 100])], "2042-01-05")).toEqual([2]);
    // A share held only by a period that ended before asOf does not count.
    expect(poolsWithoutShare(rows(2), [period("2041-06-01", 10, [2, 100]), period("2041-12-01", 10, [1, 100])], "2042-01-05")).toEqual([2]);
  });

  test("a share in the period in force or a later one, no capacity at all, or a pool that has a share: the plain no-capacity words", () => {
    expect(poolsWithoutShare(rows(2), [period("2042-01-01", 10, [1, 50], [2, 50])], "2042-01-05")).toEqual([]);
    expect(poolsWithoutShare(rows(2), [period("2042-01-01", 10, [1, 100]), period("2042-02-01", 10, [1, 50], [2, 50])], "2042-01-05")).toEqual([]);
    expect(poolsWithoutShare(rows(2), [], "2042-01-05")).toEqual([]);
    expect(poolsWithoutShare(rows(2), [period("2042-01-01", 0, [1, 100])], "2042-01-05")).toEqual([]);
    // One of the pools has a share: the cause is not (only) the split.
    expect(poolsWithoutShare(rows(1, 2), [period("2042-01-01", 10, [1, 100])], "2042-01-05")).toEqual([]);
  });

  test("the sentence names the pools, in both languages", () => {
    expect(i18n.t("teams.proposal.noShare", { count: 1, pools: "Maintenance", date: "2042-01-05" })).toBe(
      "Nothing could be placed: no share for the Maintenance pool after 2042-01-05 — change the team's split or the project's pool.",
    );
    expect(tPl("teams.proposal.noShare", { count: 1, pools: "Rozwój i Utrzymanie", date: "2042-01-05" })).toContain("brak udziału puli Rozwój i Utrzymanie po 2042-01-05");
    expect(tPl("teams.proposal.noShare", { count: 2, pools: "A, B", date: "2042-01-05" })).toContain("brak udziału pul A, B");
  });
});

describe("acceptItems", () => {
  test("the selected moves in the proposal's order, each as proposed", () => {
    const moves = [move(1), move(2, { to: { start: "2042-02-03", end: "2042-02-04" } }), move(3)];
    expect(acceptItems({ moves }, new Set([3, 2]))).toEqual([
      { milestoneId: 2, startDate: "2042-02-03", endDate: "2042-02-04" },
      { milestoneId: 3, startDate: "2042-01-07", endDate: "2042-01-10" },
    ]);
    expect(acceptItems({ moves }, new Set())).toEqual([]);
  });
});

describe("outcomeSentence", () => {
  test("written and skipped, each distinct reason once", () => {
    const outcome = outcomeOf({
      accepted: [1, 2, 3],
      skipped: [
        { milestoneId: 4, reason: "STALE" },
        { milestoneId: 5, reason: "STALE" },
        { milestoneId: 6, reason: "NOT_ON_TEAM" },
      ],
    });
    expect(outcome.accepted).toBe(3);
    expect(outcomeSentence(outcome, t)).toBe("3 scheduled · 3 skipped: rescheduled in the meantime, moved to another team");
  });

  test("all written: only the first part; all skipped: only the second; empty: zero scheduled", () => {
    expect(outcomeSentence({ accepted: 2, skipped: [] }, t)).toBe("2 scheduled");
    expect(outcomeSentence({ accepted: 0, skipped: [{ milestoneId: 4, reason: "GONE" }] }, t)).toBe("1 skipped: no longer exists");
    expect(outcomeSentence({ accepted: 0, skipped: [{ milestoneId: 4, reason: "NO_WORKING_DAY" }] }, t)).toBe("1 skipped: no working day left in the span");
    expect(outcomeSentence({ accepted: 0, skipped: [] }, t)).toBe("0 scheduled");
  });
});

const endpoint = (kind: "MILESTONE" | "PROJECT", id: number, name: string, projectName = "Web"): ScheduleProposalEnd => ({
  kind,
  id,
  name,
  projectId: kind === "PROJECT" ? null : 20,
  projectName: kind === "PROJECT" ? null : projectName,
});

const linkOf = (id: number, predecessor: ScheduleProposalEnd, successor: ScheduleProposalEnd, before: ScheduleProposalLink["before"], after: ScheduleProposalLink["before"]): ScheduleProposalLink => ({
  id,
  predecessor,
  successor,
  type: "FS",
  lagDays: 0,
  before,
  check: { status: after, shortfallDays: null, slackDays: null, requiredDate: null, actualDate: null },
});

describe("newlyScheduledCount", () => {
  test("counts the moves from the tray", () => {
    expect(newlyScheduledCount([move(1), move(2, { from: { start: "2042-01-01", end: "2042-01-02" } }), move(3)])).toBe(2);
    expect(newlyScheduledCount([])).toBe(0);
  });
});

describe("linkTotals", () => {
  test("violated after and not before is new, violated both times is still; fine after counts for neither", () => {
    const e = endpoint("MILESTONE", 1, "a");
    const links = [linkOf(1, e, e, "OK", "VIOLATED"), linkOf(2, e, e, "UNSCHEDULED", "VIOLATED"), linkOf(3, e, e, "VIOLATED", "VIOLATED"), linkOf(4, e, e, "VIOLATED", "OK"), linkOf(5, e, e, "OK", "OK")];
    expect(linkTotals(links)).toEqual({ newlyViolated: 2, stillViolated: 1 });
    expect(linkTotals([])).toEqual({ newlyViolated: 0, stillViolated: 0 });
  });
});

describe("linksAtMove", () => {
  const me = { milestoneId: 1, projectId: 7 };

  test("the links with an end on the milestone, sorted into broken and mended, naming the other end and the side", () => {
    const broken = linkOf(1, endpoint("MILESTONE", 1, "a"), endpoint("MILESTONE", 50, "x"), "OK", "VIOLATED");
    const mended = linkOf(2, endpoint("MILESTONE", 51, "y"), endpoint("MILESTONE", 1, "a"), "VIOLATED", "OK");
    const unchanged = linkOf(3, endpoint("MILESTONE", 1, "a"), endpoint("MILESTONE", 52, "z"), "OK", "OK");
    const elsewhere = linkOf(4, endpoint("MILESTONE", 60, "p"), endpoint("MILESTONE", 61, "q"), "OK", "VIOLATED");
    const result = linksAtMove([broken, mended, unchanged, elsewhere], me);
    expect(result.violates.map((e) => [e.link.id, e.other.name, e.thisIsPredecessor])).toEqual([[1, "x", true]]);
    expect(result.resolves.map((e) => [e.link.id, e.other.name, e.thisIsPredecessor])).toEqual([[2, "y", false]]);
  });

  test("a link on the milestone's project counts as well (its span moves with the milestone); a milestone id never matches a project id", () => {
    const onProject = linkOf(1, endpoint("PROJECT", 7, "Invoices"), endpoint("MILESTONE", 50, "x"), "OK", "VIOLATED");
    const sameNumber = linkOf(2, endpoint("MILESTONE", 7, "other"), endpoint("MILESTONE", 50, "x"), "OK", "VIOLATED");
    expect(linksAtMove([onProject, sameNumber], me).violates.map((e) => e.link.id)).toEqual([1]);
  });

  test("a link that is violated before and after, or unscheduled after, is neither", () => {
    const still = linkOf(1, endpoint("MILESTONE", 1, "a"), endpoint("MILESTONE", 50, "x"), "VIOLATED", "VIOLATED");
    const gone = linkOf(2, endpoint("MILESTONE", 1, "a"), endpoint("MILESTONE", 50, "x"), "VIOLATED", "UNSCHEDULED");
    expect(linksAtMove([still, gone], me)).toEqual({ violates: [], resolves: [] });
  });
});

describe("endpointText", () => {
  test("a milestone reads Project › Milestone, a project by its name", () => {
    expect(endpointText(endpoint("MILESTONE", 1, "Checkout page", "Web"))).toBe("Web › Checkout page");
    expect(endpointText(endpoint("PROJECT", 2, "Web"))).toBe("Web");
  });
});

describe("requiredEdge", () => {
  test("FS and SS constrain the successor's start, FF and SF its end", () => {
    expect((["FS", "SS", "FF", "SF"] as const).map(requiredEdge)).toEqual(["start", "start", "end", "end"]);
  });
});

describe("overlayCheck", () => {
  const dep = (id: number, status: "OK" | "VIOLATED"): ScheduleProposalLink =>
    linkOf(id, endpoint("MILESTONE", 1, "a"), endpoint("MILESTONE", 50, "x"), "OK", status);
  const open = {
    moves: [move(1), move(2)],
    dependencies: [dep(1, "VIOLATED")],
    weeks: [{ weekStart: "2042-01-05", load: 9, capacity: 10, overloaded: false, overloadMd: null, maxWip: 1, wipExceeded: false }],
    weeksTruncated: false,
  };
  const checked: Pick<ScheduleCheckTeam, "weeks" | "weeksTruncated" | "dependencies"> = { weeks: [], weeksTruncated: true, dependencies: [dep(2, "OK")] };
  const state = (over: Partial<Parameters<typeof overlayCheck>[1]>): Parameters<typeof overlayCheck>[1] => ({ mode: "some", byTeam: null, projects: null, pending: false, failed: false, ...over });

  test("every move ticked: the proposal as it is", () => {
    expect(overlayCheck(open, state({ mode: "all" }), 1)).toBe(open);
  });

  test("no move ticked: the plan as it is - only the links already violated before remain (as stay-violated), no proposed load (the strip keeps the current one)", () => {
    const before = linkOf(3, endpoint("MILESTONE", 1, "a"), endpoint("MILESTONE", 50, "x"), "VIOLATED", "OK");
    const shown = overlayCheck({ ...open, dependencies: [dep(1, "VIOLATED"), before] }, state({ mode: "none" }), 1);
    expect(shown.dependencies.map((link) => link.id)).toEqual([3]);
    expect(linkTotals(shown.dependencies)).toEqual({ newlyViolated: 0, stillViolated: 1 });
    expect(shown.weeks).toBeUndefined();
    expect(shown.moves).toBe(open.moves);
  });

  test("some ticked: the check's verdicts and load for the team once they are in", () => {
    const shown = overlayCheck(open, state({ byTeam: new Map([[1, checked]]) }), 1);
    expect(shown.dependencies).toBe(checked.dependencies);
    expect(shown.weeks).toBe(checked.weeks);
    expect(shown.moves).toBe(open.moves);
  });

  test("some ticked while the check is on its way, has failed, or does not list the team: the proposal's own verdicts", () => {
    expect(overlayCheck(open, state({ pending: true }), 1)).toBe(open);
    expect(overlayCheck(open, state({ failed: true }), 1)).toBe(open);
    expect(overlayCheck(open, state({ byTeam: new Map([[2, checked]]) }), 1)).toBe(open);
  });
});

describe("drawnMoves", () => {
  const moves = [move(1), move(2), move(3)];

  test("the ticked moves keep a dashed bar, the unticked ones of the viewer's own lose it", () => {
    expect(drawnMoves(moves, new Set([1, 3])).map((m) => m.milestoneId)).toEqual([1, 3]);
    expect(drawnMoves(moves, new Set()).map((m) => m.milestoneId)).toEqual([]);
    expect(drawnMoves(moves, new Set([1, 2, 3]))).toEqual(moves);
  });

  test("a move the viewer cannot tick keeps its bar, ticked or not (the ones they can tick follow the ticks)", () => {
    expect(drawnMoves(moves, new Set([1]), new Set([1, 2])).map((m) => m.milestoneId)).toEqual([1, 3]);
    expect(drawnMoves(moves, new Set(), new Set()).map((m) => m.milestoneId)).toEqual([1, 2, 3]);
  });
});
