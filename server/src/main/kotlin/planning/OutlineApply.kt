package ch.nokillswit.planning

import ch.nokillswit.authz.ConflictException
import ch.nokillswit.authz.orNotFound
import ch.nokillswit.infra.db.active
import ch.nokillswit.infra.db.nowMillis
import ch.nokillswit.infra.time.MAN_DAY_SCALE
import ch.nokillswit.teams.TeamService
import kotlinx.coroutines.flow.toList
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.core.vendors.ForUpdateOption
import org.jetbrains.exposed.v1.r2dbc.*
import java.math.BigDecimal

/*
 * The outline apply (`outlines.md` "The apply"), the body of ONE plan write ([OutlineService.apply] opens it): the draft's list becomes the
 * project's milestones and a version is frozen. It creates milestones (unscheduled), updates the name and estimate of linked ones and
 * NEVER deletes a milestone or touches a date, a pin, a team or a pool.
 */

/** A milestone the apply created, with what the audit line of it says. */
class OutlineCreatedRow(val milestoneId: UInt, val create: OutlineCreate)

/** What an apply wrote: the draft revisions around it, the frozen version, the new milestones and the updated ones. */
class OutlineApplied(
    val outlineRevisionFrom: Long,
    val outlineRevisionTo: Long,
    val versionId: UInt,
    val number: Int,
    val created: List<OutlineCreatedRow>,
    val updated: List<OutlineUpdate>,
)

private fun applyConflict(message: String, problemType: String) = ConflictException(message, problemType = problemType)

/**
 * The apply, inside [OutlineService.apply]'s plan write (the plan lock is held; [planRevision] is the revision the write commits as), in
 * this order: the chain is re-read (gone = 404) -> [guard] (403, the person locked `FOR SHARE`) -> the draft row locked
 * `FOR NO KEY UPDATE`, `expectedRevision` must be the stored one (`409 stale-revision`) -> the project's active milestones read and
 * the new entries' teams locked `FOR SHARE`, ascending -> the plan recomputed ([OutlineKernels.plan]): a hash other than the confirmed
 * one is `409` `stale-outline-preview`, a blocker is `409` `outline-not-ready` -> the creates, the updates, the version row, the
 * relinked draft.
 * Any refusal rolls the whole transaction back, so no revision moves.
 */
internal suspend fun applyOutlineWrite(
    projectId: UInt,
    userId: UInt,
    request: OutlineApplyRequest,
    guard: PlanGuard,
    planRevision: Long,
): OutlineApplied {
    guard(projectChain(projectId).orNotFound("Project"))
    val outlines = OutlineService.ProjectOutlines
    val row = outlines.select(outlines.revision, outlines.format, outlines.document)
        .where { outlines.projectId eq projectId }
        .forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate)
        .toList().singleOrNull()
    val stored = row?.get(outlines.revision) ?: 0L
    if (stored != request.expectedRevision) {
        throw applyConflict("The outline changed since revision ${request.expectedRevision}; reload it", STALE_REVISION_PROBLEM)
    }
    val live = outlineLiveMilestones(projectId)
    val draft = row?.let { decodeStoredOutline(it[outlines.format], it[outlines.document]) }
        ?: StoredOutline(live.take(MAX_OUTLINE_ENTRIES).map { linkedEntryFor(it.id) }, emptyList())
    val teamIds = draft.entries.filter { it.milestoneId == null }.mapNotNull { it.teamId }.distinct().sorted()
    lockTeamsShared(teamIds)
    val preview = OutlineKernels.plan(draft, OutlineFacts(live, outlineTeamFacts(teamIds)))
    if (preview.hash != request.previewHash) {
        throw applyConflict("The plan changed since the preview was made; review it again", STALE_OUTLINE_PREVIEW_PROBLEM)
    }
    if (!preview.ready) throw applyConflict("The outline still has blockers; fix them first", OUTLINE_NOT_READY_PROBLEM)

    val centi = OutlineKernels.priorityCenti(draft.nodes)
    val stamp = nowMillis()
    val created = preview.creates.map { create ->
        val estimate = BigDecimal.valueOf((centi[create.entryKey] ?: StoredOutlineFigures.ZERO).totalCenti, MAN_DAY_SCALE)
        val id = insertMilestoneRow(projectId, checkNotNull(create.teamId), create.name, null, estimate, planRevision, stamp)
        OutlineCreatedRow(id, create)
    }
    preview.updates.forEach { updateLinkedMilestone(it, projectId, centi[it.entryKey], stamp) }
    val createdIds = created.associate { it.create.entryKey to it.milestoneId }
    val unlisted = unlistedOf(draft, live)
    val version = StoredOutlineVersion(
        outline = draft,
        applied = appliedEntries(draft, preview, live, createdIds),
        unlisted = unlisted.take(MAX_OUTLINE_UNLISTED),
        unlistedCount = unlisted.size,
    )
    val (versionId, number) = insertVersion(projectId, userId, stored, planRevision, draft, preview, version, stamp)
    val relinked = StoredOutline(
        draft.entries.map { StoredOutlineEntry(it.key, milestoneId = createdIds[it.key] ?: it.milestoneId) },
        draft.nodes,
    )
    outlines.update({ outlines.projectId eq projectId }) {
        it[revision] = stored + 1
        it[appliedRevision] = stored + 1
        it[appliedVersionId] = versionId
        it[format] = STORED_OUTLINE_FORMAT
        it[document] = encodeStoredOutline(relinked)
        it[updatedAt] = stamp
        it[updatedByUserId] = userId
    }
    return OutlineApplied(stored, stored + 1, versionId, number, created, preview.updates)
}

