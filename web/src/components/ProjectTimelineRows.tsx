import type { ReactNode } from "react";
import { Box, Text } from "@mantine/core";
import type { TFunction } from "i18next";
import type { DependencyEndpoint } from "../api/dependencies";
import type { ProjectMilestone, ProjectView, UpstreamEntity } from "../api/milestones";
import type { TeamDrivenProject } from "../api/teams";
import { barList, baselineBars, newSince, removedRows } from "../utils/baselineOverlay";
import { drivesSentence, isMarked, NO_DRIVES, startDrivesLine, startDrivesSentence } from "../utils/drives";
import { idleBands } from "../utils/idleGaps";
import { addDays } from "../utils/isoDate";
import { baselineUnscheduledIds, jiraBar, jiraScheduleDates, jiraTrayRowId, jiraTrayRows, siteUrls, type JiraWindow } from "../utils/jiraBars";
import { withPinned } from "../utils/pinText";
import { ghostRowId } from "../utils/dependencyArrows";
import { projectRowId, summaryCritical, upstreamOf } from "../utils/projectDependencies";
import { teamTint, type TeamColour } from "../utils/teamColours";
import type { BarId, RovingTarget, TimelineBandData, TimelineBarData, TimelineRowData } from "../utils/timelineModel";
import { AppendedRowName, BaselineRowName } from "./BaselineParts";
import DrivesSlackCell from "./DrivesSlackCell";
import JiraRowMenu from "./JiraRowMenu";
import { MilestoneFlags } from "./MilestoneFlags";
import MilestoneMenu, { type MilestoneActions } from "./MilestoneMenu";
import NameCell from "./MilestoneNameCell";
import PoolCell from "./PoolCell";
import { SecondLine } from "./PlanProjectCells";
import TeamNameCell from "./TeamNameCell";
import EntityLink from "./EntityLink";
import { manDaysText } from "../utils/formatNumber";

/*
 * The view -> `TimelineRowData` adapter of the project timeline: the pure builders `ProjectTimeline` composes (the summary row, a milestone row, the
 * baseline's removed rows, a ghost row, the bands). Nothing here decides rights or checks; the flags and the server's `check` do.
 */

/** The estimate with its unit ("12.25 man-days"). */
export const estimateText = (t: TFunction, milestone: ProjectMilestone) => manDaysText(t, milestone.estimateMd);

/** Does the caller have any row action on this milestone? Without one there is no menu (and, in the grid, a plain static cell stays the stop). */
export const hasMenu = ({ can }: ProjectMilestone, canLink: boolean) => can.edit || can.schedule || can.delete || canLink;

/**
 * The target window as a band across every row, and — when the derived span ends after the target — the overrun in the drift tone;
 * then one hatched `idle` band per idle gap the server lists, after them so the hatch is painted over the window's tint.
 */
export function bandsOf(view: ProjectView, t: TFunction): TimelineBandData[] {
  const { targetStart, targetEnd } = view.project;
  const bands: TimelineBandData[] = [];
  if (targetStart !== null && targetEnd !== null) {
    bands.push({ id: "window", start: targetStart, end: targetEnd, label: t("project.windowBand", { start: targetStart, end: targetEnd }), tone: "window" });
    if (view.span !== null && view.drift !== null && view.drift.endDays > 0) {
      bands.push({ id: "drift", start: addDays(targetEnd, 1), end: view.span.end, label: t("project.driftBand", { count: view.drift.endDays }), tone: "drift" });
    }
  }
  return [...bands, ...idleBands(view.idleGaps, t)];
}

/**
 * The critical-path emphasis of one bar, applied only while the page's toggle is on: the bar's `emphasis` (the outline) and the suffixes of its accessible name. The outline is
 * `isMarked` (critical, or driving another project's end - `drives`, 2.6.0); the words are separate: ", on the critical path" only when the entity IS critical, and the drives
 * phrase (", drives the end of Z") only for a milestone that drives. A bar marked only because it drives says the second alone. Anything else keeps its name and carries no `emphasis` at all.
 * The summary bar passes the projects its START drives (2.8.0) with `startDrivesSentence` instead: the same two rules, another sentence.
 */
const emphasized = (
  t: TFunction,
  critical: boolean,
  describe: string,
  drives: readonly TeamDrivenProject[] = NO_DRIVES,
  sentence: (t: TFunction, drives: readonly TeamDrivenProject[]) => string = drivesSentence,
): Pick<TimelineBarData, "describe" | "emphasis"> => {
  const named = critical ? `${describe}, ${t("timeline.bar.critical")}` : describe;
  const said = drives.length > 0 ? `${named}, ${sentence(t, drives)}` : named;
  return isMarked({ critical }, drives) ? { describe: said, emphasis: "critical" } : { describe: said };
};

