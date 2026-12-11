import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Stack, Text } from "@mantine/core";
import { IconCalendarStats } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError } from "../api/http";
import { deleteMilestone, type ProjectMilestone } from "../api/milestones";
import { deleteProject } from "../api/plan";
import BaselineMovement from "../components/BaselineMovement";
import { PickedLoadState } from "../components/BaselineParts";
import BaselinePicker from "../components/BaselinePicker";
import ConfirmDeleteModal from "../components/ConfirmDeleteModal";
import EmptyState from "../components/EmptyState";
import ErrorAlert from "../components/ErrorAlert";
import MilestoneScheduleModal from "../components/MilestoneScheduleModal";
import ProjectPageHeader from "../components/ProjectPageHeader";
import ProjectPicker from "../components/ProjectPicker";
import ProjectProposal from "../components/ProjectProposal";
import ProjectsStart from "../components/ProjectsStart";
import ProjectViewNotices from "../components/ProjectViewNotices";
import CriticalChain from "../components/CriticalChain";
import CriticalPathToggle from "../components/CriticalPathToggle";
import IdleGaps from "../components/IdleGaps";
import JiraBarsToggle from "../components/JiraBarsToggle";
import JiraUnlinkModal from "../components/JiraUnlinkModal";
import MilestoneArrivalNotice from "../components/MilestoneArrivalNotice";
import ProjectDependencies from "../components/ProjectDependencies";
import ProjectEditors from "../components/ProjectEditors";
import ProjectFacts from "../components/ProjectFacts";
import type { MilestoneActions } from "../components/MilestoneMenu";
import ProjectTimeline, { ProjectTray } from "../components/ProjectTimeline";
import type { TimelineHandle } from "../components/Timeline";
import TimelineDndContext from "../components/TimelineDndContext";
import TimelineTitle from "../components/TimelineTitle";
import UnscheduledTraySection from "../components/UnscheduledTraySection";
import { useDeleteConfirm } from "../hooks/useDeleteConfirm";
import { forgetLastProject, useRememberProject } from "../hooks/useLastProject";
import { useBaselinePick, useDropUnknownPick } from "../hooks/useBaselinePick";
import { useCriticalPathPick } from "../hooks/useCriticalPathPick";
import { useProjectChain } from "../hooks/useProjectChain";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { useJiraPlanLinks } from "../hooks/useJiraPlanLinks";
import { useJiraBarsPick } from "../hooks/useJiraBarsPick";
import { useLocalToday } from "../hooks/useLocalToday";
import { useJiraUnlink } from "../hooks/useJiraUnlink";
import { useMilestoneArrival } from "../hooks/useMilestoneArrival";
import { useMilestoneSchedule } from "../hooks/useMilestoneSchedule";
import { useUnscheduledArrival } from "../hooks/useUnscheduledArrival";
import { useProjectProposal } from "../hooks/useProjectProposal";
import { useRowMenuFocus } from "../hooks/useRowMenuFocus";
import { isOneOf, useStoredState } from "../hooks/useStoredState";
import { baselineDays } from "../utils/baselineOverlay";
import { localIsoDate } from "../utils/isoDate";
import { jiraPageRange, jiraScheduleDates } from "../utils/jiraBars";
import { markKey, projectMarks, type JiraMark } from "../utils/jiraMarks";
import { planPath, projectsPath } from "../utils/planLinks";
import { needsJiraConnections, type Editor } from "../utils/projectEditor";
import { growSeenRange, type SeenRange } from "../utils/seenRange";
import { linksOfMilestone } from "../utils/projectDependencies";
import { chainDays } from "../utils/teamChain";
import { refreshJiraAndTimelines, refreshQueriesAfterMutation } from "../utils/queryRefresh";
import { saveErrorMessage } from "../utils/saveError";
import { dropOutcome } from "../utils/timelineDrag";
import { useTimelineTextScale } from "../hooks/useTimelineTextScale";
import { defaultRange, makeScale, MILESTONE_ZOOMS, toEpochDay, type Zoom } from "../utils/timelineScale";

/** The schedule dialog remembers the plan revision of the view it was opened on: its save must stale-409 if THIS milestone moved since. */
type Scheduling = { milestone: ProjectMilestone; revision: number };

