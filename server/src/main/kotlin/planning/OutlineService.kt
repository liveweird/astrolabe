package ch.nokillswit.planning

import ch.nokillswit.authz.ConflictException
import ch.nokillswit.authz.orNotFound
import ch.nokillswit.infra.db.jsonb
import ch.nokillswit.infra.db.nowMillis
import ch.nokillswit.infra.time.MILLIS_PER_MINUTE
import ch.nokillswit.users.UserService
import io.ktor.util.AttributeKey
import kotlinx.coroutines.flow.toList
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.core.dao.id.UIntIdTable
import org.jetbrains.exposed.v1.core.vendors.ForUpdateOption
import org.jetbrains.exposed.v1.r2dbc.*
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction

val OutlineServiceKey = AttributeKey<OutlineService>("OutlineService")

/** A draft save at least this long after the previous one starts a new editing burst (`outline.edited`, `outlines.md`). */
private const val OUTLINE_BURST_MILLIS = 10 * MILLIS_PER_MINUTE

/** What a save did: the revisions around it, whether it opens an editing burst (the audit line) and the sizes it stored. */
class OutlineSaved(val revisionFrom: Long, val revisionTo: Long, val burstStart: Boolean, val nodeCount: Int, val entryCount: Int)

/**
 * A project's outline (V38, `outlines.md`): the editable draft, read and written whole. NOT plan state: a save takes no plan lock and
 * moves no plan revision; the outline's own `revision` is the compare-and-set of the whole-document PUT. Reads are every signed-in
 * user's; the caller's rights come from the pure [PlanPermissions] over the actor the route resolved.
 */
class OutlineService(private val database: R2dbcDatabase) {
    /** The frozen history (V38): never updated or deleted, the database's triggers refuse both. */
    object OutlineVersions : UIntIdTable("outline_versions") {
        val projectId = reference("project_id", ProjectService.Projects)
        val number = integer("number")
        val outlineRevision = long("outline_revision")
        val planRevision = long("plan_revision")
        val format = short("format")
        val document = jsonb("document")
        val nodeCount = integer("node_count")
        val leafCount = integer("leaf_count")
        val entryCount = integer("entry_count")
        val createdCount = integer("created_count")
        val updatedCount = integer("updated_count")
        val totalMd = decimal("total_md", 12, 2)
        val wontDoMd = decimal("wont_do_md", 12, 2)
        val createdByUserId = reference("created_by_user_id", UserService.Users).nullable()
        val createdAt = long("created_at")
    }

    object ProjectOutlines : Table("project_outlines") {
        val projectId = reference("project_id", ProjectService.Projects)
        val revision = long("revision")
        val appliedRevision = long("applied_revision").nullable()
        val appliedVersionId = reference("applied_version_id", OutlineVersions).nullable()
        val format = short("format")
        val document = jsonb("document")
        val nodeCount = integer("node_count")
        val entryCount = integer("entry_count")
        val createdAt = long("created_at")
        val updatedAt = long("updated_at")
        val updatedByUserId = reference("updated_by_user_id", UserService.Users).nullable()
        override val primaryKey = PrimaryKey(projectId)
    }

    /**
     * The project's outline as the page reads it, or null when the project or an ancestor is gone (the route's 404): ONE read-only
     * snapshot, so the rows, the milestones and the verdict describe the same plan. A project never saved answers its active
     * milestones as a linked list with no tree and revision 0 (the first [MAX_OUTLINE_ENTRIES] in the project view's order; any more
     * are `unlisted`, so the document is always one a PUT accepts).
     */
    suspend fun read(projectId: UInt, actor: PlanActor): ProjectOutline? = suspendTransaction(database, SNAPSHOT, readOnly = true) {
        val found = projectChainRow(projectId) ?: return@suspendTransaction null
        val row = ProjectOutlines.selectAll().where { ProjectOutlines.projectId eq projectId }.toList().singleOrNull()
        val live = outlineLiveMilestones(projectId)
        val stored = row?.let { decodeStoredOutline(it[ProjectOutlines.format], it[ProjectOutlines.document]) }
            ?: StoredOutline(live.take(MAX_OUTLINE_ENTRIES).map { linkedEntryFor(it.id) }, emptyList())
        val teams = outlineTeamFacts(stored.entries.filter { it.milestoneId == null }.mapNotNull { it.teamId })
        val preview = OutlineKernels.plan(stored, OutlineFacts(live, teams))
        val lastApplied = row?.get(ProjectOutlines.appliedVersionId)?.value?.let { lastApplied(it) }
        val state = OutlineState(
            exists = row != null,
            revision = row?.get(ProjectOutlines.revision) ?: 0L,
            appliedRevision = row?.get(ProjectOutlines.appliedRevision),
            can = OutlineCan(
                edit = PlanPermissions.canEditOutline(actor, found.chain),
                apply = PlanPermissions.canApplyOutline(actor, found.chain),
            ),
            lastApplied = lastApplied,
        )
        assembleOutline(projectId, stored, live, preview, state)
    }

