package ch.nokillswit.planning

import java.time.LocalDate

/**
 * A CURRENT saved run's project spans, re-derived NOW (`scheduling.md` "Saved proposals"). The stored `projects` are as of the save,
 * and a team outside the run is no part of the state, so another team may have moved a milestone of one of the project's since. A
 * run team's milestones are exactly as at the save (that is what CURRENT says), so the run's own spans are rebuilt from the stored
 * dates and the stored moves (an unplaced milestone keeps its stored dates, as in the run's own `spansAfter`), and
 * [SpanKernels.projectSpanChanges] derives each project's `before` and `after` over the plan as it is now.
 * [snapshot] is the very one the state was derived from (the current plan, same transaction). Nothing stored is rewritten.
 */
internal suspend fun refreshSavedProjects(
    snapshot: CrossTeamSnapshot,
    proposal: CrossTeamProposal,
    check: ScheduleCheckResponse?,
    selected: List<UInt>,
): Pair<CrossTeamProposal, ScheduleCheckResponse?> {
    val moves = proposal.teams.flatMap { it.moves }.associateBy { it.milestoneId }
    val runSpans = snapshot.teams.associate { team ->
        team.teamId to team.storedSpans.toMutableMap().also { spans ->
            for (item in team.items) moves[item.id]?.let { spans[item.id] = it.to.toDaySpan() }
        }
    }
    val refreshed = proposal.copy(projects = projectsOf(snapshot, runSpans))
    if (check == null) return refreshed to null
    val tickedSpans = snapshot.teams.associate { team ->
        team.teamId to team.storedSpans.toMutableMap().also { spans ->
            for (item in team.items) if (item.id in selected) moves[item.id]?.let { spans[item.id] = it.to.toDaySpan() }
        }
    }
    return refreshed to check.copy(projects = projectsOf(snapshot, tickedSpans))
}

private suspend fun projectsOf(snapshot: CrossTeamSnapshot, spans: Map<UInt, Map<UInt, DaySpan>>) =
    proposalProjects(SpanKernels.projectSpanChanges(snapshot.plan, spans, snapshot.calendar))

private fun DateSpan.toDaySpan() = DaySpan(LocalDate.parse(start), LocalDate.parse(end))
