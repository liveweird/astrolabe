package ch.nokillswit.planning

import kotlinx.serialization.Serializable

/** The caps of one outline document (`outlines.md`): the schema's `maxItems` and `ProjectOutline`'s other lists. */
const val MAX_OUTLINE_NODES = 1000
const val MAX_OUTLINE_ENTRIES = 100
const val MAX_OUTLINE_NOTE_LENGTH = 500

/** The most blockers a preview lists (the counts per kind are always whole) and the most unlisted milestones a read lists. */
const val MAX_OUTLINE_BLOCKERS = 200
const val MAX_OUTLINE_UNLISTED = 500

/** A leaf's priority: a label with per-milestone totals, nothing more (`outlines.md`). Persisted by name: never renamed or removed. */
@Serializable
enum class OutlinePriority { MUST, SHOULD, COULD }

/**
 * One entry of the milestone list as the client writes it. [key] is a client-made canonical lower-case UUID. A LINKED entry names a
 * [milestoneId] of this project (and an optional [name], a pending rename; absent = it follows the milestone's own name) and no
 * [teamId]; a NEW entry has a [name] and, before an apply, a [teamId].
 */
@Serializable
data class OutlineEntryDoc(val key: String, val milestoneId: UInt? = null, val name: String? = null, val teamId: UInt? = null)

/**
 * One node of the tree as the client writes it: the nodes are a flat list in document order and [level] says where each one hangs
 * (the first is 1, each at most the previous plus 1). Only a LEAF (no deeper node after it) carries [estimateMd], [priority] and an
 * assignment: [entryKey] (a list entry) or [wontDo], never both, or neither yet.
 */
@Serializable
data class OutlineNodeDoc(
    val key: String,
    val level: Int,
    val name: String,
    val note: String? = null,
    val estimateMd: Double? = null,
    val priority: OutlinePriority? = null,
    val entryKey: String? = null,
    val wontDo: Boolean = false,
)

/** `PUT /projects/{id}/outline`: the whole document and the outline revision it was read at (0 = never saved). */
@Serializable
data class OutlineSaveRequest(val expectedRevision: Long, val entries: List<OutlineEntryDoc>, val nodes: List<OutlineNodeDoc>)

/** `PUT /projects/{id}/outline`: the outline's revision after the save, the next `expectedRevision`. */
@Serializable
data class OutlineSaveResponse(val revision: Long)

/** An ACTIVE milestone of the project as it is now. */
@Serializable
data class OutlineMilestone(
    val id: UInt,
    val name: String,
    val teamId: UInt,
    val teamName: String,
    val estimateMd: Double,
    val startDate: String?,
    val endDate: String?,
)

/**
 * A list entry with what it points at: [milestone] is the linked milestone as it is now, null for a new entry and for a linked one
 * that is [gone] (deleted in the plan, or not of this project's active milestones any more). [byPriority] is the man-days of the leaves
 * assigned to it by priority: a read-only figure of the saved draft, computed apart from the preview (and its hash).
 */
@Serializable
data class OutlineEntry(
    val key: String,
    val milestoneId: UInt?,
    val name: String?,
    val teamId: UInt?,
    val milestone: OutlineMilestone?,
    val gone: Boolean,
    val byPriority: OutlineFigures,
)

/** What keeps an apply from running, in the order a preview lists them. Never renamed or removed: stored by name, it must read back. */
@Serializable
enum class OutlineBlockerKind {
    OUTLINE_EMPTY,
    LEAF_UNASSIGNED,
    LEAF_WITHOUT_ESTIMATE,
    ENTRY_WITHOUT_TEAM,
    ENTRY_TEAM_GONE,
    ENTRY_MILESTONE_GONE,
    ENTRY_NAME_DUPLICATE,
    ENTRY_NAME_TAKEN,
    ENTRY_ESTIMATE_TOO_LARGE,
}

/** One blocker: a [nodeKey] for a leaf's, an [entryKey] for an entry's, neither for an empty outline. */
@Serializable
data class OutlineBlocker(val kind: OutlineBlockerKind, val nodeKey: String? = null, val entryKey: String? = null)

