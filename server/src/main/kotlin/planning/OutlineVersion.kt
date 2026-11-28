package ch.nokillswit.planning

import ch.nokillswit.infra.paging.PageResponse
import kotlinx.serialization.Serializable

/** `POST /projects/{id}/outline/apply`: the draft revision the user read and the `preview.hash` they confirmed. */
@Serializable
data class OutlineApplyRequest(val expectedRevision: Long, val previewHash: String)

/** A frozen version by id and its number within the project (1, 2, ...). */
@Serializable
data class OutlineVersionRef(val id: UInt, val number: Int)

/** A milestone an apply created for the list entry [entryKey]. */
@Serializable
data class OutlineCreatedMilestone(val entryKey: String, val milestoneId: UInt)

/**
 * `POST /projects/{id}/outline/apply`: [revision] is the draft's revision after the apply (the relinked draft), [planRevision] the plan
 * revision the apply left behind, [created] the new milestones and [updatedIds] the linked ones whose name or estimate changed.
 */
@Serializable
data class OutlineApplyResponse(
    val revision: Long,
    val planRevision: Long,
    val version: OutlineVersionRef,
    val created: List<OutlineCreatedMilestone>,
    val updatedIds: List<UInt>,
)

/** One frozen version's header: what its apply did, in counts and totals, and who applied it (null when the login is gone). */
@Serializable
data class OutlineVersionSummary(
    val id: UInt,
    val projectId: UInt,
    val number: Int,
    val fromRevision: Long,
    val planRevision: Long,
    val nodeCount: Int,
    val leafCount: Int,
    val entryCount: Int,
    val createdCount: Int,
    val updatedCount: Int,
    val totalMd: Double,
    val wontDoMd: Double,
    val createdAt: Long,
    val createdBy: BaselineCreator?,
)

typealias OutlineVersionPageResponse = PageResponse<OutlineVersionSummary>

/** What an apply did to one list entry, frozen: the milestone as it was left, the leaves assigned to it and their man-days by priority. */
@Serializable
data class OutlineAppliedEntry(
    val key: String,
    val action: OutlineApplyAction,
    val milestoneId: UInt,
    val name: String,
    val nameFrom: String?,
    val teamName: String,
    val estimateMd: Double,
    val estimateFromMd: Double?,
    val leafCount: Int,
    val byPriority: OutlineFigures,
)

/** A project milestone the list did not name, as it was when the version was applied. */
@Serializable
data class OutlineUnlistedMilestone(
    val id: UInt,
    val name: String,
    val teamName: String,
    val estimateMd: Double,
    val startDate: String?,
    val endDate: String?,
)

/**
 * `GET /outline-versions/{id}`: the header, the frozen list and tree as they were applied (a new entry still without a milestone, a
 * pending rename still pending), what the apply did per entry and the milestones it left alone ([unlistedCount] is whole, [unlisted]
 * holds the first [MAX_OUTLINE_UNLISTED]).
 */
@Serializable
data class OutlineVersion(
    val version: OutlineVersionSummary,
    val entries: List<OutlineEntryDoc>,
    val nodes: List<OutlineNodeDoc>,
    val applied: List<OutlineAppliedEntry>,
    val unlisted: List<OutlineUnlistedMilestone>,
    val unlistedCount: Int,
)

/** What kind of difference an item of the tree shows between a version and the draft. */
@Serializable
enum class OutlineNodeChangeKind { ADDED, REMOVED, RENAMED, ESTIMATE, PRIORITY, ASSIGNMENT, MOVED }

/** What kind of difference a list entry shows: [FIGURES] is its leaves' man-days in total or by priority. */
@Serializable
enum class OutlineEntryChangeKind { ADDED, REMOVED, RENAMED, FIGURES }

/** A leaf's place: one list entry, or set aside, or (both empty) nowhere yet. */
@Serializable
data class OutlineAssignment(val entryKey: String?, val wontDo: Boolean)

/** One item that differs: both sides are filled where the item exists on that side (the version's is `...From`, the draft's `...To`). */
@Serializable
data class OutlineNodeChange(
    val key: String,
    val kinds: List<OutlineNodeChangeKind>,
    val nameFrom: String?,
    val nameTo: String?,
    val estimateFrom: Double?,
    val estimateTo: Double?,
    val priorityFrom: OutlinePriority?,
    val priorityTo: OutlinePriority?,
    val assignmentFrom: OutlineAssignment?,
    val assignmentTo: OutlineAssignment?,
)

/**
 * One list entry then and now: [kinds] is empty when nothing differs. The figures are the man-days of the leaves assigned to the entry
 * (what its milestone sums to), `Then` in the version and `Now` in the draft; a side the entry is not on is null.
 */
@Serializable
data class OutlineEntryChange(
    val key: String,
    val kinds: List<OutlineEntryChangeKind>,
    val nameFrom: String?,
    val nameTo: String?,
    val figuresFrom: OutlineFigures?,
    val figuresTo: OutlineFigures?,
    val totalFromMd: Double?,
    val totalToMd: Double?,
)

/**
 * `GET /outline-versions/{id}/changes`: that version against the project's CURRENT draft, matched by key. [nodes] lists the items
 * that differ (at most [MAX_OUTLINE_CHANGES]); [entries] every list entry on either side. [revision] is the draft's own now (0 while
 * the project has no draft row), [fromRevision] the draft revision the version was applied from (the apply leaves the draft at
 * `fromRevision + 1`).
 */
@Serializable
data class OutlineChanges(
    val versionId: UInt,
    val number: Int,
    val projectId: UInt,
    val fromRevision: Long,
    val revision: Long,
    val unchanged: Boolean,
    val nodes: List<OutlineNodeChange>,
    val entries: List<OutlineEntryChange>,
)

/** At most the version's 1,000 items plus the draft's 1,000, none twice: the cap of [OutlineChanges.nodes]. */
const val MAX_OUTLINE_CHANGES = 2 * MAX_OUTLINE_NODES
