import type { TeamChainLink, TeamChainMember, TeamCriticalChain, TeamDrivenProject } from "../api/teams";

/**
 * The way toward a driven project's end (2.9.0, `criticalChain.drivenChain`): the entities and links on a zero-slack path from this page's driving milestones (or the project's own start) forward
 * to the END of a project they drive, adapted to what the pages already draw. Pure: the block, its order, its caps and `truncated` are the SERVER's (`.claude/docs/timeline-links.md` "The driven
 * chain"); nothing is recomputed. Without the block (absent when there is no path, or the toggle is off and the key was never asked) every function answers what it did before 2.9.0.
 */

const NO_IDS: ReadonlySet<number> = new Set();

const keyOf = (member: Pick<TeamChainMember, "kind" | "id">) => `${member.kind}:${member.id}`;

const ascending = (a: number, b: number) => a - b;

/** Members of both blocks, one per kind + id: the chain block's member stands (its `hops` are to the page's own ends) and takes the driven projects' ids into its `chainOf`. */
function mergedMembers(chain: readonly TeamChainMember[], driven: readonly TeamChainMember[]): TeamChainMember[] {
  const merged = new Map(chain.map((member) => [keyOf(member), member]));
  for (const member of driven) {
    const own = merged.get(keyOf(member));
    merged.set(keyOf(member), own === undefined ? member : { ...own, chainOf: [...new Set([...own.chainOf, ...member.chainOf])].sort(ascending) });
  }
  return [...merged.values()];
}

/** The links of both blocks, one per id (the server lists a link once per block; a link on the chain and on a driven path is one arrow). */
function mergedLinks(chain: readonly TeamChainLink[], driven: readonly TeamChainLink[]): TeamChainLink[] {
  const seen = new Set(chain.map((link) => link.id));
  return [...chain, ...driven.filter((link) => !seen.has(link.id))];
}

/**
 * The block as the pages draw it: the chain's members and links PLUS the driven chain's, deduped (a member in both lists is one row, a link in both one arrow).
 * Everything else, the `drivenProjects` included,
 * is the block's. Without `drivenChain` the SAME object comes back, so a document with no path draws what it drew in 2.8.0.
 */
export function shownChain(chain: TeamCriticalChain | undefined): TeamCriticalChain | undefined {
  const driven = chain?.drivenChain;
  if (chain === undefined || driven === undefined) return chain;
  return { ...chain, members: mergedMembers(chain.members, driven.members), links: mergedLinks(chain.links, driven.links) };
}

/** The ids of the page's `dependencies[]` rows that lie on a driven path: their arrows are heavy and listed with the critical ones although the row's own `critical` is false. */
export const heavyIds = (chain: TeamCriticalChain | undefined): ReadonlySet<number> => {
  const ids = chain?.drivenChain?.dependencyIds;
  return ids === undefined || ids.length === 0 ? NO_IDS : new Set(ids);
};

/**
 * Row id -> the driven projects whose path holds a driven member that `rowOf` resolves to that row (the server's order of `drivenProjects`): the dimmed "drives Z" line and the bar's suffix of a
 * project page's ghost row. A member that has no row adds nothing.
 */
export function drivesByRow(chain: TeamCriticalChain | undefined, rowOf: (end: { kind: string; id: number }) => string | null): ReadonlyMap<string, readonly TeamDrivenProject[]> {
  const projectsOf = new Map<string, Set<number>>();
  for (const member of chain?.drivenChain?.members ?? []) {
    const row = rowOf(member);
    if (row === null) continue;
    const ids = projectsOf.get(row) ?? new Set<number>();
    for (const id of member.chainOf) ids.add(id);
    projectsOf.set(row, ids);
  }
  const rows = new Map<string, readonly TeamDrivenProject[]>();
  for (const [row, ids] of projectsOf) rows.set(row, (chain?.drivenProjects ?? []).filter((project) => ids.has(project.projectId)));
  return rows;
}