    /**
     * Stores [document] as the project's draft, in ONE short transaction with NO plan lock, in this order: the chain is re-read (gone =
     * 404) -> [guard] (the caller's `requireOwnerOrAdmin` against the chain and the person as of now, the person locked `FOR SHARE`:
     * 403) -> the references ([requireOutlineReferences]: 400) -> the draft row locked `FOR NO KEY UPDATE` and compared:
     * [expectedRevision] must EQUAL the stored revision (0 = never saved), a difference either way is `409 stale-revision` -> the
     * write, the revision plus one. The first save is a single-row `INSERT .. ON CONFLICT DO NOTHING`: when another first save won it
     * the insert writes nothing and the answer is the same 409. Nothing of the plan is written, so no plan revision moves.
     */
    suspend fun save(projectId: UInt, userId: UInt, expectedRevision: Long, document: StoredOutline, guard: PlanGuard): OutlineSaved =
        suspendTransaction(database) {
            guard(projectChain(projectId).orNotFound("Project"))
            requireOutlineReferences(projectId, document)
            val current = ProjectOutlines.select(ProjectOutlines.revision, ProjectOutlines.updatedAt, ProjectOutlines.updatedByUserId)
                .where { ProjectOutlines.projectId eq projectId }
                .forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate)
                .toList().singleOrNull()
            val stored = current?.get(ProjectOutlines.revision) ?: 0L
            if (stored != expectedRevision) throw staleOutline(expectedRevision)
            val stamp = nowMillis()
            val text = encodeStoredOutline(document)
            if (current == null) {
                val inserted = ProjectOutlines.insertIgnore {
                    it[ProjectOutlines.projectId] = projectId
                    it[revision] = 1L
                    it[format] = STORED_OUTLINE_FORMAT
                    it[ProjectOutlines.document] = text
                    it[nodeCount] = document.nodes.size
                    it[entryCount] = document.entries.size
                    it[createdAt] = stamp
                    it[updatedAt] = stamp
                    it[updatedByUserId] = userId
                }.insertedCount > 0
                if (!inserted) throw staleOutline(expectedRevision)
            } else {
                ProjectOutlines.update({ ProjectOutlines.projectId eq projectId }) {
                    it[revision] = stored + 1
                    it[format] = STORED_OUTLINE_FORMAT
                    it[ProjectOutlines.document] = text
                    it[nodeCount] = document.nodes.size
                    it[entryCount] = document.entries.size
                    it[updatedAt] = stamp
                    it[updatedByUserId] = userId
                }
            }
            val burstStart = current == null ||
                current[ProjectOutlines.updatedByUserId]?.value != userId ||
                stamp - current[ProjectOutlines.updatedAt] > OUTLINE_BURST_MILLIS
            OutlineSaved(stored, stored + 1, burstStart, document.nodes.size, document.entries.size)
        }

    /**
     * The apply, ONE plan write ([withPlanWrite]: the plan lock, one revision bump, also when nothing changed): [applyOutlineWrite]
     * holds the order and the refusals. Lock order: the plan lock, the caller's person, the draft row, the new entries' teams `FOR SHARE`
     * ascending; a draft save takes no plan lock, so the two cannot wait on each other in a cycle.
     */
    suspend fun apply(projectId: UInt, userId: UInt, request: OutlineApplyRequest, guard: PlanGuard): PlanWrite<OutlineApplied> =
        database.withPlanWrite { revision -> applyOutlineWrite(projectId, userId, request, guard, revision + 1) }

    /** The newest apply's header and its creator, or null when the version row is gone (it cannot be) or its login is. */
    private suspend fun lastApplied(versionId: UInt): OutlineLastApplied? {
        val versions = OutlineVersions
        val header = versions.select(versions.id, versions.number, versions.createdAt, versions.createdByUserId)
            .where { versions.id eq versionId }.toList().singleOrNull() ?: return null
        val creator = header[versions.createdByUserId]?.value?.let { creatorsOf(listOf(it))[it] }
        return OutlineLastApplied(header[versions.id].value, header[versions.number], header[versions.createdAt], creator)
    }
}

/** The `409 stale-revision` of an outline write (the save and the apply) whose `expectedRevision` is not the stored one. */
internal fun staleOutline(expectedRevision: Long) = ConflictException(
    "The outline changed since revision $expectedRevision; reload it",
    problemType = STALE_REVISION_PROBLEM,
)
