package ch.nokillswit.planning

/**
 * An ACTIVE team as the team-load view sees it ([description] as stored, null when unset); [managerName] and [managerPersonId] are
 * null without an ACTIVE manager person.
 */
data class TeamLoadTeam(
    val id: UInt,
    val name: String,
    val description: String?,
    val managerPersonId: UInt?,
    val managerName: String?,
)

/** A team's ACTIVE milestones: all of them and the ones without dates. */
data class TeamMilestoneCount(val total: Int, val unscheduled: Int)

/** How many teams have at least one overloaded week and at least one week over the WIP limit. */
data class TeamWarningCounts(val overloadedTeams: Int, val wipExceededTeams: Int)

/**
 * The team-load view as pure functions (no I/O, no clock; the [HomeKernels] idiom). Nothing is
 * invented here: every figure counts the team page's own [WeekLoad] flags (a week is over when [WeekLoad.warnsOverload]: the total OR
 * some pool), and [totals] is the ONE expression behind both this view's
 * `totals` and Home's `plan` block, so the two can never disagree. A team absent from the weeks map has no scheduled work and reads zeros.
 */
object TeamLoadKernels {
    /**
     * The teams with at least one [WeekLoad.warnsOverload] week and at least one [WeekLoad.wipExceeded] week in [teamWeeks]. The map
     * must hold EVERY active team with scheduled work (the [teamWeeks] loader), never a subset, or the figures are short.
     */
    fun totals(teamWeeks: Map<UInt, List<WeekLoad>>): TeamWarningCounts = TeamWarningCounts(
        overloadedTeams = teamWeeks.values.count { weeks -> weeks.any { it.warnsOverload } },
        wipExceededTeams = teamWeeks.values.count { weeks -> weeks.any { it.wipExceeded } },
    )

    /**
     * The document over [teams] (every ACTIVE team): rows by lowercase name then id, cut at [maxRows] ([TeamLoadView.truncated] says
     * it was), each with the [counts] of its milestones and the three week counts of its [teamWeeks] entry. A week with a null
     * capacity is counted as "without capacity" and never as overloaded ([WeekLoad.warnsOverload] is false for it). [TeamLoadTotals]
     * count every team, whatever [maxRows] cuts (its `unscheduledMilestones` sums the same [counts] over every team in [teams]).
     * A team past [maxRows] is not a row; the counts never change with the cut.
     */
    fun view(
        revision: Long,
        teams: Collection<TeamLoadTeam>,
        counts: Map<UInt, TeamMilestoneCount>,
        teamWeeks: Map<UInt, List<WeekLoad>>,
        maxRows: Int,
    ): TeamLoadView {
        val ordered = teams.sortedWith(compareBy({ it.name.lowercase() }, { it.id }))
        val warnings = totals(teamWeeks)
        val listedTeams = ordered.take(maxRows)
        val weeksOf = listedTeams.map { teamWeeks[it.id].orEmpty() }
        val rows = listedTeams.mapIndexed { index, team -> row(team, counts[team.id] ?: EMPTY, weeksOf[index]) }
        return TeamLoadView(
            revision = revision,
            totals = TeamLoadTotals(
                teams = teams.size,
                overloadedTeams = warnings.overloadedTeams,
                wipExceededTeams = warnings.wipExceededTeams,
                unscheduledMilestones = teams.sumOf { (counts[it.id] ?: EMPTY).unscheduled },
            ),
            teams = rows,
            truncated = ordered.size > maxRows,
        )
    }

    private fun row(team: TeamLoadTeam, count: TeamMilestoneCount, weeks: List<WeekLoad>) = TeamLoadRow(
        id = team.id,
        name = team.name,
        description = team.description,
        managerPersonId = team.managerPersonId,
        managerName = team.managerName,
        milestones = count.total,
        unscheduledMilestones = count.unscheduled,
        overloadedWeeks = weeks.count { it.warnsOverload },
        wipExceededWeeks = weeks.count { it.wipExceeded },
        weeksWithoutCapacity = weeks.count { it.capacity == null },
    )

    private val EMPTY = TeamMilestoneCount(0, 0)
}
