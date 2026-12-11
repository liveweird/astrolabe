import type { TeamChainMember, TeamCriticalChain, TeamView } from "../api/teams";
import { ghostRowId } from "./dependencyArrows";

/**
 * The team page's "Linked work" rows (2.4.0): the far ends of the links that touch this team's scheduled milestones - another team's milestone, or a whole project, WITH dates - as
 * dimmed read-only ghost rows, so the arrows that leave or enter the team's work end on a row instead of being dropped. Pure: the links, their status and every date are the SERVER's
 * (`view.dependencies`, far ends resolved); nothing is recomputed. A row's id is `ghostRowId`, so `arrowSpecsFor` draws the link's arrow unchanged (violated red). The rows join the critical
 * chain's (`teamChain.ts`) in ONE group, each distinct kind + id once (`.claude/docs/timeline-links.md` "The team page's linked rows").
 */

type Span = { start: string; end: string };

/** One far end of a link: what a ghost row's name, project, menu and bar need. It is the shape of a run preview's entry (`RunPreviewEntry`) minus the run's figures. */
export type LinkedEnd = {
  /** `ghost:m:<id>` / `ghost:p:<id>`: the row and its ghost bar. */
  rowId: string;
  kind: "MILESTONE" | "PROJECT";
  id: number;
  name: string;
  projectId: number;
  projectName: string;
  /** The milestone's team (null for a project). */
  teamId: number | null;
  teamName: string | null;
  /** The dates now; null = none (a run preview's row for a milestone that has no dates yet; a linked end always has them). */
  current: Span | null;
};

/** One row of the ghost group: a member of the critical chain or a linked end. */
export type GhostEntry = { source: "chain"; member: TeamChainMember } | { source: "linked"; end: LinkedEnd };

const byText = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);

type SortKey = { start: string; end: string; name: string; kind: string; id: number };

const keyOf = (entry: GhostEntry): SortKey =>
  entry.source === "chain"
    ? { start: entry.member.startDate, end: entry.member.endDate, name: entry.member.name, kind: entry.member.kind, id: entry.member.id }
    : { start: entry.end.current?.start ?? "", end: entry.end.current?.end ?? "", name: entry.end.name, kind: entry.end.kind, id: entry.end.id };

/** Start, end, name (case-insensitive), kind, id: the order of the ghost rows (the project page's, the chain's and the linked ones alike). */
const compareEntries = (a: GhostEntry, b: GhostEntry): number => {
  const x = keyOf(a);
  const y = keyOf(b);
  return byText(x.start, y.start) || byText(x.end, y.end) || byText(x.name.toLowerCase(), y.name.toLowerCase()) || byText(x.kind, y.kind) || x.id - y.id;
};

/**
 * Every far end of a drawable link of the team's SCHEDULED milestones, once per kind + id, in both directions (a predecessor or a successor of the team's work): the link's status is not
 * UNSCHEDULED, the near end is a scheduled milestone of this team (it has a row) and the far end is another team's milestone or a whole project with both dates. A link between two
 * milestones of this team adds nothing (both are rows already).
 */
function farEnds(view: Pick<TeamView, "team" | "scheduled" | "dependencies">): Map<string, LinkedEnd> {
  const scheduled = new Set(view.scheduled.map((milestone) => milestone.id));
  const ends = new Map<string, LinkedEnd>();
  for (const dependency of view.dependencies) {
    if (dependency.check.status === "UNSCHEDULED") continue;
    for (const [near, far] of [
      [dependency.predecessor, dependency.successor],
      [dependency.successor, dependency.predecessor],
    ] as const) {
      if (near.kind !== "MILESTONE" || !scheduled.has(near.id)) continue;
      if (far.kind === "MILESTONE" && far.teamId === view.team.id) continue;
      if (far.startDate === null || far.endDate === null) continue;
      const rowId = ghostRowId(far);
      if (ends.has(rowId)) continue;
      ends.set(rowId, {
        rowId,
        kind: far.kind,
        id: far.id,
        name: far.name,
        projectId: far.projectId,
        projectName: far.projectName,
        teamId: far.teamId,
        teamName: far.teamName,
        current: { start: far.startDate, end: far.endDate },
      });
    }
  }
  return ends;
}

/**
 * The far ends the critical chain does not already draw (`ends`: a chain member keeps the chain's row, with its Slack figure and its emphasis) and whether the team has any far end at
 * all (`any`: false = nothing outside the team is linked to its scheduled work, the page's note).
 */
export function linkedEnds(view: Pick<TeamView, "team" | "scheduled" | "dependencies">, chain: Pick<TeamCriticalChain, "members"> | undefined): { ends: LinkedEnd[]; any: boolean } {
  const far = farEnds(view);
  const taken = new Set((chain?.members ?? []).map(ghostRowId));
  return { ends: [...far.values()].filter((end) => !taken.has(end.rowId)), any: far.size > 0 };
}

/** Every day the linked rows show, for the page's grow-only range. */
export const linkedDays = (ends: readonly LinkedEnd[]): string[] => ends.flatMap((end) => (end.current === null ? [] : [end.current.start, end.current.end]));

/** The chain's members and the linked ends as ONE group in the ghost rows' order; neither input is changed. */
export function ghostGroup(chain: Pick<TeamCriticalChain, "members"> | undefined, linked: readonly LinkedEnd[]): GhostEntry[] {
  const entries: GhostEntry[] = [
    ...(chain?.members ?? []).map((member): GhostEntry => ({ source: "chain", member })),
    ...linked.map((end): GhostEntry => ({ source: "linked", end })),
  ];
  return entries.sort(compareEntries);
}
