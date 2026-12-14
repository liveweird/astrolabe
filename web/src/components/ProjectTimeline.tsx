import type { ReactNode, Ref } from "react";
import { useTranslation } from "react-i18next";
import type { ProjectView } from "../api/milestones";
import type { TeamDrivenProject } from "../api/teams";
import { useHolidays } from "../hooks/useHolidays";
import { useTeamColours } from "../hooks/useTeamColours";
import { useTimelineColumns } from "../hooks/useTimelineColumns";
import { drivesByMilestone, NO_DRIVES, startDriven } from "../utils/drives";
import { drivesByRow } from "../utils/drivenChain";
import { jiraTrayNote } from "../utils/flagSentences";
import { jiraTrayBars, siteUrls, type JiraWindow } from "../utils/jiraBars";
import { namesTwoPools } from "../utils/poolColumn";
import type { ProjectPreview } from "../utils/planProposal";
import { ghostRowId } from "../utils/dependencyArrows";
import { arrowSpecs, conflictsByBar, ghostRows, summaryRowNeeded, upstreamIndex } from "../utils/projectDependencies";
import type { TimelineColumn } from "../utils/timelineModel";
import type { TimelineScale, Zoom } from "../utils/timelineScale";
import { NameWithFlags } from "./MilestoneFlags";
import MilestoneMenu, { type MilestoneActions } from "./MilestoneMenu";
import EntityLink from "./EntityLink";
import NameCell from "./MilestoneNameCell";
import { previewRows } from "./ProjectTimelineProposal";
import { bandsOf, baselineRows, estimateText, ghostRow, hasMenu, jiraRows, milestoneRows, summaryRow, type DrivesByMilestone } from "./ProjectTimelineRows";
import Timeline, { type TimelineHandle } from "./Timeline";
import TimelineArrows from "./TimelineArrows";
import TimelineColumnsControl from "./TimelineColumnsControl";
import TimelineUnscheduledTray, { type TrayItem } from "./TimelineUnscheduledTray";

/** The Flags column grows to `FLAGS_WITH_ROLLUP_WIDTH` while a scheduled row shows a Jira roll-up ("5/12 · 34 pt"). */
const FLAGS_WITH_ROLLUP_WIDTH = 210;
const NO_DRIVES_BY_MILESTONE: DrivesByMilestone = new Map();
const COLUMN_WIDTHS = { name: 220, team: 130, estimate: 120, pool: 150, flags: 130, slack: 130, actions: 56 } as const;

/**
 * The project's timeline rows: the summary row (only while the project itself is a link endpoint), one row per scheduled milestone
 * (name, team, estimate, the row menu; one bar, editable only with the milestone's `can.schedule`), then a ghost row per external
 * link endpoint that has dates (with the critical path on, the whole critical chain's members too, 2.4.0);
 * the target window is a band; the links are arrows through the overlay slot. It must sit inside the
 * page's `TimelineDndContext`. Nothing here decides rights or checks — the flags and the server's `check` do.
 *
 * Jira (1.3, all from the view): while some scheduled milestone is linked or flagged there is a Flags column (the row's Jira key and its flags, the Jira ones and the calendar's
 * `NO_WORKING_DAY`, as the roadmap's icons, the sentences as the accessible label; a cell is empty only for a row that is neither linked nor flagged), and with `jira` (the page's window,
 * the "Jira dates" toggle on) each linked row gets a dashed shadow bar
 * of the dates Jira holds; a TRAY milestone that Jira dates gets a dimmed row of its own for that bar (1.16, after the baseline's appended rows), whose menu
 * schedules it on those dates for whoever may (1.17).
 *
 * Pools (2.0): while the scheduled rows name two or more effective pools there is a hideable Pool column after Estimate (the effective pool's name, and "own" on a
 * milestone that overrides its project's pool); with one pool in play it is not drawn at all.
 */
