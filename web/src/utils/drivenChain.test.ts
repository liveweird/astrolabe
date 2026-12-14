import { describe, expect, test } from "vitest";
import type { TeamChainMember, TeamCriticalChain } from "../api/teams";
import { drivesByRow, heavyIds, shownChain } from "./drivenChain";

// The way toward a driven project's end, pure (`.claude/docs/timeline-links.md` "The driven chain"): the server's block merged into what the pages draw.

const member = (kind: "MILESTONE" | "PROJECT", id: number, over: Partial<TeamChainMember> = {}): TeamChainMember => ({
  kind,
  id,
  name: `m${id}`,
  projectId: kind === "PROJECT" ? id : 70,
  projectName: kind === "PROJECT" ? `m${id}` : "Alpha",
  teamId: kind === "PROJECT" ? null : 9,
  teamName: kind === "PROJECT" ? null : "Platform",
  startDate: "2027-02-01",
  endDate: "2027-02-05",
  hops: 1,
  chainOf: [7],
  ...over,
});

type TeamChainLink = TeamCriticalChain["links"][number];

const link = (id: number, from: TeamChainMember, to: TeamChainMember): TeamChainLink => ({
  id,
  predecessor: { kind: from.kind, id: from.id },
  successor: { kind: to.kind, id: to.id },
  type: "FS",
  lagDays: 0,
});

const a = member("MILESTONE", 1);
const b = member("MILESTONE", 2, { hops: 2 });
const c = member("MILESTONE", 3, { chainOf: [31] });
const d = member("PROJECT", 31, { hops: 2, chainOf: [31] });
const ETA = { projectId: 31, projectName: "Eta", milestoneIds: [1] };
const THETA = { projectId: 32, projectName: "Theta", milestoneIds: [1] };

const chain = (over: Partial<TeamCriticalChain> = {}): TeamCriticalChain => ({ members: [a, b], links: [link(10, a, b)], truncated: false, ...over });

describe("shownChain", () => {
  test("without the key (or the block) the SAME object comes back", () => {
    const plain = chain({ drivenProjects: [ETA] });
    expect(shownChain(plain)).toBe(plain);
    expect(shownChain(undefined)).toBeUndefined();
  });

  test("the driven members and links join the chain's, each kind + id and each link id once; the rest of the block is untouched", () => {
    const shown = shownChain(chain({ drivenProjects: [ETA], truncated: true, drivenChain: { members: [c, d], links: [link(11, c, d), link(10, a, b)], dependencyIds: [5], truncated: true } }));
    expect(shown?.members.map((m) => `${m.kind}:${m.id}`)).toEqual(["MILESTONE:1", "MILESTONE:2", "MILESTONE:3", "PROJECT:31"]);
    expect(shown?.links.map((l) => l.id)).toEqual([10, 11]);
    expect(shown?.truncated).toBe(true);
    expect(shown?.drivenProjects).toEqual([ETA]);
    expect(shown?.drivenChain?.dependencyIds).toEqual([5]);
  });

  test("a member in both lists is one member: the chain's own, with the driven projects' ids added to its chainOf; the inputs are not changed", () => {
    const both = member("MILESTONE", 2, { hops: 5, chainOf: [31, 32] });
    const input = chain({ drivenChain: { members: [both], links: [], dependencyIds: [], truncated: false } });
    const shown = shownChain(input);
    expect(shown?.members).toHaveLength(2);
    expect(shown?.members[1]).toEqual({ ...b, chainOf: [7, 31, 32] });
    expect(input.members[1].chainOf).toEqual([7]);
  });
});

describe("heavyIds", () => {
  test("the ids the server names, and an empty set without them", () => {
    expect([...heavyIds(chain({ drivenChain: { members: [], links: [], dependencyIds: [4, 9], truncated: false } }))]).toEqual([4, 9]);
    expect(heavyIds(chain()).size).toBe(0);
    expect(heavyIds(undefined).size).toBe(0);
  });
});

describe("drivesByRow", () => {
  const rowOf = (end: { kind: string; id: number }) => (end.kind === "MILESTONE" && end.id === 99 ? null : `row:${end.kind}:${end.id}`);

  test("each row maps to the driven projects whose path holds a member that lands on it, in the server's order of drivenProjects", () => {
    const x = member("MILESTONE", 3, { chainOf: [32, 31] });
    const y = member("MILESTONE", 4, { chainOf: [31] });
    const rows = drivesByRow(chain({ drivenProjects: [ETA, THETA], drivenChain: { members: [x, y], links: [], dependencyIds: [], truncated: false } }), rowOf);
    expect([...rows]).toEqual([
      ["row:MILESTONE:3", [ETA, THETA]],
      ["row:MILESTONE:4", [ETA]],
    ]);
  });

  test("two members resolving to one row add up; a member with no row, and a project the list lacks, add nothing", () => {
    const merged = (end: { kind: string; id: number }) => (end.id === 99 ? null : "one");
    const rows = drivesByRow(
      chain({ drivenProjects: [ETA, THETA], drivenChain: { members: [member("MILESTONE", 3, { chainOf: [31] }), member("PROJECT", 4, { chainOf: [32, 404] }), member("MILESTONE", 99)], links: [], dependencyIds: [], truncated: false } }),
      merged,
    );
    expect([...rows]).toEqual([["one", [ETA, THETA]]]);
  });

  test("no block, or no key: no row", () => {
    expect(drivesByRow(undefined, rowOf).size).toBe(0);
    expect(drivesByRow(chain({ drivenProjects: [ETA] }), rowOf).size).toBe(0);
  });
});
