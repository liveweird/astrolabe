@file:OptIn(ExperimentalSerializationApi::class)

package ch.nokillswit.planning

import ch.nokillswit.teams.CapacityPeriodResponse
import ch.nokillswit.teams.TeamColour
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable

/**
 * `GET /api/v1/views/team/{id}` - one team's schedule, capacity and load in one document (the documented view-endpoint shape
 * exception, `list-endpoints.md`; bounded by ONE team's milestones, about 100, their links and at most [MAX_LOAD_WEEKS] weeks). The
 * team's milestones are split like the page's two surfaces: [scheduled] (the timeline rows) and [unscheduled] (the tray), both in the
 * team's EFFECTIVE order ([effectiveOrder]: the team's own override first, then the global project rank).
 */
@Serializable
data class TeamView(
    /** The plan revision read FIRST, before the rows; the schedule PUT's `expectedRevision`. */
    val revision: Long,
    val team: TeamViewTeam,
    val order: TeamViewOrder,
    val capacity: TeamViewCapacity,
    /** One row per ISO week from the earliest scheduled start's Monday to the latest end's Sunday; empty while nothing is scheduled. */
    val weeks: List<WeekLoadView>,
    /** Whether the range was cut at [MAX_LOAD_WEEKS] weeks. */
    val weeksTruncated: Boolean,
    val scheduled: List<TeamMilestone>,
    val unscheduled: List<TeamMilestone>,
    /**
     * Every ACTIVE link with a MILESTONE end among the team's milestones, both ends resolved and checked, VIOLATED first - the project
     * view's [ProjectDependency] shape. Ends are resolved, not listed: no ghost rows here ([criticalChain] lists the chain's).
     */
    val dependencies: List<ProjectDependency>,
    /** The runs of 3 or more working days inside the scheduled milestones' derived span on which none of them is in progress, by start. */
    val idleGaps: List<IdleGapView>,
    /** The Jira connections a binding in scope links to (empty without a binding), once per document ([JiraSite]). */
    val jiraSites: List<JiraSite> = emptyList(),
    /** Present only for `?baseline=N`: the team against that baseline ([TeamBaseline]); absent otherwise (the bytes are unchanged). */
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val baseline: TeamBaseline? = null,
    /**
     * Present only for `?criticalChain=true` (1.27): the chain's members of other teams and the links between them
     * ([TeamCriticalChain]); absent otherwise (the bytes are unchanged).
     */
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val criticalChain: TeamCriticalChain? = null,
)

/** The [ch.nokillswit.teams.TeamResponse] fields plus what the caller may do with the team's plan. */
@Serializable
data class TeamViewTeam(
    val id: UInt,
    val name: String,
    val description: String?,
    val managerPersonId: UInt?,
    val managerName: String?,
    val colour: TeamColour,
    val createdAt: Long,
    val updatedAt: Long,
    val can: TeamViewCan,
    /**
     * The team-level flags (1.9): [FlagKind.FLOW_CAPACITY] (an enabled Flow link with open rows) or [FlagKind.FLOW_CAPACITY_PENDING]
     * (its sprint snapshot is incomplete), never both; else empty.
     */
    val flags: List<PlanFlag> = emptyList(),
)

/** Three names, one arithmetic ([PlanPermissions.canSchedule]): ADMIN, or the caller manages THIS team. */
@Serializable
data class TeamViewCan(val schedule: Boolean, val editCapacity: Boolean, val editOrder: Boolean)

/**
 * [custom]: the team has overridden the default order; [revision]: the team's order revision (`PUT /teams/{id}/milestone-order`'s);
 * [milestoneIds]: the stored custom order itself - the team's ACTIVE milestones currently on it that the manager listed, scheduled or not,
 * in stored position order (empty when not [custom]). The client needs the unscheduled listed ids to keep their places on its next PUT.
 */
@Serializable
data class TeamViewOrder(val custom: Boolean, val revision: Long, val milestoneIds: List<UInt>)

