@file:OptIn(ExperimentalSerializationApi::class)

package ch.nokillswit.planning

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable

/**
 * `GET /api/v1/views/project/{id}` — one project and its milestones in one document (the documented view-endpoint shape exception,
 * `list-endpoints.md`; bounded by ONE project's milestones, about 50). The milestones are split like the page's two surfaces: the
 * [scheduled] ones (the timeline rows) and the [unscheduled] ones (the tray). [span] and [drift] are DERIVED, never stored
 * ([SpanKernels]); every node carries the actions the CALLER may take (`can`, [PlanPermissions]).
 */
@Serializable
data class ProjectView(
    /** The plan revision read FIRST, before the rows; the client sends it back as a schedule write's `expectedRevision`. */
    val revision: Long,
    val project: ProjectViewProject,
    /** The earliest start to the latest end over the scheduled milestones; null when nothing is scheduled. */
    val span: DateSpan?,
    /** [span] against the project's target window, positive = later than the target; null unless both exist. */
    val drift: Drift?,
    /** By start, end, name (case-insensitive), id. */
    val scheduled: List<ProjectMilestone>,
    /** By name (case-insensitive), id. */
    val unscheduled: List<ProjectMilestone>,
    /**
     * Every ACTIVE link with an end in this project (the project itself or one of its milestones), both ends resolved and checked,
     * VIOLATED first ([ProjectDependency], `ProjectViewDependencies.kt`). Bounded by one project's links and the external projects
     * they touch.
     */
    val dependencies: List<ProjectDependency>,
    /** The runs of 3 or more working days inside [span] on which none of the project's milestones is in progress, by start. */
    val idleGaps: List<IdleGapView>,
    /** The entities of OTHER projects upstream of this project's end ([CriticalPath], `CriticalPathView.kt`). */
    val criticalPath: CriticalPath,
    /**
     * The whole critical chain toward this project's end, beyond its direct neighbours (2.4.0): every critical upstream entity, nearest
     * first, and the critical links between two of them ([TeamCriticalChain], `TeamCriticalChain.kt`; capped, `truncated`). Always
     * present, live (a `?baseline=N` does not change it), the same for every caller. Since 2.6.0 it also carries `drivenProjects` and
     * `drivenTruncated`: the other projects whose end a milestone of this project drives (live too, same caps as the team view).
     */
    val criticalChain: TeamCriticalChain,
    /** The Jira connections a binding in scope links to (empty without a binding), once per document ([JiraSite]). */
    val jiraSites: List<JiraSite> = emptyList(),
    /** Present only for `?baseline=N`: the project against that baseline ([ProjectBaseline]); absent otherwise (bytes unchanged). */
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val baseline: ProjectBaseline? = null,
)

/** [DaySpan] on the wire: ISO `YYYY-MM-DD` strings, inclusive. */
@Serializable
data class DateSpan(val start: String, val end: String)

/**
 * The [PlanProject] fields plus the names of the project's program and work stream, and the project-level actions. [jira] is the
 * project's own Jira link (null = unbound; a disabled connection keeps it, dates null); [flags] its Jira flags
 * ([FlagKind.JIRA_DEVIATION] per open deviation of its own binding and the [FlagKind.JIRA_MILESTONES] roll-up of its milestones' - the
 * SAME list the roadmap row carries for the Jira kinds; the drift and rank flags are the roadmap's).
 */
@Serializable
data class ProjectViewProject(
    val id: UInt,
    val programId: UInt,
    val workStreamId: UInt,
    val programName: String,
    val workStreamName: String,
    val name: String,
    val description: String?,
    val ownerPersonId: UInt,
    val ownerName: String,
    val targetStart: String?,
    val targetEnd: String?,
    val poolId: UInt,
    val createdAt: Long,
    val updatedAt: Long,
    val can: ProjectViewCan,
    val jira: JiraLink? = null,
    val flags: List<PlanFlag> = emptyList(),
)

@Serializable
data class ProjectViewCan(
    val edit: Boolean,
    val delete: Boolean,
    val editTargetWindow: Boolean,
    val createMilestone: Boolean,
    val createDependency: Boolean,
)

/**
 * A milestone as the project view shows it: the [MilestoneResponse] fields (dates null = unscheduled) plus the caller's `can`, its Jira
 * link ([jira]: null = unbound; a disabled connection's dates are null) and its open Jira [flags] ([FlagKind.JIRA_DEVIATION] per
 * deviation).
 */
@Serializable
data class ProjectMilestone(
    val id: UInt,
    val projectId: UInt,
    val name: String,
    val description: String?,
    val teamId: UInt,
    val teamName: String,
    val estimateMd: Double,
    val startDate: String?,
    val endDate: String?,
    /** V36: the milestone's own pool, null = it inherits the project's. */
    val poolId: UInt?,
    /** The pool the milestone's load counts against ([effectivePool]). */
    val effectivePoolId: UInt,
    val createdAt: Long,
    val updatedAt: Long,
    /** Working days this milestone could slip before THIS project's end moves ([CriticalPathKernels]); null = unscheduled. */
    val slackDays: Int?,
    /** On the critical path: zero [slackDays] (every milestone ending on the project's end, and any driving chain into it). */
    val critical: Boolean,
    /** The auto-proposal keeps these dates (V25); the team's manager or ADMIN pins (`can.schedule`). Only true while scheduled. */
    val pinned: Boolean,
    val can: ProjectMilestoneCan,
    val jira: JiraLink? = null,
    val flags: List<PlanFlag> = emptyList(),
)

@Serializable
data class ProjectMilestoneCan(val edit: Boolean, val delete: Boolean, val schedule: Boolean)

/**
 * A link of the project view: both [predecessor] and [successor] resolved ([DependencyEndpoint]; a project end carries its DERIVED
 * span, an end in another project its own project's name), the stored [type] and [lagDays], its [check] and the caller's `can`.
 */
@Serializable
data class ProjectDependency(
    val id: UInt,
    val predecessor: DependencyEndpoint,
    val successor: DependencyEndpoint,
    val type: DependencyType,
    val lagDays: Int,
    val check: DependencyCheck,
    /**
     * A zero-slack link on the viewed project's critical chain. On the team view (1.7): on the chain of a project one of the team's
     * milestones belongs to (a link driving only a project none of them belongs to is not marked).
     */
    val critical: Boolean,
    val can: ProjectDependencyCan,
    /**
     * Present only on the PROJECT view's `?baseline=N` and only when the baseline froze its links (1.26): true = this link is not
     * among them (made since the baseline), false = it is. Absent otherwise (no parameter, a baseline taken before 1.26, the team view).
     */
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val newSinceBaseline: Boolean? = null,
)

/**
 * [edit]: the caller may change the link's type and lag (`PlanPermissions.canEditDependency`); [delete]: the caller may delete it
 * (`canDeleteDependency`). Both are `canManage` on the SUCCESSOR's project chain today - two flags so that the day the rules diverge no
 * client has to change.
 */
@Serializable
data class ProjectDependencyCan(val edit: Boolean, val delete: Boolean)
