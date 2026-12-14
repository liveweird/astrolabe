import type { TFunction } from "i18next";
import type { TeamCriticalChain, TeamDrivenProject, TeamMilestone } from "../api/teams";

/**
 * "Drives other projects" (2.5.0 team page, 2.6.0 project page): the view's `criticalChain.drivenProjects` (`GET /views/team/{id}?criticalChain=true`, `GET /views/project/{id}`), each entry another
 * project whose END milestones of the viewed team or project drive (zero slack toward it), turned around into what the page reads: per milestone the projects it drives, and the
 * rows of the Critical chain section's table. Pure: the entries, their order and their cap are the SERVER's; nothing is recomputed (`.claude/docs/timeline-links.md` "Driven ends").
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

/** What the table reads of a milestone (a team view's or a project view's): its figures toward its own project's end. */
export type DrivenMilestone = Pick<TeamMilestone, "id" | "name" | "projectId" | "slackDays" | "critical">;

/** A milestone that also names its project: the team page's rows (the table's Project column reads it); the project page's rows need no such name, every row is its own. */
export type NamedDrivenMilestone = DrivenMilestone & { projectName: string };

/** One row of the section's table: a scheduled milestone, its own project and slack (the row's own figures), and the projects it drives. */
export type DrivenRow<M extends DrivenMilestone = DrivenMilestone> = { milestone: M; drives: readonly TeamDrivenProject[] };

/** The table's rows in the page's own order (`view.scheduled`); an id the view does not hold as a scheduled milestone has no row to name and is left out. */
export function drivenRows<M extends DrivenMilestone>(view: { scheduled: readonly M[] }, chain: TeamCriticalChain | undefined): DrivenRow<M>[] {
  const byMilestone = drivesByMilestone(chain);
  if (byMilestone.size === 0) return [];
  return view.scheduled.flatMap((milestone) => {
    const drives = byMilestone.get(milestone.id);
    return drives === undefined ? [] : [{ milestone, drives }];
  });
}

/** The cell's second line: "drives Z" for one project, "drives 3 projects" for several (a plural family, `timeline.drives.cell`). */
export const drivesLine = (t: TFunction, drives: readonly TeamDrivenProject[]): string => t("timeline.drives.cell", { count: drives.length, project: drives[0]?.projectName ?? "" });

/** Every driven project's name in one sentence: the cell's `title` and the part of the bar's accessible description (`timeline.drives.bar`, translated whole, never concatenated). */
export const drivesSentence = (t: TFunction, drives: readonly TeamDrivenProject[]): string =>
  t("timeline.drives.bar", { count: drives.length, project: drives[0]?.projectName ?? "", projects: drives.map((project) => project.projectName).join("; ") });

/** The projects whose end THIS project's own start drives (2.8.0, `drivenByStart`: a zero-slack link out of the whole project); empty without the block, the key or such an entry. */
export const startDriven = (chain: TeamCriticalChain | undefined): readonly TeamDrivenProject[] => {
  const start = chain?.drivenProjects?.filter((project) => project.drivenByStart === true) ?? [];
  return start.length === 0 ? NO_DRIVES : start;
};

/** The summary row's Slack cell: "start drives Z" for one project, "start drives 3 projects" for several (a plural family, `timeline.drives.startCell`). */
export const startDrivesLine = (t: TFunction, start: readonly TeamDrivenProject[]): string => t("timeline.drives.startCell", { count: start.length, project: start[0]?.projectName ?? "" });

/** The summary bar's part of the accessible description and the cell's `title` (`timeline.drives.startBar`, translated whole): "its start drives the end of Z". */
export const startDrivesSentence = (t: TFunction, start: readonly TeamDrivenProject[]): string =>
  t("timeline.drives.startBar", { count: start.length, project: start[0]?.projectName ?? "", projects: start.map((project) => project.projectName).join("; ") });