/**
 * The cells of a row with the optional Pool cell (2.0, while the rows name two or more pools), the Flags cell (1.3, while some scheduled milestone is linked to Jira or flagged) and then the
 * Slack cell (while the toggle is on)
 * before the actions cell (the last one): `null` = that column is not shown, `""` = shown and empty.
 */
export const withOptional = (cells: TimelineRowData["cells"], flags: ReactNode | null, slack: ReactNode | null, pool: ReactNode | null = null): TimelineRowData["cells"] => [
  ...cells.slice(0, -1),
  ...(pool === null ? [] : [pool]),
  ...(flags === null ? [] : [flags]),
  ...(slack === null ? [] : [slack]),
  ...cells.slice(-1),
];

/** The accessible name of an own bar, with the ", N conflicts" suffix when violated links end on it (so a screen-reader user on the bar hears it). */
const withConflicts = (t: TFunction, describe: string, count: number) => (count > 0 ? `${describe}, ${t("project.barConflicts", { count })}` : describe);

/**
 * The summary row: the project itself as a dependency endpoint (its name, its derived span as a hollow bar; no bar while nothing is
 * scheduled). Present only while some link ends on the whole project. `start` (2.8.0, empty while the toggle is off) = the projects whose end this project's own start drives: the bar is outlined and
 * named for it, and the Slack cell says it in one dimmed line (`data-drives-start`; never `data-drives`, the milestone cells' marker).
 */
export function summaryRow(
  view: ProjectView,
  t: TFunction,
  conflicts: ReadonlyMap<BarId, number>,
  criticalPath: boolean,
  flagsColumn: boolean,
  poolColumn: boolean,
  start: readonly TeamDrivenProject[] = NO_DRIVES,
): TimelineRowData {
  const id = projectRowId(view.project.id);
  const { name } = view.project;
  return {
    id,
    cells: withOptional(
      [
        <Text key="name" component="span" size="sm" truncate>
          <Text span fw={500}>
            {name}
          </Text>
          <Text span c="dimmed">
            {" "}
            {t("project.summaryTag")}
          </Text>
        </Text>,
        "",
        "",
        null,
      ],
      flagsColumn ? "" : null,
      criticalPath ? (
        start.length === 0 ? (
          ""
        ) : (
          <Box key="slack" data-drives-start={start.length} title={startDrivesSentence(t, start)} style={{ minWidth: 0 }}>
            <SecondLine>{startDrivesLine(t, start)}</SecondLine>
          </Box>
        )
      ) : null,
      poolColumn ? "" : null,
    ),
    bars:
      view.span === null
        ? []
        : [
            {
              id,
              start: view.span.start,
              end: view.span.end,
              label: name,
              ...emphasized(t, criticalPath && summaryCritical(view), withConflicts(t, t("timeline.bar.summary", { name, start: view.span.start, end: view.span.end }), conflicts.get(id) ?? 0), start, startDrivesSentence),
              editable: false,
              tone: "summary",
            },
          ],
  };
}

/**
 * A ghost row: another project's milestone (or another project's span) that a link of this project ends on. Read-only and dimmed;
 * its name is the way to that project's page (a function cell, so the link is the row's one stop). With the critical-path toggle on
 * (`upstream` is then the server's lookup by kind + id) it shows the neighbour's slack and is emphasised when that entity is critical. `drives` (2.9.0, `drivesByRow`) = the driven projects
 * whose path the row lies on: the outline, the bar's ", drives the end of Z" and a second dimmed line in the Slack cell, "drives Z", as a milestone's.
 */
export function ghostRow(
  endpoint: DependencyEndpoint,
  t: TFunction,
  upstream: ReadonlyMap<string, UpstreamEntity> | null,
  flagsColumn: boolean,
  colours: ReadonlyMap<number, TeamColour>,
  poolColumn: boolean,
  drives: readonly TeamDrivenProject[] = NO_DRIVES,
): TimelineRowData {
  const id = ghostRowId(endpoint);
  const start = endpoint.startDate ?? "";
  const end = endpoint.endDate ?? "";
  const text = endpoint.kind === "MILESTONE" ? t("project.ghostName", { project: endpoint.projectName, name: endpoint.name }) : endpoint.name;
  const entry = upstream === null ? undefined : upstreamOf(upstream, endpoint);
  // A milestone end names its team (a whole-project end has none): its colour tints the ghost bar and marks the Team cell (1.29).
  const colour = endpoint.teamId === null ? undefined : colours.get(endpoint.teamId);
  return {
    id,
    cells: withOptional(
      [
        (stop: RovingTarget) => (
          <EntityLink
            entity={endpoint.kind === "MILESTONE" ? { kind: "milestone", id: endpoint.id, projectId: endpoint.projectId } : { kind: "project", id: endpoint.projectId }}
            name={text}
            size="sm"
            c="dimmed"
            truncate
            // The visible text is the ghost's sentence ("Project - name"): the accessible name keeps it and says where the link leads.
            aria-label={t(endpoint.kind === "MILESTONE" ? "project.ghostMilestoneLinkAria" : "project.ghostLinkAria", { text, project: endpoint.projectName })}
            stop={stop}
          />
        ),
        // dimmed like the name: a ghost row is another project's, read-only
        endpoint.teamName === null ? "" : (stop: RovingTarget) => <TeamNameCell name={endpoint.teamName ?? ""} colour={colour} dimmed teamId={endpoint.teamId ?? undefined} stop={stop} />,
        "",
        null,
      ],
      flagsColumn ? "" : null,
      upstream === null ? null : <DrivesSlackCell key="slack" slackDays={entry?.slackDays ?? null} critical={entry?.critical === true} absent={entry === undefined} drives={drives} />,
      poolColumn ? "" : null,
    ),
    bars: [
      {
        id,
        start,
        end,
        label: endpoint.name,
        ...emphasized(
          t,
          entry?.critical === true,
          t("timeline.bar.ghost", { label: t("project.ghostSpan", { name: endpoint.name, start, end }), project: endpoint.projectName }),
          drives,
        ),
        editable: false,
        tone: "ghost",
        ...teamTint(colours, endpoint.teamId),
      },
    ],
  };
}

