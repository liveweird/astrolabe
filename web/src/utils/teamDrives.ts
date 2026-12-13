import type { TFunction } from "i18next";
import type { TeamCriticalChain, TeamDrivenProject, TeamMilestone, TeamView } from "../api/teams";

/**
 * The team page's "drives other projects" (2.5.0): the view's `criticalChain.drivenProjects` (`GET /views/team/{id}?criticalChain=true`), each entry another project whose END
 * milestones of this team drive (zero slack toward it, whether or not the team works there), turned around into what the page reads: per milestone the projects it drives, and the
 * rows of the Critical chain section's table. Pure: the entries, their order and their cap are the SERVER's; nothing is recomputed (`.claude/docs/timeline-links.md` "The team page's chain rows").
 */

/** The no-drives list every milestone outside the block shares (a stable, empty array). */
export const NO_DRIVES: readonly TeamDrivenProject[] = [];

/** Milestone id -> the projects it drives, each list in the server's order (by name, then id). Without the block, or without the key, the map is empty. */
export function drivesByMilestone(chain: TeamCriticalChain | undefined): ReadonlyMap<number, readonly TeamDrivenProject[]> {
  const byMilestone = new Map<number, TeamDrivenProject[]>();
  for (const project of chain?.drivenProjects ?? []) {
    for (const id of project.milestoneIds) {
      const list = byMilestone.get(id);
      if (list === undefined) byMilestone.set(id, [project]);
      else list.push(project);
    }
  }
  return byMilestone;
}

/** The ONE predicate of the bar's outline: critical toward its own project's end (the figure) or driving another project's end (the block). */
export const isMarked = (milestone: Pick<TeamMilestone, "critical">, drives: readonly TeamDrivenProject[]): boolean => milestone.critical || drives.length > 0;

/** One row of the section's table: a scheduled milestone of the team, its own project and slack (the row's own figures), and the projects it drives. */
export type DrivenRow = { milestone: TeamMilestone; drives: readonly TeamDrivenProject[] };

/** The table's rows in the team's own order (`view.scheduled`); an id the view does not hold as a scheduled milestone has no row to name and is left out. */
export function drivenRows(view: Pick<TeamView, "scheduled">, chain: TeamCriticalChain | undefined): DrivenRow[] {
  const byMilestone = drivesByMilestone(chain);
  if (byMilestone.size === 0) return [];
  return view.scheduled.flatMap((milestone) => {
    const drives = byMilestone.get(milestone.id);
    return drives === undefined ? [] : [{ milestone, drives }];
  });
}

/** The cell's second line: "drives Z" for one project, "drives 3 projects" for several (a plural family, `teams.view.drives.cell`). */
export const drivesLine = (t: TFunction, drives: readonly TeamDrivenProject[]): string => t("teams.view.drives.cell", { count: drives.length, project: drives[0]?.projectName ?? "" });

/** Every driven project's name in one sentence: the cell's `title` and the part of the bar's accessible description (`teams.view.drives.bar`, translated whole, never concatenated). */
export const drivesSentence = (t: TFunction, drives: readonly TeamDrivenProject[]): string =>
  t("teams.view.drives.bar", { count: drives.length, project: drives[0]?.projectName ?? "", projects: drives.map((project) => project.projectName).join("; ") });
