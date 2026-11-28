package ch.nokillswit.planning

import ch.nokillswit.infra.db.active
import ch.nokillswit.teams.TeamService
import io.ktor.server.plugins.BadRequestException
import kotlinx.coroutines.flow.toList
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.r2dbc.select

/*
 * The outline's reads, inside the caller's transaction: the project's milestones as the kernel reads them, the teams its new entries
 * name, the references a document is checked against and the assembly of the wire document. Nothing here writes.
 */

/**
 * The project's ACTIVE milestones with their team names, in the project view's order: the scheduled ones by start, end, name, id, then
 * the unscheduled by name, id (names case-insensitively). The team is read WITHOUT an `active()` filter, like the project view: an active
 * milestone's team is always active (`TeamService.delete`'s 409).
 */
internal suspend fun outlineLiveMilestones(projectId: UInt): List<OutlineLiveMilestone> {
    val milestones = MilestoneService.Milestones
    val teams = TeamService.Teams
    return milestones.innerJoin(teams, { milestones.teamId }, { teams.id })
        .select(
            milestones.id, milestones.name, milestones.teamId, teams.name, milestones.estimateMd,
            milestones.startDate, milestones.endDate,
        )
        .where { (milestones.projectId eq projectId) and milestones.active() }
        .toList()
        .map {
            OutlineLiveMilestone(
                id = it[milestones.id].value,
                name = it[milestones.name],
                teamId = it[milestones.teamId].value,
                teamName = it[teams.name],
                estimateCenti = centiOf(it[milestones.estimateMd]),
                startDate = it[milestones.startDate]?.toString(),
                endDate = it[milestones.endDate]?.toString(),
            )
        }
        .sortedWith(
            compareBy<OutlineLiveMilestone>({ it.startDate == null }, { it.startDate }, { it.endDate }, { it.name.lowercase() }, { it.id }),
        )
}

/** The teams [ids] with their names and whether they are ACTIVE (a deleted team keeps its row and its name). */
internal suspend fun outlineTeamFacts(ids: Collection<UInt>): Map<UInt, OutlineTeamFact> {
    if (ids.isEmpty()) return emptyMap()
    val teams = TeamService.Teams
    return teams.select(teams.id, teams.name, teams.markedAsDeleted).where { teams.id inList ids.distinct() }.toList()
        .associate { it[teams.id].value to OutlineTeamFact(it[teams.name], active = !it[teams.markedAsDeleted]) }
}

/**
 * What a document's references must satisfy to be SAVED (the rest is the apply's blockers): every linked milestone exists and is one
 * of [projectId]'s, ACTIVE or not (a deletion made in the plan meanwhile marks the entry gone, it does not refuse the save), and every
 * team a new entry names exists. A client-supplied id that names nothing is a 400, never a foreign-key 500.
 */
internal suspend fun requireOutlineReferences(projectId: UInt, document: StoredOutline) {
    val milestoneIds = document.entries.mapNotNull { it.milestoneId }
    if (milestoneIds.isNotEmpty()) {
        val milestones = MilestoneService.Milestones
        val found = milestones.select(milestones.id).where { (milestones.id inList milestoneIds) and (milestones.projectId eq projectId) }
            .toList().map { it[milestones.id].value }.toSet()
        val missing = milestoneIds.filter { it !in found }
        if (missing.isNotEmpty()) {
            val listed = missing.take(MAX_LISTED_MISSING).joinToString(", ")
            throw BadRequestException("Unknown milestone ids, or milestones of another project: $listed")
        }
    }
    val teamIds = document.entries.mapNotNull { it.teamId }.distinct()
    val missingTeams = teamIds - outlineTeamFacts(teamIds).keys
    if (missingTeams.isNotEmpty()) {
        throw BadRequestException("Unknown team ids: ${missingTeams.take(MAX_LISTED_MISSING).joinToString(", ")}")
    }
}

/** The figures of an entry no leaf is assigned to. */
private val NO_FIGURES = OutlineFigures(0.0, 0.0, 0.0, 0.0)

internal fun OutlineLiveMilestone.toWire() = OutlineMilestone(id, name, teamId, teamName, estimateCenti.centiToMd(), startDate, endDate)

/** The document as the page reads it: each entry with its live milestone (or marked gone), the unlisted milestones, the verdict. */
internal fun assembleOutline(
    projectId: UInt,
    stored: StoredOutline,
    live: List<OutlineLiveMilestone>,
    preview: OutlinePreview,
    state: OutlineState,
): ProjectOutline {
    val figures = OutlineKernels.priorityFigures(stored.nodes)
    val byId = live.associateBy { it.id }
    val linked = stored.entries.mapNotNull { it.milestoneId }.toSet()
    val unlisted = live.filter { it.id !in linked }
    return ProjectOutline(
        projectId = projectId,
        exists = state.exists,
        revision = state.revision,
        appliedRevision = state.appliedRevision,
        can = state.can,
        entries = stored.entries.map { entry ->
            val milestone = entry.milestoneId?.let { byId[it] }
            val gone = entry.milestoneId != null && milestone == null
            val byPriority = figures[entry.key] ?: NO_FIGURES
            OutlineEntry(entry.key, entry.milestoneId, entry.name, entry.teamId, milestone?.toWire(), gone, byPriority)
        },
        nodes = stored.nodes.map { it.toDoc() },
        unlisted = unlisted.take(MAX_OUTLINE_UNLISTED).map { it.toWire() },
        unlistedTruncated = unlisted.size > MAX_OUTLINE_UNLISTED,
        preview = preview,
        lastApplied = state.lastApplied,
    )
}

/** What a read knows about the stored row (all zero or null for a project never saved) and the caller's rights. */
internal class OutlineState(
    val exists: Boolean,
    val revision: Long,
    val appliedRevision: Long?,
    val can: OutlineCan,
    val lastApplied: OutlineLastApplied?,
)
