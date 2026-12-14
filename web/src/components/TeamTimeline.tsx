import type { ReactNode, Ref } from "react";
import { Group, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { TeamDrivenProject, TeamMilestone, TeamView } from "../api/teams";
import { useHolidays } from "../hooks/useHolidays";
import { useTeamColours } from "../hooks/useTeamColours";
import { useTimelineColumns } from "../hooks/useTimelineColumns";
import { barList, baselineBars, newSince, removedRows } from "../utils/baselineOverlay";
import { arrowSpecsFor, conflictsByBarFor, ghostRowId, markCriticalArrows } from "../utils/dependencyArrows";
import { idleBands } from "../utils/idleGaps";
import { withPinned } from "../utils/pinText";
import { teamColourVar } from "../utils/teamColours";
import { teamColumnPlan, teamTimelineColumns } from "../utils/teamTimelineColumns";
import { proposalBars, proposalRows, type TeamProposalView } from "../utils/scheduleProposal";
import { chainArrowSpecs, chainProjectNames } from "../utils/teamChain";
import { heavyIds, shownChain } from "../utils/drivenChain";
import { drivesByMilestone, drivesSentence, isMarked, NO_DRIVES } from "../utils/drives";
import { ghostGroup, type LinkedEnd } from "../utils/teamLinkedRows";
import type { TeamRunPreview } from "../utils/teamRunPreview";
import type { BarId, RovingTarget, TimelineBarData, TimelineRowData } from "../utils/timelineModel";
import type { TimelineScale, Zoom } from "../utils/timelineScale";
import { jiraTrayNote } from "../utils/flagSentences";
import { jiraBar, jiraTrayBars, siteUrls, type JiraWindow } from "../utils/jiraBars";
import { MilestoneFlags, NameWithFlags } from "./MilestoneFlags";
import PinMark from "./PinMark";
import PoolCell from "./PoolCell";
import DrivesSlackCell from "./DrivesSlackCell";
import MilestoneMenu, { type TeamActions } from "./TeamTimelineMenu";
import { baselineAppendedRows, estimateText, ghostGroupRows, jiraTrayAppendedRows, linkedRows, runDashedBars } from "./TeamTimelineRows";
import Timeline, { type TimelineHandle } from "./Timeline";
import TimelineArrows from "./TimelineArrows";
import TimelineColumnsControl from "./TimelineColumnsControl";
import TimelineLoadStrip from "./TimelineLoadStrip";
import TeamLoadSeries from "./TeamLoadSeries";
import { useLoadSeries } from "../hooks/useLoadSeries";
import { involvesPools } from "../utils/poolLoad";
import TimelineRowHandle from "./TimelineRowHandle";
import TimelineUnscheduledTray, { type TrayItem } from "./TimelineUnscheduledTray";
import EntityLink from "./EntityLink";

export type { TeamActions } from "./TeamTimelineMenu";

/**
 * The name with the description as dimmed text after it; one line (rows are a fixed height), the cell clips the rest. A row a preview appends is
 * marked "(new)"; `sinceBaseline` marks a milestone the picked baseline did not know; `note` (1.3) is a tray row's "Jira: start to end".
 */
function NameCell({ milestone, isNew = false, sinceBaseline = false, note, stop }: { milestone: TeamMilestone; isNew?: boolean; sinceBaseline?: boolean; note?: string; stop?: RovingTarget }) {
  const { t } = useTranslation();
  return (
    <Text component="span" size="sm" truncate>
      {/* The name leads to the milestone on its project's page (1.31); in the grid it is the name cell's one stop (`stop`), in the tray's table an ordinary link. */}
      <EntityLink entity={{ kind: "milestone", id: milestone.id, projectId: milestone.projectId }} name={milestone.name} size="sm" fw={500} stop={stop} />
      {milestone.pinned && <PinMark />}
      {isNew && (
        <Text span c="dimmed">
          {" "}
          {t("teams.proposal.newMark")}
        </Text>
      )}
      {sinceBaseline && (
        <Text span c="dimmed">
          {" "}
          {t("timeline.baseline.newMark")}
        </Text>
      )}
      {note !== undefined && (
        <Text span c="dimmed">
          {" "}
          {note}
        </Text>
      )}
      {milestone.description && (
        <Text span c="dimmed">
          {" "}
          {milestone.description}
        </Text>
      )}
    </Text>
  );
}

/** A timeline row's name cell: with `placement` (the viewer may reorder) the row's pointer-only drag handle comes first. */
function RowNameCell({ milestone, placement, sinceBaseline, stop }: { milestone: TeamMilestone; placement: { index: number; count: number } | null; sinceBaseline: boolean; stop: RovingTarget }) {
  if (placement === null) return <NameCell milestone={milestone} sinceBaseline={sinceBaseline} stop={stop} />;
  return (
    <Group gap={4} wrap="nowrap" style={{ minWidth: 0 }}>
      <TimelineRowHandle id={milestone.id} label={milestone.name} position={placement.index + 1} count={placement.count} />
      <NameCell milestone={milestone} sinceBaseline={sinceBaseline} stop={stop} />
    </Group>
  );
}

/** The accessible name of a bar, with the ", N conflicts" suffix when violated links end on it (so a screen-reader user on the bar hears it). */
const withConflicts = (t: TFunction, describe: string, count: number) => (count > 0 ? `${describe}, ${t("project.barConflicts", { count })}` : describe);

/** The ", on the critical path" suffix of a critical bar's accessible name (after any ", N conflicts"; the Timeline adds ", read-only" last). */
const withCritical = (t: TFunction, describe: string, critical: boolean) => (critical ? `${describe}, ${t("timeline.bar.critical")}` : describe);

/** The ", drives the end of Z" suffix of a bar's accessible name (2.5.0; after the critical one, before the Timeline's ", read-only"); nothing for a milestone that drives no other project. */
const withDrives = (t: TFunction, describe: string, drives: readonly TeamDrivenProject[]) => (drives.length > 0 ? `${describe}, ${drivesSentence(t, drives)}` : describe);

/** The milestone's proposal bar as a list of zero or one bars (to spread into a row). */
const proposalBarOf = (proposed: ReadonlyMap<number, TimelineBarData>, milestone: TeamMilestone): TimelineBarData[] => {
  const bar = proposed.get(milestone.id);
  return bar === undefined ? [] : [bar];
};

/**
 * The team's timeline: one row per scheduled milestone in the view's order (the team's own, or the project rank's by default), the
 * weekly load strip in the sticky header, and the dependency arrows between THIS timeline's rows (an end that is not a row here — a
 * project, an unscheduled milestone or another team's milestone that is not on the critical chain — is simply not drawn; the project's page is
 * where those are read). It must sit
 * inside the page's `TimelineDndContext`. Nothing here decides rights or checks — the view's `can` flags and the server's `check` do.
 *
 * With a `proposal` the timeline PREVIEWS it, read-only: every moved milestone that has a row gets a second, proposal-toned bar
 * beside its current one (the proposal's `drawn` moves only, 1.38: an unticked move of the viewer's has none, its row stays), a tray milestone the proposal schedules gets a row APPENDED
 * after the scheduled ones (only the proposal bar,
 * "(new)" after its name), the strip shows the proposed load instead, the current bars lose their handles, the row handles are gone and
 * the idle bands (about the current schedule) are not drawn. Arrows stay on the current bars; none ends on a proposal bar.
 *
 * With the view's `baseline` (`?baseline=N`) every row the baseline had scheduled gets a thin shadow bar under its bar, a milestone it did not
 * know reads "(new since the baseline)", and the baseline's milestones that are gone from the team (deleted, moved to another team) and the tray
 * milestones it had scheduled are appended as dimmed rows with the shadow bar only (after the scheduled rows, then a preview's rows). It coexists
 * with a proposal preview: three bars in a row, the tones differ.
 *
 * Jira (1.3, all from the view): while some scheduled milestone is linked or flagged there is a Flags column (the row's Jira key and its flags, the Jira ones and the calendar's
 * `NO_WORKING_DAY`, as the roadmap's icons, the sentences as the accessible label; a cell is empty only for a row that is neither linked nor flagged), and with `jira` (the page's window,
 * the "Jira dates" toggle on) each linked row gets a dashed shadow bar of the
 * dates Jira holds, beside the baseline's; a TRAY milestone that Jira dates gets a dimmed row of its own for that bar (1.16, after the baseline's rows, before a preview's),
 * whose menu schedules it on those dates for whoever may schedule the team's milestones (1.17).
 *
 * Pools (2.0): while the scheduled rows name two or more effective pools there is a hideable Pool column after Estimate (the effective pool, "own" on an override of the project's pool); the
 * bars keep the team's tint.
 *
 * With `criticalPath` (1.7, the page's toggle; the server's `slackDays`/`critical` per milestone toward ITS OWN project's end and the links' `critical`) a Slack
 * column appears after Flags (the project page's cell), a critical milestone's bar is emphasised (and its accessible name says so) and the critical links' arrows
 * are drawn heavier. Off, none of it is in the DOM. With the view's `criticalChain` (1.27, requested only while the toggle is on) the other teams' milestones and
 * whole projects on the chain through this team's work are appended as read-only ghost rows after the scheduled ones, and the chain's links are critical arrows between rows.
 * With its `drivenProjects` (2.5.0) a milestone that drives the end of another project is outlined too, says so in a second Slack line and in its bar's name
 * (`drives.ts`; the figure stays its own project's).
 * With `linked` (2.4.0, the "Linked work" toggle) every other far end of a drawable link of the team's work joins them in ONE group, ordered by start, end, name; the links' arrows reach them as ever.
 *
 * With a `run` (1.38, a cross-team run planned from this page, `proposal` being this team's block of it) the other teams' milestones and the whole projects that a link of this team's work names and
 * the run moves are appended after the chain's rows as dimmed ghost rows (the current dates a ghost bar, the proposed dates the dashed bar), the links' arrows reach them, and a chain row the run
 * moves takes the dashed bar instead of getting a second row.
 */
export default function TeamTimeline({
  view,
  scale,
  onZoomChange,
  today,
  busy,
  actions,
  label,
  proposal,
  toolbar,
  jira,
  criticalPath = false,
  timelineRef,
  run,
  linked = [],
}: {
  view: TeamView;
  scale: TimelineScale;
  onZoomChange: (zoom: Zoom) => void;
  today: string;
  busy: boolean;
  actions: TeamActions;
  label: string;
  proposal?: TeamProposalView;
  /** The Timeline's `toolbar` slot: the page's baseline picker and "Jira dates" toggle. */
  toolbar?: ReactNode;
  /** The page's Jira window while the "Jira dates" toggle is on (each linked row's shadow bar), else absent. */
  jira?: JiraWindow | null;
  /** The page's critical-path toggle (1.7): the Slack column, the critical bars' emphasis and the critical arrows. */
  criticalPath?: boolean;
  /** The Timeline's imperative handle, for the page's focus after "Schedule on Jira's dates" took the dashed row away. */
  timelineRef?: Ref<TimelineHandle>;
  /** The other teams' rows and bars of a cross-team run planned from this page (1.38), while it is open. */
  run?: TeamRunPreview | null;
  /** The page's "Linked work" rows (2.4.0, `useLinkedWork`; empty while the toggle is off): the far ends of the team's links that the critical chain does not already draw. */
  linked?: readonly LinkedEnd[];
}) {
  const { t } = useTranslation();
  const { holidays, failed: holidaysFailed } = useHolidays();
  const colours = useTeamColours();
  // The page's own team is the view's (always read, always coloured); the chain's other teams come from the cached teams read (1.29).
  const ownTint = teamColourVar(view.team.colour);
  const previewing = proposal !== undefined;
  // The strip's series (2.0): the Total or one pool, over the weeks it draws (a previewed proposal's, else the view's; the pools on offer are those of both); the picker is in the toolbar,
  // the strip is decoration.
  const load = useLoadSeries(proposal?.weeks ?? view.weeks, view.weeks);
  const stripLabel = previewing ? t("timeline.strip.proposedLabel") : t("teams.view.stripLabel");
  // The optional columns (`teamColumnPlan`): Flags while some scheduled milestone is linked or flagged, Pool while the scheduled rows name two or more pools.
  const plan = teamColumnPlan(view);
  const { flagsColumn, poolColumn } = plan;
  const sites = siteUrls(view.jiraSites);
  /**
   * The optional cells go just before the operations cell, Pool, Flags then Slack, each only while its column exists; `milestone` null = a row with nothing of
   * its own (empty cells). A tray milestone a preview appends has no slack (the cell renders nothing).
   */
  // The critical chain (1.27, only while the toggle is on; with the way to a driven project's end, 2.9.0) and the projects whose end each milestone drives (2.5.0, from
  // its block; empty without the keys).
  const chain = criticalPath ? shownChain(view.criticalChain) : undefined;
  const driven = drivesByMilestone(chain);
  const drivesOf = (id: number) => driven.get(id) ?? NO_DRIVES;
  const withOptional = (cells: TimelineRowData["cells"], milestone: TeamMilestone | null, own?: ReactNode): TimelineRowData["cells"] => {
    if (!poolColumn && !flagsColumn && !criticalPath) return cells;
    const pool = milestone === null ? "" : <PoolCell key="pool" poolId={milestone.effectivePoolId} own={milestone.poolId !== null} />;
    const flags = milestone === null ? "" : <MilestoneFlags key="flags" flags={milestone.flags} link={milestone.jira} sites={sites} />;
    const slack = milestone === null ? (own ?? "") : <DrivesSlackCell key="slack" slackDays={milestone.slackDays} critical={milestone.critical} drives={drivesOf(milestone.id)} />;
    return [...cells.slice(0, -1), ...(poolColumn ? [pool] : []), ...(flagsColumn ? [flags] : []), ...(criticalPath ? [slack] : []), ...cells.slice(-1)];
  };
  const proposed = proposalBars(proposal?.drawn ?? proposal?.moves ?? [], t);
  const columns = teamTimelineColumns(t, plan, criticalPath);
  const columnView = useTimelineColumns("team", columns);
  const rowIds = new Set<BarId>(view.scheduled.map((milestone) => milestone.id));
  // The chain's ghost rows (the other teams' members), so a link to one is an arrow like any other.
  const ghostIds = new Set<BarId>([...(chain?.members ?? []).map(ghostRowId), ...linked.map((end) => end.rowId)]);
  // A cross-team run's rows (1.38) are ghost rows too: the links' arrows reach them like the chain's. A run row that a chain or linked row already is takes the dashed bar there.
  const runRows = (run?.rows ?? []).filter((row) => !ghostIds.has(row.rowId));
  const runBars = run == null ? new Map<string, TimelineBarData>() : runDashedBars(run, t);
  for (const row of runRows) ghostIds.add(row.rowId);
  const barOf = (endpoint: { kind: string; id: number }): BarId | null => {
    if (endpoint.kind === "MILESTONE" && rowIds.has(endpoint.id)) return endpoint.id;
    const ghost = ghostRowId(endpoint);
    return ghostIds.has(ghost) ? ghost : null;
  };
  const conflicts = conflictsByBarFor(view.dependencies, barOf);
  const count = view.scheduled.length;
  const overlay = view.baseline;
  const shadows = overlay === undefined ? null : baselineBars(overlay, view.scheduled, t);
  const fresh = overlay === undefined ? null : newSince(overlay, view.scheduled);
  const rows: TimelineRowData[] = view.scheduled.map((milestone, index) => ({
    id: milestone.id,
    cells: withOptional([
      (stop: RovingTarget) => (
        <RowNameCell milestone={milestone} placement={view.team.can.editOrder && !previewing ? { index, count } : null} sinceBaseline={fresh?.has(milestone.id) === true} stop={stop} />
      ),
      (stop: RovingTarget) => (
        <EntityLink entity={{ kind: "project", id: milestone.projectId }} name={milestone.projectName} size="sm" truncate title={milestone.projectName} stop={stop} />
      ),
      estimateText(t, milestone),
      (stop: RovingTarget) => <MilestoneMenu milestone={milestone} view={view} actions={actions} placement={{ index, count }} trigger={stop} previewing={previewing} />,
    ], milestone),
    bars: [
      ...(milestone.startDate !== null && milestone.endDate !== null
        ? [
            {
              id: milestone.id,
              start: milestone.startDate,
              end: milestone.endDate,
              label: milestone.name,
              describe: withDrives(
                t,
                withCritical(
                  t,
                  withConflicts(
                    t,
                    withPinned(
                      t,
                      t("teams.view.barAria", {
                        name: milestone.name,
                        project: milestone.projectName,
                        start: milestone.startDate,
                        end: milestone.endDate,
                        estimate: estimateText(t, milestone),
                      }),
                      milestone.pinned,
                    ),
                    conflicts.get(milestone.id) ?? 0,
                  ),
                  criticalPath && milestone.critical,
                ),
                drivesOf(milestone.id),
              ),
              // The outline is the ONE predicate `isMarked`: critical toward its own project's end, or driving another project's end (2.5.0).
              ...(criticalPath && isMarked(milestone, drivesOf(milestone.id)) ? { emphasis: "critical" as const } : {}),
              editable: view.team.can.schedule && !previewing,
              tint: ownTint,
            },
          ]
        : []),
      ...proposalBarOf(proposed, milestone),
      ...barList(shadows?.get(milestone.id)),
      ...barList(jira == null ? undefined : jiraBar(milestone.id, milestone.name, milestone.jira, milestone.flags, jira, t)),
    ],
  }));
  // The baseline's rows and the tray milestones that Jira dates (1.16; `TeamTimelineRows`); the dashed rows' item is offered to whoever may schedule, never while a preview is open (1.17).
  const appended = overlay === undefined ? [] : removedRows(overlay, view.unscheduled, t);
  const appendedCtx = {
    view,
    t,
    withOptional,
    trayBars: jiraTrayBars(view.unscheduled, jira ?? null, t),
    scheduleOnJira: view.team.can.schedule && !previewing ? actions.scheduleOnJira : null,
  };
  // The ghost group (the chain's members and the linked ends, one order, 2.4.0) comes right after the team's own, then a run's other rows (1.38), before the baseline's and the tray's appended rows.
  rows.push(...ghostGroupRows(ghostGroup(chain, linked), { t, withOptional, projectNames: chainProjectNames(view, chain), colours, dashed: runBars }));
  rows.push(...linkedRows(runRows, { t, withOptional, colours, dashed: runBars }));
  rows.push(...baselineAppendedRows(appended, appendedCtx), ...jiraTrayAppendedRows(appended, appendedCtx));
  // A preview appends the tray milestones the proposal schedules: only the proposal bar (they have no current one).
  for (const milestone of proposalRows(view, proposal?.moves ?? [])) {
    rows.push({
      id: milestone.id,
      cells: withOptional([
        (stop: RovingTarget) => <NameCell milestone={milestone} isNew stop={stop} />,
        (stop: RovingTarget) => (
          <EntityLink entity={{ kind: "project", id: milestone.projectId }} name={milestone.projectName} size="sm" truncate title={milestone.projectName} stop={stop} />
        ),
        estimateText(t, milestone),
        (stop: RovingTarget) => <MilestoneMenu milestone={milestone} view={view} actions={actions} trigger={stop} previewing proposedRow />,
      ], milestone),
      bars: proposalBarOf(proposed, milestone),
    });
  }
  const drawn = arrowSpecsFor(view.dependencies, barOf);
  const arrows = criticalPath ? [...markCriticalArrows(drawn, view.dependencies, heavyIds(chain)), ...(chain === undefined ? [] : chainArrowSpecs(chain, barOf))] : drawn;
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
      bands={previewing ? [] : idleBands(view.idleGaps, t)}
      holidays={holidays}
      holidaysFailed={holidaysFailed}
      busy={busy}
      toolbar={<><TimelineColumnsControl view={columnView} /><TeamLoadSeries state={load} />{toolbar}</>}
      strip={{
        label: involvesPools(load.choices) ? t("pools.load.caption", { label: stripLabel, series: load.label }) : stripLabel,
        render: (stripScale) => (
          <TimelineLoadStrip weeks={load.weeks} scale={stripScale} pools={{ series: load.series === "total" ? null : load.label, nameOf: load.nameOf }} />
        ),
      }}
      overlay={arrows.length === 0 ? undefined : (geometry) => <TimelineArrows arrows={arrows} geometry={geometry} />}
    />
  );
}