/** The new entries' team rows `FOR SHARE`, ascending: a team delete racing the apply waits or is refused (as `requireActiveTeam`). */
private suspend fun lockTeamsShared(ids: List<UInt>) {
    if (ids.isEmpty()) return
    val teams = TeamService.Teams
    teams.select(teams.id).where { teams.id inList ids }.orderBy(teams.id).forUpdate(ForUpdateOption.PostgreSQL.ForShare).toList()
}

/** The linked milestone's name and/or estimate: never a date, `schedule_revision`, pin, team, pool or description. */
private suspend fun updateLinkedMilestone(update: OutlineUpdate, projectId: UInt, figures: StoredOutlineFigures?, stamp: Long) {
    val milestones = MilestoneService.Milestones
    milestones.update({ (milestones.id eq update.milestoneId) and (milestones.projectId eq projectId) and milestones.active() }) {
        update.nameTo?.let { name -> it[milestones.name] = name }
        if (update.estimateTo != null) {
            it[milestones.estimateMd] = BigDecimal.valueOf(checkNotNull(figures).totalCenti, MAN_DAY_SCALE)
        }
        it[milestones.updatedAt] = stamp
    }
}

private fun unlistedOf(draft: StoredOutline, live: List<OutlineLiveMilestone>): List<StoredUnlistedMilestone> {
    val linked = draft.entries.mapNotNull { it.milestoneId }.toSet()
    return live.filter { it.id !in linked }
        .map { StoredUnlistedMilestone(it.id, it.name, it.teamName, it.estimateCenti, it.startDate, it.endDate) }
}

/** What the apply did per list entry, in list order, with each milestone's frozen figures by priority. */
private fun appliedEntries(
    draft: StoredOutline,
    preview: OutlinePreview,
    live: List<OutlineLiveMilestone>,
    createdIds: Map<String, UInt>,
): List<StoredAppliedEntry> {
    val figures = OutlineKernels.priorityCenti(draft.nodes)
    val leaves = OutlineKernels.assignedLeafCounts(draft.nodes)
    val creates = preview.creates.associateBy { it.entryKey }
    val updates = preview.updates.associateBy { it.entryKey }
    val byId = live.associateBy { it.id }
    return draft.entries.map { entry ->
        val key = entry.key
        val fig = figures[key] ?: StoredOutlineFigures.ZERO
        val count = leaves[key] ?: 0
        val create = creates[key]
        if (create != null) {
            return@map StoredAppliedEntry(
                key, OutlineApplyAction.CREATED, checkNotNull(createdIds[key]), create.name, null, create.teamName.orEmpty(),
                fig.totalCenti, null, count, fig,
            )
        }
        val milestone = checkNotNull(entry.milestoneId?.let { byId[it] }) { "a ready outline links only active milestones" }
        val update = updates[key]
        val nothingAssigned = count == 0
        val action = when {
            update != null -> OutlineApplyAction.UPDATED
            nothingAssigned -> OutlineApplyAction.NOTHING_ASSIGNED
            else -> OutlineApplyAction.UNCHANGED
        }
        StoredAppliedEntry(
            key = key,
            action = action,
            milestoneId = milestone.id,
            name = update?.nameTo ?: milestone.name,
            nameFrom = update?.nameTo?.let { milestone.name },
            teamName = milestone.teamName,
            estimateCenti = if (nothingAssigned) milestone.estimateCenti else fig.totalCenti,
            estimateFromCenti = milestone.estimateCenti,
            leafCount = count,
            byPriority = fig,
        )
    }
}

private fun Long.toMdDecimal(): BigDecimal = BigDecimal.valueOf(this, MAN_DAY_SCALE)

/** The frozen version row (the number is the project's next, under the plan lock): its id and number. */
private suspend fun insertVersion(
    projectId: UInt,
    userId: UInt,
    outlineRevision: Long,
    planRevision: Long,
    draft: StoredOutline,
    preview: OutlinePreview,
    version: StoredOutlineVersion,
    stamp: Long,
): Pair<UInt, Int> {
    val versions = OutlineService.OutlineVersions
    val highest = versions.number.max()
    val number = (versions.select(highest).where { versions.projectId eq projectId }.toList().single()[highest] ?: 0) + 1
    val id = versions.insert {
        it[versions.projectId] = projectId
        it[versions.number] = number
        it[versions.outlineRevision] = outlineRevision
        it[versions.planRevision] = planRevision
        it[versions.format] = STORED_OUTLINE_FORMAT
        it[versions.document] = encodeStoredOutlineVersion(version)
        it[versions.nodeCount] = draft.nodes.size
        it[versions.leafCount] = preview.totals.leafCount
        it[versions.entryCount] = draft.entries.size
        it[versions.createdCount] = preview.creates.size
        it[versions.updatedCount] = preview.updates.size
        it[versions.totalMd] = OutlineKernels.priorityCenti(draft.nodes).values.sumOf { it.totalCenti }.toMdDecimal()
        it[versions.wontDoMd] = OutlineKernels.wontDoCenti(draft.nodes).toMdDecimal()
        it[versions.createdByUserId] = userId
        it[versions.createdAt] = stamp
    }[versions.id].value
    return id to number
}