/** What the milestone and baseline rows need beyond the view: the page's critical-path toggle and whether the Flags and Pool columns are shown. */
type RowOptions = { criticalPath: boolean; flagsColumn: boolean; poolColumn: boolean };

/** The projects each of this project's milestones drives (`drivesByMilestone` of the view's block); empty while the toggle is off, so the rows are the ones of 2.5.x. */
export type DrivesByMilestone = ReadonlyMap<number, readonly TeamDrivenProject[]>;

/**
 * One row per scheduled milestone (name, team, estimate, the row menu; one bar, editable only with the milestone's `can.schedule`), each with its
 * baseline shadow bar and, with `jira` (the "Jira dates" toggle on), its dashed Jira bar.
 */
export function milestoneRows(
  view: ProjectView,
  t: TFunction,
  { actions, jira, conflicts, criticalPath, flagsColumn, poolColumn, colours, current, drives }: RowOptions & {
    drives: DrivesByMilestone;
    actions: MilestoneActions;
    jira: JiraWindow | null;
    conflicts: ReadonlyMap<BarId, number>;
    colours: ReadonlyMap<number, TeamColour>;
    current: number | null;
  },
): TimelineRowData[] {
  const canLink = view.project.can.createDependency;
  const sites = siteUrls(view.jiraSites);
  const drivesOf = (id: number) => drives.get(id) ?? NO_DRIVES;
  // With `?baseline=` the view carries the overlay - a shadow bar per row the baseline had scheduled, a dimmed "(new …)" mark on a milestone it did not know.
  const overlay = view.baseline;
  const shadows = overlay === undefined ? null : baselineBars(overlay, view.scheduled, t);
  const fresh = overlay === undefined ? null : newSince(overlay, view.scheduled);
  return view.scheduled.map((milestone) => ({
    id: milestone.id,
    // The milestone the page was opened at (`?milestone=`): its row is marked.
    current: milestone.id === current,
    cells: withOptional(
      [
        <NameCell key="name" milestone={milestone} mark={fresh?.has(milestone.id) === true ? t("timeline.baseline.newMark") : undefined} />,
        (stop: RovingTarget) => <TeamNameCell name={milestone.teamName} colour={colours.get(milestone.teamId)} teamId={milestone.teamId} stop={stop} />,
        estimateText(t, milestone),
        // A function cell holds its own focusable; with no menu the cell stays a static stop, so the tab stop never lands on a missing element.
        hasMenu(milestone, canLink) ? (stop: RovingTarget) => <MilestoneMenu milestone={milestone} actions={actions} canLink={canLink} trigger={stop} /> : null,
      ],
      flagsColumn ? <MilestoneFlags key="flags" flags={milestone.flags} link={milestone.jira} sites={sites} /> : null,
      criticalPath ? <DrivesSlackCell key="slack" slackDays={milestone.slackDays} critical={milestone.critical} drives={drivesOf(milestone.id)} /> : null,
      // The effective pool, with the "own" word on an override (2.0).
      poolColumn ? <PoolCell key="pool" poolId={milestone.effectivePoolId} own={milestone.poolId !== null} /> : null,
    ),
    bars: [
      ...(milestone.startDate !== null && milestone.endDate !== null
        ? [
            {
              id: milestone.id,
              start: milestone.startDate,
              end: milestone.endDate,
              label: milestone.name,
              ...emphasized(
                t,
                criticalPath && milestone.critical,
                withConflicts(
                  t,
                  withPinned(
                    t,
                    t("project.barAria", {
                      name: milestone.name,
                      team: milestone.teamName,
                      start: milestone.startDate,
                      end: milestone.endDate,
                      estimate: estimateText(t, milestone),
                    }),
                    milestone.pinned,
                  ),
                  conflicts.get(milestone.id) ?? 0,
                ),
                drivesOf(milestone.id),
              ),
              editable: milestone.can.schedule,
              ...teamTint(colours, milestone.teamId),
            },
          ]
        : []),
      ...barList(shadows?.get(milestone.id)),
      ...barList(jira === null ? undefined : jiraBar(milestone.id, milestone.name, milestone.jira, milestone.flags, jira, t)),
    ],
  }));
}