/**
 * The project view (`/projects/:id`; the bare `/projects` is `ProjectsStart`, the same page without a project): the project's facts, its scheduled milestones on the shared timeline and the
 * Unscheduled
 * tray. What each control offers comes from the view's `can:{…}` flags — the owner chain edits a milestone's plan fields, ONLY
 * the team's manager or an ADMIN moves its dates, so a bar is read-only for anyone else. Every date change (a drag, a resize, the
 * Schedule button, the schedule dialog) goes through the one write path `useMilestoneSchedule`.
 */
export default function ProjectView() {
  const { id } = useParams();
  if (id === undefined) return <ProjectsStart />;
  // Keyed by the id: another project's page starts from its own range and editors.
  return <ProjectPage key={id} id={Number(id)} />;
}

function ProjectPage({ id }: { id: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // v0.9: the baseline pick (one for every timeline page) keys the view's query; the typed 400 "unknown baseline" clears it.
  const { pick, setPick } = useBaselinePick();
  const schedule = useMilestoneSchedule(id, pick);
  const { view, query } = schedule;
  // 1.33: the schedule proposal previewed on the timeline; its lock refuses the date writes below while a run is requested or open.
  const proposal = useProjectProposal(id, schedule);
  const dropping = useDropUnknownPick(query.error, pick, setPick);
  // The project `/projects` opens next: remembered once this page has loaded, forgotten with the project.
  useRememberProject(id, view !== undefined);
  // The "Jira dates" toggle (1.3, remembered, on by default; offered only where the view links a Jira site).
  const jiraBars = useJiraBarsPick();
  const [zoom, setZoom] = useStoredState<Zoom>("timeline.zoom", "week", isOneOf(MILESTONE_ZOOMS));
  // The viewer's text size, read ONCE here: the scale's week day column and the Timeline's rows follow it (`scale.textScale`).
  const textScale = useTimelineTextScale();
  // The critical-path highlight (v0.7), remembered like the zoom: the Slack column, the bar and arrow emphasis, the badges and the Critical chain section.
  const { shown: criticalPath, setShown: setCriticalPath } = useCriticalPathPick();
  // 2.4.0: with it on the whole chain is rows; the count of the rows it adds is said once per switch-on.
  useProjectChain(view, criticalPath, schedule.announce);
  const [editor, setEditor] = useState<Editor | null>(null);
  // What is linked comes from the view itself. "Link to Jira…" is offered only where a connection can take the link: the shared links read (any signed-in user;
  // the Plan page's), asked only of someone who may edit; the bind and the import dialogs offer its `connections[]` too (a dialog open asks for it regardless).
  const jiraSites = useJiraPlanLinks(view?.project.can.edit === true || needsJiraConnections(editor));
  const canLinkJira = jiraSites.connections?.some((connection) => connection.enabled) === true;
  const [scheduling, setScheduling] = useState<Scheduling | null>(null);
  useDialogFocus(editor !== null);
  useDialogFocus(scheduling !== null);
  // The earliest and latest day this page has shown: the range only ever grows, so a drag never shifts the bars under the pointer.
  const [seen, setSeen] = useState<SeenRange | null>(null);
  // "Today" is the viewer's own calendar day (their local date), not UTC: the today line and the Schedule button agree with their wall calendar.
  const today = useLocalToday();

  const refreshPlan = () => refreshQueriesAfterMutation(queryClient, ["plan"]);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // "Schedule on Jira's dates" takes the dashed row (and its kebab) away: the focus goes to the milestone's own row (`useRowMenuFocus`).
  const timelineRef = useRef<TimelineHandle>(null);
  const rowFocus = useRowMenuFocus(timelineRef);
  // 1.31: a milestone's address (`?milestone=`) marks and focuses its row (or its tray row) once the view is here, then leaves the address.
  const arrival = useMilestoneArrival(view, query.isSuccess && !query.isFetching, timelineRef);
  // `?milestones=unscheduled` (Home's "not scheduled" figure, the old Milestones address) brings the Unscheduled section into view and focuses its heading once the view is here, then leaves
  // the address.
  const unscheduledRef = useRef<HTMLHeadingElement>(null);
  useUnscheduledArrival(view !== undefined && query.isSuccess && !query.isFetching, unscheduledRef);
  const unlinkJira = useJiraUnlink(titleRef);
  const removeMilestone = useDeleteConfirm<{ milestone: ProjectMilestone; links: number }>({
    mutationFn: ({ milestone }) => deleteMilestone(milestone.id),
    onSuccess: refreshPlan,
    successMessage: t("project.toast.milestoneDeleted"),
    focusAfterDelete: titleRef,
  });
  const removeProject = useDeleteConfirm<{ id: number; name: string; milestones: number; links: number }>({
    mutationFn: (project) => deleteProject(project.id),
    // Leave first: the unmounted page's query is then only invalidated, never refetched for a project that is gone.
    onSuccess: async (project) => {
      forgetLastProject(project.id);
      navigate(planPath);
      await refreshQueriesAfterMutation(queryClient, ["plan"], ["roadmap"]);
    },
    successMessage: t("project.toast.projectDeleted"),
    // The page is left: `useFocusMainOnNavigation` owns the focus (this hook unmounts with the page, so there is nothing to fight).
    focusAfterDelete: null,
  });

  if (!view) {
    const notFound = !Number.isInteger(id) || (query.error instanceof ApiError && query.error.status === 404);
    return (
      <PickedLoadState
        kind="project"
        isLoading={query.isLoading}
        error={query.error}
        backTo={{ to: projectsPath, label: t("project.backToProjects") }}
        switcher={<ProjectPicker projectId={notFound ? null : id} />}
        pick={pick}
        isError={query.isError}
        dropping={dropping}
        notFound={notFound}
        onClearPick={() => setPick(null)}
      />
    );
  }

  const { project } = view;
  const marks = projectMarks(view);
  // Nothing on the page is the caller's to change: neither the project's own actions (a roadmap editor's target window included) nor any milestone's (a team's manager schedules) nor any link's.
  const canAct = (can: Record<string, boolean>) => Object.values(can).some(Boolean);
  const readOnly = !canAct(project.can) && ![...view.scheduled, ...view.unscheduled].some((m) => canAct(m.can)) && !view.dependencies.some((d) => canAct(d.can));
  // Every day the page shows: the milestones, the window and every link end (a ghost row's, so an arrow to a far-away one is in range).
  const linkEnds = view.dependencies.flatMap((d) => [d.predecessor, d.successor]);
  const planDates = [
    ...view.scheduled.flatMap((m) => [m.startDate, m.endDate]),
    ...linkEnds.flatMap((e) => [e.startDate, e.endDate]),
    // With the critical path on, the whole chain's members are rows too (2.4.0).
    ...(criticalPath ? chainDays(view.criticalChain) : []),
    project.targetStart,
    project.targetEnd,
    ...baselineDays(view.baseline),
    ...proposal.days,
  ].filter(
    (d): d is string => d !== null,
  );
  // The Jira window (the plan's own dates padded by a year) bounds the shadow bars and what they add to the range: a mistyped Jira date cannot stretch the page.
  const { window: jiraWindowNow, dates } = jiraPageRange(jiraBars.shown, planDates, [...view.scheduled, ...view.unscheduled], today);
  const grown = growSeenRange(seen, dates);
  if (grown !== null) setSeen(grown);
  const scale = makeScale(zoom, defaultRange(seen === null ? [] : [seen.min, seen.max], today, zoom), textScale);

  /** The Schedule button: one calendar week from the later of today and the project's target start (the tray's pointer drop uses the same week). */
  const scheduleByButton = (milestone: ProjectMilestone) => {
    const clickedToday = localIsoDate();
    const start = project.targetStart !== null && project.targetStart > clickedToday ? project.targetStart : clickedToday;
    const span = dropOutcome("tray", null, 0, toEpochDay(start));
    if (span !== null) schedule.commit(milestone.id, span.start, span.end, { announce: true });
  };

  /** The dialog closes once its change is taken, or when its milestone is gone (nothing left to edit); a refusal keeps it open, saying so inside. */
  const commitFromDialog = (target: Scheduling, start: string | null, end: string | null) => {
    const taken = schedule.commit(target.milestone.id, start, end, { announce: true, revision: target.revision, ownRefusalAlert: true });
    if (taken || !schedule.has(target.milestone.id)) setScheduling(null);
  };

  /** The dashed row's item: Jira's REAL dates (never the bar's, which may be cut at the window) through the same write path as every other date change. */
  const scheduleOnJira = (milestone: ProjectMilestone) => {
    const dates = jiraScheduleDates(milestone.jira);
    if (dates !== null) rowFocus.keep(milestone.id, schedule.commit(milestone.id, dates.start, dates.end, { announce: true }));
  };

  const requestUnlink = (mark: JiraMark | undefined, name: string) => {
    if (mark !== undefined) unlinkJira.requestDelete({ bindingId: mark.bindingId, key: mark.key, name });
  };
  const actions: MilestoneActions = proposal.lockActions({
    edit: (milestone) => setEditor({ kind: "edit", milestone }),
    editSchedule: (milestone) => setScheduling({ milestone, revision: view.revision }),
    unschedule: (milestone) => schedule.commit(milestone.id, null, null, { announce: true }),
    pin: (milestone, pinned) => schedule.pin(milestone.id, pinned),
    remove: (milestone) => removeMilestone.requestDelete({ milestone, links: linksOfMilestone(view, milestone.id) }),
    schedule: scheduleByButton,
    scheduleOnJira,
    addDependency: (milestone) => setEditor({ kind: "dependency", successor: { kind: "MILESTONE", id: milestone.id } }),
    linkJira: (milestone) => setEditor({ kind: "jira", target: { level: "MILESTONE", id: milestone.id, name: milestone.name } }),
    jiraKeyOf: (milestone) => marks.byNode.get(markKey("MILESTONE", milestone.id))?.key,
    unlinkJira: (milestone) => requestUnlink(marks.byNode.get(markKey("MILESTONE", milestone.id)), milestone.name),
  });
  const milestoneCount = view.scheduled.length + view.unscheduled.length;
  const canTrayEdit = view.unscheduled.some((m) => m.can.schedule);
  const closeEditor = () => setEditor(null);
  const dependencies = (
    <ProjectDependencies
      view={view}
      onAdd={() => setEditor({ kind: "dependency", successor: null })}
      onEdit={(dependency) => setEditor({ kind: "editDependency", dependency })}
      showCritical={criticalPath}
    />
  );
  const toolbar = (
    <>
      <BaselinePicker pick={pick} onPick={setPick} current={view.baseline} disabled={schedule.pending} />
      <CriticalPathToggle shown={criticalPath} onChange={setCriticalPath} />
      {view.jiraSites.length > 0 && <JiraBarsToggle shown={jiraBars.shown} onChange={jiraBars.setShown} />}
    </>
  );
  const saved = async () => {
    closeEditor();
    await refreshQueriesAfterMutation(queryClient, ["plan"], ["roadmap"]);
  };
  const bound = async () => {
    closeEditor();
    // A link is not plan state, but the views carry its flags and bar: the Jira queries and the timeline views are re-read.
    await refreshJiraAndTimelines(queryClient);
  };
  const deleteErrors = (error: unknown) =>
    saveErrorMessage(error, t, {
      forbidden: "project.saveForbidden",
      notFound: "project.saveGone",
      failedStatus: "common.error.actionFailedStatus",
      failed: "common.error.actionFailed",
    });

  return (
    <Stack gap="md">
      <ProjectPageHeader
        titleRef={titleRef}
        project={project}
        marks={marks}
        canLinkJira={canLinkJira}
        onNewMilestone={() => setEditor({ kind: "create" })}
        onEdit={() => setEditor({ kind: "project" })}
        onLinkJira={() => setEditor({ kind: "jira", target: { level: "PROJECT", id: project.id, name: project.name } })}
        onImportJira={() => setEditor({ kind: "jiraImport" })}
        onUnlinkJira={(mark) => requestUnlink(mark, project.name)}
        onDelete={() => removeProject.requestDelete({ id: project.id, name: project.name, milestones: milestoneCount, links: view.dependencies.length })}
      />
      <ProjectFacts view={view} marks={marks} />
      {readOnly && (
        <Text size="sm" c="dimmed" role="note">
          {t("project.readOnly")}
        </Text>
      )}

      {query.isError && <ErrorAlert error={query.error} title={t("project.loadFailed")} />}
      <ProjectViewNotices schedule={schedule} />
      <MilestoneArrivalNotice gone={arrival.gone} onClose={arrival.dismiss} />

      {milestoneCount === 0 ? (
        <EmptyState icon={IconCalendarStats} label={t("project.noMilestones")} hint={project.can.createMilestone ? t("project.noMilestonesHint") : t("project.noMilestonesHintReadOnly")} />
      ) : (
        <TimelineDndContext scale={scale} onSchedule={proposal.guardDrop((barId, start, end) => schedule.commit(Number(barId), start, end))}>
          <Stack gap="xs">
            <TimelineTitle title={t("project.timelineTitle")} saving={schedule.pending} />
            <ProjectTimeline
              view={view}
              scale={scale}
              onZoomChange={setZoom}
              today={today}
              busy={schedule.pending}
              actions={actions}
              label={t("project.timelineAria")}
              criticalPath={criticalPath}
              toolbar={toolbar}
              jira={jiraWindowNow}
              timelineRef={timelineRef}
              current={arrival.marked}
              proposal={proposal.preview}
            />
          </Stack>
          <UnscheduledTraySection hasItems={view.unscheduled.length > 0} canSchedule={canTrayEdit} headingRef={unscheduledRef}>
            <ProjectTray view={view} actions={actions} label={t("project.trayAria")} current={arrival.marked} previewing={proposal.preview !== undefined} />
          </UnscheduledTraySection>
          {/* After the tray, not between: the tray's pointer drop needs it close to the timeline (and in view with it). */}
          <ProjectProposal proposal={proposal} announce={schedule.announce} />
        </TimelineDndContext>
      )}
      {/* After the tray, not between: the tray's pointer drop needs it close to the timeline (and in view with it). */}
      {dependencies}
      {/* Between the links and the idle gaps; only with the timeline (its toggle is the way out of it). */}
      {criticalPath && milestoneCount > 0 && <CriticalChain view={view} />}
      {/* Only with something scheduled: an empty or all-tray project has no span to be idle in. */}
      {view.scheduled.length > 0 && <IdleGaps gaps={view.idleGaps} scope="project" />}
      {/* v0.9: the accessible surface of the shadow bars, present while a baseline is picked. */}
      {view.baseline !== undefined && <BaselineMovement baseline={view.baseline} live={[...view.scheduled, ...view.unscheduled]} scope="project" />}

      <ProjectEditors editor={editor} view={view} links={jiraSites} onClose={closeEditor} onSaved={saved} onBound={bound} />
      {scheduling !== null && (
        <MilestoneScheduleModal
          milestone={scheduling.milestone}
          refused={schedule.refused}
          onSchedule={(start, end) => commitFromDialog(scheduling, start, end)}
          onUnschedule={() => commitFromDialog(scheduling, null, null)}
          onClose={() => setScheduling(null)}
        />
      )}

      <JiraUnlinkModal confirm={unlinkJira} />
      <ConfirmDeleteModal
        confirm={removeMilestone}
        title={t("project.milestone.deleteTitle")}
        errorTitle={t("project.milestone.deleteFailed")}
        errorMessage={deleteErrors}
        body={({ milestone, links }) => (
          <>
            {t("project.milestone.deleteBody", { name: milestone.name })}
            {links > 0 && ` ${t("project.dependency.deleteWith", { count: links })}`}
          </>
        )}
      />
      <ConfirmDeleteModal
        confirm={removeProject}
        title={t("project.deleteProject.title")}
        errorTitle={t("project.deleteProject.failed")}
        errorMessage={deleteErrors}
        body={(target) => (
          <>
            {target.milestones === 0
              ? t("project.deleteProject.bodyEmpty", { name: target.name })
              : t("project.deleteProject.body", { name: target.name, count: target.milestones })}
            {target.links > 0 && ` ${t("project.dependency.deleteWith", { count: target.links })}`}
          </>
        )}
      />
    </Stack>
  );
}
