package ch.nokillswit.planning

import ch.nokillswit.infra.db.active
import ch.nokillswit.infra.time.WorkingCalendar
import ch.nokillswit.teams.CapacityPeriodResponse
import ch.nokillswit.teams.TeamCapacityService
import ch.nokillswit.teams.activeCapacityPeriods
import ch.nokillswit.teams.decodePoolSplit
import ch.nokillswit.teams.toCapacityPeriodResponse
import kotlinx.coroutines.flow.toList
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.r2dbc.*
import java.math.BigDecimal

/*
 * The row loading of the team view (`GET /views/team/{id}`), split out of `TeamViewService` to keep both small. Every function runs
 * INSIDE the view's read transaction (the service opens it) and nowhere else.
 */

/** A milestone of the team: its wire form [view], the stored [span] (null = unscheduled), its [estimate] and the ordering [key]. */
internal class TeamMilestoneRow(val view: TeamMilestone, val span: DaySpan?, val estimate: BigDecimal, val key: OrderKey) {
    /** The row as the baseline comparison sees it (the unrounded estimate). */
    fun live() = LiveMilestone(view.id, view.projectId, view.teamId, view.name, estimate, span)

    /** The row with its slack and critical flag from its OWN project's [path] (null = the project has nothing scheduled). */
    fun withCriticalPath(path: CriticalPathResult?) = TeamMilestoneRow(
        view = view.copy(
            slackDays = path?.slackByMilestone?.get(view.id)?.let { Math.toIntExact(it) },
            critical = path != null && view.id in path.criticalMilestones,
        ),
        span = span, estimate = estimate, key = key,
    )
}

/**
 * Every ACTIVE milestone of [teamId] with its project, program and work stream names and its project's rank position (`roadmap_entries`,
 * left-joined: unranked = null), read WITHOUT an `active()` filter on the ancestors - an active milestone's project, program and work
 * stream are always active (the deletes cascade or refuse), the `ownerNames` reasoning. [positions] are the team's own order positions
 * ([positionsOf]), looked up FROM these active milestones, never the other way round. [calendar] raises each scheduled row's
 * `NO_WORKING_DAY` flag.
 */
internal suspend fun teamMilestoneRows(
    teamId: UInt,
    teamName: String,
    positions: Map<UInt, Int>,
    calendar: WorkingCalendar,
): List<TeamMilestoneRow> {
    val milestones = MilestoneService.Milestones
    val projects = ProjectService.Projects
    val programs = ProgramService.Programs
    val streams = WorkStreamService.WorkStreams
    val ranks = RoadmapService.RoadmapEntries
    return milestones.innerJoin(projects, { milestones.projectId }, { projects.id })
        .innerJoin(programs, { projects.programId }, { programs.id })
        .innerJoin(streams, { programs.workStreamId }, { streams.id })
        .join(ranks, JoinType.LEFT, onColumn = milestones.projectId, otherColumn = ranks.projectId)
        .select(
            milestones.columns +
                listOf(projects.name, projects.poolId, programs.id, programs.name, streams.id, streams.name, ranks.position),
        )
        .where { (milestones.teamId eq teamId) and milestones.active() }
        .toList()
        .map { row ->
            val id = row[milestones.id].value
            val start = row[milestones.startDate]
            val end = row[milestones.endDate]
            val rank = row.getOrNull(ranks.position) // null: the LEFT JOIN found no entry (unranked)
            val span = spanOf(start, end)
            TeamMilestoneRow(
                span = span,
                estimate = row[milestones.estimateMd],
                key = OrderKey(
                    customPosition = positions[id],
                    projectRank = rank,
                    projectName = row[projects.name],
                    projectId = row[milestones.projectId].value,
                    start = start,
                    end = end,
                    name = row[milestones.name],
                    id = id,
                ),
                view = TeamMilestone(
                    id = id,
                    projectId = row[milestones.projectId].value,
                    name = row[milestones.name],
                    description = row[milestones.description],
                    teamId = teamId,
                    teamName = teamName,
                    estimateMd = row[milestones.estimateMd].toDouble(),
                    startDate = start?.toString(),
                    endDate = end?.toString(),
                    poolId = row[milestones.poolId]?.value,
                    effectivePoolId = effectivePool(row[milestones.poolId]?.value, row[projects.poolId].value),
                    createdAt = row[milestones.createdAt],
                    updatedAt = row[milestones.updatedAt],
                    projectName = row[projects.name],
                    programId = row[programs.id].value,
                    programName = row[programs.name],
                    workStreamId = row[streams.id].value,
                    workStreamName = row[streams.name],
                    rankPosition = rank,
                    slackDays = null,
                    critical = false,
                    pinned = row[milestones.pinned],
                    flags = listOfNotNull(MilestoneFlagKernels.noWorkingDay(span, calendar)),
                ),
            )
        }
}

/** The team's ACTIVE capacity periods by `effectiveFrom`: the wire form and the kernel's input, from the same rows. */
internal suspend fun teamCapacityRows(teamId: UInt): Pair<List<CapacityPeriodResponse>, List<CapacityPeriod>> {
    val rows = activeCapacityPeriods(teamId).toList()
    return rows.map { it.toCapacityPeriodResponse() } to rows.map { it.toKernelPeriod() }
}

/** The kernel's [CapacityPeriod] of one `team_capacity_periods` row (selected with all its columns), its split decoded. */
internal fun ResultRow.toKernelPeriod(): CapacityPeriod {
    val periods = TeamCapacityService.CapacityPeriods
    val split = decodePoolSplit(this[periods.poolSplit])
    return CapacityPeriod(this[periods.effectiveFrom], this[periods.mdPerWeek], this[periods.wipLimit], split)
}