/** How many blockers of one [kind] there are, whatever the list shows. */
@Serializable
data class OutlineBlockerCount(val kind: OutlineBlockerKind, val count: Int)

/** A milestone an apply would create: unscheduled, with the summed [estimateMd] of the leaves assigned to its entry. */
@Serializable
data class OutlineCreate(val entryKey: String, val name: String, val teamId: UInt?, val teamName: String?, val estimateMd: Double)

/** A linked milestone an apply would change: [nameTo] and [estimateTo] are null where that part stays as it is. */
@Serializable
data class OutlineUpdate(
    val entryKey: String,
    val milestoneId: UInt,
    val nameFrom: String,
    val nameTo: String?,
    val estimateFrom: Double,
    val estimateTo: Double?,
)

/** Why a linked milestone is left alone: [UNCHANGED] (nothing differs) or [NOTHING_ASSIGNED] (no leaf is assigned: its estimate stays). */
@Serializable
enum class OutlineKeptReason { UNCHANGED, NOTHING_ASSIGNED }

/** A linked milestone an apply leaves as it is. */
@Serializable
data class OutlineKept(val entryKey: String, val milestoneId: UInt, val name: String, val estimateMd: Double, val reason: OutlineKeptReason)

/** Man-days by priority; [none] is the leaves without one. */
@Serializable
data class OutlineFigures(val must: Double, val should: Double, val could: Double, val none: Double)

/**
 * The outline's figures: [assignedMd] is what the list entries total ([byPriority] splits it), [wontDoMd] what is set aside and
 * [unassignedMd] what no leaf has been given a place for yet ([unassignedCount] leaves).
 */
@Serializable
data class OutlineTotals(
    val leafCount: Int,
    val assignedMd: Double,
    val wontDoMd: Double,
    val unassignedMd: Double,
    val unassignedCount: Int,
    val byPriority: OutlineFigures,
)

/**
 * The server's verdict on the SAVED draft against the project's milestones as they are now: [ready] when nothing [blockers] lists.
 * [hash] is the fingerprint of everything an apply would do and of the blockers (never capped), so a plan that changed under a
 * confirmed preview no longer matches it.
 */
@Serializable
data class OutlinePreview(
    val hash: String,
    val ready: Boolean,
    val blockers: List<OutlineBlocker>,
    val blockerCounts: List<OutlineBlockerCount>,
    val blockersTruncated: Boolean,
    val creates: List<OutlineCreate>,
    val updates: List<OutlineUpdate>,
    val kept: List<OutlineKept>,
    val totals: OutlineTotals,
)

/** The newest apply: the version, when and by whom (null when the login is gone). */
@Serializable
data class OutlineLastApplied(val versionId: UInt, val number: Int, val at: Long, val by: BaselineCreator?)

/** The caller's rights on one project's outline ([PlanPermissions.canEditOutline], [PlanPermissions.canApplyOutline]). */
@Serializable
data class OutlineCan(val edit: Boolean, val apply: Boolean)

/**
 * `GET /projects/{id}/outline`: the draft, or, while [exists] is false, the project's milestones as a linked list with no tree
 * (revision 0). [unlisted] are the active milestones no entry points at (at most [MAX_OUTLINE_UNLISTED], [unlistedTruncated]);
 * [appliedRevision] is the draft revision the last apply left behind (equal to [revision] while the draft is unedited since), null
 * when it was never applied.
 */
@Serializable
data class ProjectOutline(
    val projectId: UInt,
    val exists: Boolean,
    val revision: Long,
    val appliedRevision: Long?,
    val can: OutlineCan,
    val entries: List<OutlineEntry>,
    val nodes: List<OutlineNodeDoc>,
    val unlisted: List<OutlineMilestone>,
    val unlistedTruncated: Boolean,
    val preview: OutlinePreview,
    val lastApplied: OutlineLastApplied?,
)