/** The Unscheduled tray of the team's milestones without dates: drag onto the timeline (pointer) or Schedule (button), inside the same `TimelineDndContext`. */
export function TeamTray({ view, actions, label, previewing = false }: { view: TeamView; actions: TeamActions; label: string; previewing?: boolean }) {
  const { t } = useTranslation();
  const sites = siteUrls(view.jiraSites);
  const items: TrayItem[] = view.unscheduled.map((milestone) => ({
    id: milestone.id,
    label: milestone.name,
    cells: [
      // A tray row has no Flags column: the Jira key and the flag icon sit beside the name and, for a Jira item that has dates the plan item lacks, the note says which.
      <NameWithFlags key="name" flags={milestone.flags} link={milestone.jira} sites={sites}>
        <NameCell milestone={milestone} note={jiraTrayNote(t, milestone.jira, milestone.flags)} />
      </NameWithFlags>,
      <EntityLink key="project" entity={{ kind: "project", id: milestone.projectId }} name={milestone.projectName} size="sm" truncate title={milestone.projectName} />,
      estimateText(t, milestone),
    ],
    canSchedule: view.team.can.schedule,
    // While a proposal previews, the page is read-only: the Schedule button is disabled and the row cannot be dragged.
    disabled: previewing,
    actions: <MilestoneMenu milestone={milestone} view={view} actions={actions} previewing={previewing} />,
  }));
  return (
    <TimelineUnscheduledTray
      label={label}
      columns={[t("project.column.milestone"), t("teams.view.column.project"), t("teams.view.column.estimate")]}
      items={items}
      emptyText={t("project.noUnscheduled")}
      onSchedule={(id) => {
        const milestone = view.unscheduled.find((m) => m.id === id);
        if (milestone !== undefined) actions.schedule(milestone);
      }}
    />
  );
}
