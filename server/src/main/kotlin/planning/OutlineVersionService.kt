package ch.nokillswit.planning

import ch.nokillswit.infra.paging.PageRequest
import ch.nokillswit.infra.paging.applyPaging
import ch.nokillswit.infra.paging.pagedRead
import io.ktor.util.AttributeKey
import kotlinx.coroutines.flow.toList
import org.jetbrains.exposed.v1.core.Column
import org.jetbrains.exposed.v1.core.ResultRow
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.r2dbc.R2dbcDatabase
import org.jetbrains.exposed.v1.r2dbc.select
import org.jetbrains.exposed.v1.r2dbc.selectAll
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction

val OutlineVersionServiceKey = AttributeKey<OutlineVersionService>("OutlineVersionService")

private val VERSION_SORTABLE_COLUMNS: Map<String, Column<*>> = mapOf(
    "id" to OutlineService.OutlineVersions.id,
    "number" to OutlineService.OutlineVersions.number,
    "createdAt" to OutlineService.OutlineVersions.createdAt,
)

/** The ONE sortable whitelist of `GET /projects/{id}/outline/versions`, derived from the column map so the two can never drift. */
val OUTLINE_VERSION_SORT_FIELDS: Set<String> = VERSION_SORTABLE_COLUMNS.keys

/** A page of version headers and the total, or null from [OutlineVersionService.list] when the project is gone (the route's 404). */
class OutlineVersionListResult(val items: List<OutlineVersionSummary>, val total: Long)

/**
 * The frozen outline versions (V38, `outlines.md` "Versions"), READ only: the apply writes them ([OutlineService.apply]), nothing updates
 * or deletes one (the database's triggers). Every read is any signed-in user's and answers null (the route's 404) when the version's
 * project, program or work stream is gone; none takes a lock or touches a revision. The list never selects the `document` column.
 */
class OutlineVersionService(private val database: R2dbcDatabase) {
    private val versions = OutlineService.OutlineVersions

    /** The project's versions, one page ([paging]) in one snapshot with the count; null when the project or an ancestor is gone. */
    suspend fun list(projectId: UInt, paging: PageRequest): OutlineVersionListResult? = pagedRead(database) {
        projectChainRow(projectId) ?: return@pagedRead null
        val where = versions.projectId eq projectId
        val total = versions.selectAll().where { where }.count()
        val rows = versions.select(summaryColumns).where { where }.applyPaging(paging, VERSION_SORTABLE_COLUMNS).toList()
        val creators = creatorsOf(rows.mapNotNull { it[versions.createdByUserId]?.value })
        OutlineVersionListResult(rows.map { it.toSummary(creators) }, total)
    }

    /** One version in full, or null when it, its project or an ancestor is gone. */
    suspend fun read(id: UInt): OutlineVersion? = suspendTransaction(database, SNAPSHOT, readOnly = true) {
        val row = versions.selectAll().where { versions.id eq id }.toList().singleOrNull() ?: return@suspendTransaction null
        projectChainRow(row[versions.projectId].value) ?: return@suspendTransaction null
        val creators = creatorsOf(listOfNotNull(row[versions.createdByUserId]?.value))
        val stored = decodeStoredOutlineVersion(row[versions.format], row[versions.document])
        OutlineVersion(
            version = row.toSummary(creators),
            entries = stored.outline.entries.map { it.toDoc() },
            nodes = stored.outline.nodes.map { it.toDoc() },
            applied = stored.applied.map { it.toWire() },
            unlisted = stored.unlisted.map { it.toWire() },
            unlistedCount = stored.unlistedCount,
        )
    }

    /** The version against the project's CURRENT draft (none yet = an empty draft at revision 0), by key; null when the version is gone. */
    suspend fun changes(id: UInt): OutlineChanges? = suspendTransaction(database, SNAPSHOT, readOnly = true) {
        val row = versions.selectAll().where { versions.id eq id }.toList().singleOrNull() ?: return@suspendTransaction null
        val projectId = row[versions.projectId].value
        projectChainRow(projectId) ?: return@suspendTransaction null
        val stored = decodeStoredOutlineVersion(row[versions.format], row[versions.document])
        val outlines = OutlineService.ProjectOutlines
        val draftRow = outlines.selectAll().where { outlines.projectId eq projectId }.toList().singleOrNull()
        val draft = draftRow?.let { decodeStoredOutline(it[outlines.format], it[outlines.document]) }
            ?: StoredOutline(emptyList(), emptyList())
        val liveNames = outlineLiveMilestones(projectId).associate { it.id to it.name }
        val nodes = OutlineChangeKernels.nodes(stored.outline.nodes, draft.nodes)
        val entries = OutlineChangeKernels.entries(stored, draft, liveNames)
        OutlineChanges(
            versionId = id,
            number = row[versions.number],
            projectId = projectId,
            outlineRevision = row[versions.outlineRevision],
            draftRevision = draftRow?.get(outlines.revision) ?: 0L,
            unchanged = nodes.isEmpty() && entries.all { it.kinds.isEmpty() },
            nodes = nodes,
            entries = entries,
        )
    }

    private val summaryColumns = listOf(
        versions.id, versions.projectId, versions.number, versions.outlineRevision, versions.planRevision, versions.nodeCount,
        versions.leafCount, versions.entryCount, versions.createdCount, versions.updatedCount, versions.totalMd, versions.wontDoMd,
        versions.createdAt, versions.createdByUserId,
    )

    private fun ResultRow.toSummary(creators: Map<UInt, BaselineCreator>) = OutlineVersionSummary(
        id = this[versions.id].value,
        projectId = this[versions.projectId].value,
        number = this[versions.number],
        outlineRevision = this[versions.outlineRevision],
        planRevision = this[versions.planRevision],
        nodeCount = this[versions.nodeCount],
        leafCount = this[versions.leafCount],
        entryCount = this[versions.entryCount],
        createdCount = this[versions.createdCount],
        updatedCount = this[versions.updatedCount],
        totalMd = this[versions.totalMd].toDouble(),
        wontDoMd = this[versions.wontDoMd].toDouble(),
        createdAt = this[versions.createdAt],
        createdBy = this[versions.createdByUserId]?.value?.let { creators[it] },
    )
}

private fun StoredAppliedEntry.toWire() = OutlineAppliedEntry(
    key = key,
    action = action,
    milestoneId = milestoneId,
    name = name,
    nameFrom = nameFrom,
    teamName = teamName,
    estimateMd = estimateCenti.centiToMd(),
    estimateFromMd = estimateFromCenti?.centiToMd(),
    leafCount = leafCount,
    byPriority = byPriority.toWire(),
)

private fun StoredUnlistedMilestone.toWire() =
    OutlineUnlistedMilestone(milestoneId, name, teamName, estimateCenti.centiToMd(), startDate, endDate)