/**
 * What the appended rows need: the page's options, the tray milestones' Jira bars (`jiraTrayBars`, empty while the "Jira dates" toggle is off) and the
 * page's "Schedule on Jira's dates" (1.17).
 */
type AppendedOptions = RowOptions & { trayBars: ReadonlyMap<number, TimelineBarData>; scheduleOnJira: (milestone: ProjectMilestone) => void };

/**
 * The actions cell of a dashed Jira bar's row (1.17): "Schedule on Jira's dates" for a caller who may schedule THIS milestone (its own `can.schedule`)
 * while Jira's two dates are a usable pair; otherwise `null`, 1.16's cell (no menu, the cell stays a static stop).
 */
function jiraRowMenu(milestone: ProjectMilestone | undefined, scheduleOnJira: (milestone: ProjectMilestone) => void): TimelineRowData["cells"][number] {
  const dates = milestone === undefined || !milestone.can.schedule ? null : jiraScheduleDates(milestone.jira);
  if (milestone === undefined || dates === null) return null;
  return (stop: RovingTarget) => <JiraRowMenu name={milestone.name} start={dates.start} end={dates.end} onSchedule={() => scheduleOnJira(milestone)} trigger={stop} />;
}

/**
 * The baseline's milestones that are gone, and the ones now in the tray that it had scheduled: dimmed rows appended after the current ones, the shadow bar
 * only - plus, on an "unscheduled" row whose milestone Jira dates (1.16), that milestone's dashed Jira bar after the shadow.
 */
export function baselineRows(view: ProjectView, t: TFunction, { criticalPath, flagsColumn, poolColumn, trayBars, scheduleOnJira }: AppendedOptions): TimelineRowData[] {
  const overlay = view.baseline;
  if (overlay === undefined) return [];
  return removedRows(overlay, view.unscheduled, t).map((row) => ({
    id: row.id,
    cells: withOptional(
      [
        <BaselineRowName key="name" row={row} />,
        <Text key="team" component="span" size="sm" c="dimmed">
          {row.teamName}
        </Text>,
        <Text key="estimate" component="span" size="sm" c="dimmed">
          {manDaysText(t, row.estimateMd)}
        </Text>,
        row.reason === "unscheduled" && trayBars.has(row.milestoneId) ? jiraRowMenu(view.unscheduled.find((m) => m.id === row.milestoneId), scheduleOnJira) : null,
      ],
      flagsColumn ? "" : null,
      criticalPath ? "" : null,
      poolColumn ? "" : null,
    ),
    bars: [row.bar, ...barList(row.reason === "unscheduled" ? trayBars.get(row.milestoneId) : undefined)],
  }));
}

/**
 * The rows of the tray milestones that Jira dates (1.16) and that have no baseline row: dimmed, the dashed Jira bar only, never an arrow end,
 * after the baseline's rows. Its menu (for whoever may schedule the milestone) is "Schedule on Jira's dates"; once scheduled the milestone's own row carries the same bar.
 */
export function jiraRows(view: ProjectView, t: TFunction, { criticalPath, flagsColumn, poolColumn, trayBars, scheduleOnJira }: AppendedOptions): TimelineRowData[] {
  const taken = baselineUnscheduledIds(view.baseline === undefined ? [] : removedRows(view.baseline, view.unscheduled, t));
  return jiraTrayRows(view.unscheduled, trayBars, taken).map((milestone) => ({
    id: jiraTrayRowId(milestone.id),
    cells: withOptional(
      [
        <AppendedRowName key="name" name={milestone.name} mark={t("timeline.jiraUnscheduledMark")} />,
        (stop: RovingTarget) => <EntityLink entity={{ kind: "team", id: milestone.teamId }} name={milestone.teamName} size="sm" c="dimmed" truncate stop={stop} />,
        <Text key="estimate" component="span" size="sm" c="dimmed">
          {estimateText(t, milestone)}
        </Text>,
        jiraRowMenu(milestone, scheduleOnJira),
      ],
      flagsColumn ? "" : null,
      criticalPath ? "" : null,
      poolColumn ? "" : null,
    ),
    bars: barList(trayBars.get(milestone.id)),
  }));
}
