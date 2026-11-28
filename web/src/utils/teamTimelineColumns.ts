import type { TFunction } from "i18next";
import type { TeamView } from "../api/teams";
import { namesTwoPools } from "./poolColumn";
import type { TimelineColumn } from "./timelineModel";

/** The Flags column grows to `FLAGS_WITH_ROLLUP_WIDTH` while a scheduled row shows a Jira roll-up ("5/12 · 34 pt"). */
const FLAGS_WITH_ROLLUP_WIDTH = 210;
const COLUMN_WIDTHS = { name: 220, project: 150, estimate: 120, pool: 150, flags: 130, slack: 130, actions: 56 } as const;

/** Which of the team timeline's optional columns exist, all from the view (no stored answer, no second request). */
export type TeamColumnPlan = {
  /** Some scheduled milestone is linked to Jira or carries a flag. */
  flagsColumn: boolean;
  flagsWidth: number;
  /** The scheduled rows name two or more effective pools (2.0). */
  poolColumn: boolean;
};

export function teamColumnPlan(view: Pick<TeamView, "scheduled">): TeamColumnPlan {
  return {
    flagsColumn: view.scheduled.some((milestone) => milestone.jira !== null || milestone.flags.length > 0),
    flagsWidth: view.scheduled.some((milestone) => milestone.jira?.rollup != null) ? FLAGS_WITH_ROLLUP_WIDTH : COLUMN_WIDTHS.flags,
    poolColumn: namesTwoPools(view.scheduled),
  };
}

/**
 * The team timeline's sticky left columns, in the order its rows' cells are laid out: the milestone, Project, Estimate, then the optional Pool, Flags and Slack
 * (`criticalPath` is the page's toggle) just before Operations. Every column but the first and the last is `hideable` ("Hidden columns").
 */
export function teamTimelineColumns(t: TFunction, { flagsColumn, flagsWidth, poolColumn }: TeamColumnPlan, criticalPath: boolean): TimelineColumn[] {
  return [
    { id: "name", header: t("project.column.milestone"), width: COLUMN_WIDTHS.name },
    { id: "project", header: t("teams.view.column.project"), width: COLUMN_WIDTHS.project, hideable: true },
    { id: "estimate", header: t("teams.view.column.estimate"), width: COLUMN_WIDTHS.estimate, hideable: true },
    ...(poolColumn ? [{ id: "pool", header: t("pools.column"), width: COLUMN_WIDTHS.pool, hideable: true }] : []),
    ...(flagsColumn ? [{ id: "flags", header: t("roadmap.column.flags"), width: flagsWidth, hideable: true }] : []),
    ...(criticalPath ? [{ id: "slack", header: t("project.column.slack"), width: COLUMN_WIDTHS.slack, hideable: true }] : []),
    { id: "actions", header: t("common.table.operations"), width: COLUMN_WIDTHS.actions, iconOnly: true },
  ];
}