export default function ProjectTimeline({
  view,
  scale,
  onZoomChange,
  today,
  busy,
  actions,
  label,
  criticalPath,
  toolbar,
  jira,
  timelineRef,
  current = null,
  proposal,
}: {
  view: ProjectView;
  scale: TimelineScale;
  onZoomChange: (zoom: Zoom) => void;
  today: string;
  busy: boolean;
  actions: MilestoneActions;
  label: string;
  /** The critical-path toggle is on: the Slack column, the bar and arrow emphasis and the ghost rows' slack. */
  criticalPath: boolean;
  /** The Timeline's `toolbar` slot: the page's toggle buttons. */
  toolbar: ReactNode;
  /** The page's Jira window while the "Jira dates" toggle is on (each linked row's shadow bar), else `null`. */
  jira: JiraWindow | null;
  /** The Timeline's imperative handle, for the page's focus after "Schedule on Jira's dates" took the dashed row away. */
  timelineRef?: Ref<TimelineHandle>;
  /** The milestone the page was opened at (1.31, `?milestone=`): its row is marked `current`. */
  current?: number | null;
  /** A schedule proposal's preview (1.33): dashed bars, "(new)" rows, the summary row's proposed span; every bar read-only and no idle bands. Absent = the timeline as ever. */
  proposal?: ProjectPreview;
}) {
  const { t } = useTranslation();
  const { holidays, failed: holidaysFailed } = useHolidays();
  const colours = useTeamColours();
  const conflicts = conflictsByBar(view);
  // The Flags column exists while some scheduled milestone is linked to Jira or carries a flag (the view says so: no stored answer, no second request).
  const flagsColumn = view.scheduled.some((milestone) => milestone.jira !== null || milestone.flags.length > 0);
  const flagsWidth = view.scheduled.some((milestone) => milestone.jira?.rollup != null) ? FLAGS_WITH_ROLLUP_WIDTH : COLUMN_WIDTHS.flags;
  const poolColumn = namesTwoPools(view.scheduled);
  const columns: TimelineColumn[] = [
    { id: "name", header: t("project.column.milestone"), width: COLUMN_WIDTHS.name },
    { id: "team", header: t("project.column.team"), width: COLUMN_WIDTHS.team, hideable: true },
    { id: "estimate", header: t("project.column.estimate"), width: COLUMN_WIDTHS.estimate, hideable: true },
    ...(poolColumn ? [{ id: "pool", header: t("pools.column"), width: COLUMN_WIDTHS.pool, hideable: true }] : []),
    ...(flagsColumn ? [{ id: "flags", header: t("roadmap.column.flags"), width: flagsWidth, hideable: true }] : []),
    ...(criticalPath ? [{ id: "slack", header: t("project.column.slack"), width: COLUMN_WIDTHS.slack, hideable: true }] : []),
    { id: "actions", header: t("common.table.operations"), width: COLUMN_WIDTHS.actions, iconOnly: true },
  ];
  const columnView = useTimelineColumns("project", columns);
  const upstream = criticalPath ? upstreamIndex(view) : null;
  // The projects whose end each milestone drives (2.6.0): only while the toggle is on, so the toggle-off rows are the 2.5.x ones.
  const drives = criticalPath ? drivesByMilestone(view.criticalChain) : NO_DRIVES_BY_MILESTONE;
  // The projects whose end this project's own START drives (2.8.0): the summary row's, only while the toggle is on.
  const start = criticalPath ? startDriven(view.criticalChain) : NO_DRIVES;
  // The direct neighbours and, with the critical path on, the whole chain: one group of dimmed rows.
  const ghosts = ghostRows(view, criticalPath);
  // The projects whose end each ghost row lies on the way to (2.9.0, `drivenChain`): only while the toggle is on.
  const drivenRowsBy = criticalPath ? drivesByRow(view.criticalChain, ghosts.rowOf) : new Map<string, readonly TeamDrivenProject[]>();
  const appended = { criticalPath, flagsColumn, poolColumn, trayBars: jiraTrayBars(view.unscheduled, jira, t), scheduleOnJira: actions.scheduleOnJira };
  const built = [
    ...(summaryRowNeeded(view) || proposal !== undefined ? [summaryRow(view, t, conflicts, criticalPath, flagsColumn, poolColumn, start)] : []),
    ...milestoneRows(view, t, { actions, jira, conflicts, criticalPath, flagsColumn, poolColumn, colours, current, drives }),
    ...baselineRows(view, t, appended),
    ...jiraRows(view, t, appended),
    ...ghosts.endpoints.map((endpoint) => ghostRow(endpoint, t, upstream, flagsColumn, colours, poolColumn, drivenRowsBy.get(ghostRowId(endpoint)))),
  ];
  const rows = proposal === undefined ? built : previewRows(built, view, proposal, t, { colours, flagsColumn, criticalPath, poolColumn });
  const arrows = arrowSpecs(view, criticalPath, ghosts);
  return (
    <Timeline
      ref={timelineRef}
      label={label}
      scale={scale}
      onZoomChange={onZoomChange}
      today={today}
      columns={columnView.columns}
      hiddenColumns={columnView.hidden}
      scrollRef={columnView.scrollRef}
      rows={rows}
      bands={bandsOf(proposal === undefined ? view : { ...view, idleGaps: [] }, t)}
      holidays={holidays}
      holidaysFailed={holidaysFailed}
      busy={busy}
      toolbar={<><TimelineColumnsControl view={columnView} />{toolbar}</>}
      overlay={arrows.length === 0 ? undefined : (geometry) => <TimelineArrows arrows={arrows} geometry={geometry} />}
    />
  );
}

/**
 * The Unscheduled tray of the project's milestones without dates: drag onto the timeline (pointer) or Schedule (button), inside the same `TimelineDndContext`; `current` marks the milestone
 * the page was opened at.
 */
type ProjectTrayProps = { view: ProjectView; actions: MilestoneActions; label: string; current?: number | null; previewing?: boolean };

export function ProjectTray({ view, actions, label, current = null, previewing = false }: ProjectTrayProps) {
  const { t } = useTranslation();
  const canLink = view.project.can.createDependency;
  const sites = siteUrls(view.jiraSites);
  const items: TrayItem[] = view.unscheduled.map((milestone) => ({
    id: milestone.id,
    label: milestone.name,
    // A tray row has no Flags column: the Jira key and the flag icon sit beside the name and, for a Jira item that has dates the plan item lacks, the note says which.
    cells: [
      <NameWithFlags key="name" flags={milestone.flags} link={milestone.jira} sites={sites}>
        <NameCell milestone={milestone} note={jiraTrayNote(t, milestone.jira, milestone.flags)} />
      </NameWithFlags>,
      <EntityLink key="team" entity={{ kind: "team", id: milestone.teamId }} name={milestone.teamName} />,
      estimateText(t, milestone),
    ],
    canSchedule: milestone.can.schedule,
    // While a schedule proposal is open the tray is read-only: the Schedule button is disabled and the row cannot be dragged.
    disabled: previewing,
    current: milestone.id === current,
    actions: hasMenu(milestone, canLink) ? <MilestoneMenu milestone={milestone} actions={actions} canLink={canLink} /> : null,
  }));
  return (
    <TimelineUnscheduledTray
      label={label}
      columns={[t("project.column.milestone"), t("project.column.team"), t("project.column.estimate")]}
      items={items}
      emptyText={t("project.noUnscheduled")}
      onSchedule={(id) => {
        const milestone = view.unscheduled.find((m) => m.id === id);
        if (milestone !== undefined) actions.schedule(milestone);
      }}
    />
  );
}