@Serializable
data class TeamViewCapacity(val periods: List<CapacityPeriodResponse>)

/**
 * [WeekLoad] on the wire: man-day figures as numbers with two decimals, the week as its Monday's ISO date. [flowCapacity] (1.9) is
 * the worst severity of the OPEN Flow capacity deviations whose held days meet the week; present only on the team view and only when
 * set (absent on the proposal's and the check's weeks, so their bytes are unchanged).
 *
 * The pool detail (V36, `capacity-pools.md` "Load") costs almost nothing while one pool is in play: [poolId] names it (the week's own
 * figures ARE that pool's); with two or more, [pools] lists each ([PoolWeekLoadView]) and [poolOverloaded] is true when some pool is
 * over its share, whether or not the total is. All three are absent otherwise (never null on the wire).
 */
@Serializable
data class WeekLoadView(
    val weekStart: String,
    val load: Double,
    val capacity: Double?,
    val overloaded: Boolean,
    val overloadMd: Double?,
    val maxWip: Int,
    val wipExceeded: Boolean,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val flowCapacity: FlagSeverity? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val poolId: UInt? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val pools: List<PoolWeekLoadView>? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val poolOverloaded: Boolean? = null,
)

/** One pool's week on the wire: [capacity] is null exactly when the week's is; [overloadMd] is present only when [overloaded]. */
@Serializable
data class PoolWeekLoadView(
    val poolId: UInt,
    val load: Double,
    val capacity: Double?,
    val overloaded: Boolean,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val overloadMd: Double? = null,
)

/**
 * A milestone of the team view: the [MilestoneResponse] fields plus the names of its project chain ([programId] and [workStreamId]
 * are the ids of the program and work stream named) and its project's rank, its Jira
 * link ([jira]: null = unbound; a disabled connection's dates are null) and its open Jira [flags] ([FlagKind.JIRA_DEVIATION] per
 * deviation).
 */
@Serializable
data class TeamMilestone(
    val id: UInt,
    val projectId: UInt,
    val name: String,
    val description: String?,
    val teamId: UInt,
    val teamName: String,
    val estimateMd: Double,
    val startDate: String?,
    val endDate: String?,
    /** V36: the milestone's own pool, null = it inherits its project's. */
    val poolId: UInt?,
    /** The pool the milestone's load counts against ([effectivePool]); the load kernels read it from here. */
    val effectivePoolId: UInt,
    val createdAt: Long,
    val updatedAt: Long,
    val projectName: String,
    val programId: UInt,
    val programName: String,
    val workStreamId: UInt,
    val workStreamName: String,
    /** The project's position in the global project rank (1-based); null = unranked. */
    val rankPosition: Int?,
    /** Working days this milestone could slip before ITS OWN project's end moves (the project view's figure, 1.7); null = unscheduled. */
    val slackDays: Int?,
    /** On the critical path toward its own project's end: zero [slackDays] (the project view says the same about the same milestone). */
    val critical: Boolean,
    /** The auto-proposal keeps these dates (V25); the manager or ADMIN pins through `can.schedule`. Only true while scheduled. */
    val pinned: Boolean,
    val jira: JiraLink? = null,
    val flags: List<PlanFlag> = emptyList(),
)

internal fun WeekLoad.toView() = WeekLoadView(
    weekStart = weekStart.toString(),
    load = load.toDouble(),
    capacity = capacity?.toDouble(),
    overloaded = overloaded,
    overloadMd = overloadMd?.toDouble(),
    maxWip = maxWip,
    wipExceeded = wipExceeded,
    poolId = pools.singleOrNull()?.poolId,
    pools = pools.takeIf { it.size > 1 }?.map { it.toView() },
    poolOverloaded = true.takeIf { pools.size > 1 && pools.any { p -> p.overloaded } },
)

private fun PoolWeekLoad.toView() = PoolWeekLoadView(poolId, load.toDouble(), capacity?.toDouble(), overloaded, overloadMd?.toDouble())
