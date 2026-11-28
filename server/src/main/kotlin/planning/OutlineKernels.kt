package ch.nokillswit.planning

import ch.nokillswit.infra.json.fingerprintOf
import kotlinx.serialization.Serializable

/** An ACTIVE milestone of the project as the kernel reads it: the estimate in hundredths of a man-day. */
internal class OutlineLiveMilestone(
    val id: UInt,
    val name: String,
    val teamId: UInt,
    val teamName: String,
    val estimateCenti: Long,
    val startDate: String?,
    val endDate: String?,
)

/** A team a NEW entry names, ACTIVE or not (a team deleted since still has its name). */
internal class OutlineTeamFact(val name: String, val active: Boolean)

/**
 * What the kernel needs beyond the document: [milestones] are the project's ACTIVE milestones in the project view's order, [teams] the
 * teams the document's new entries name (an id that is no key names no team at all).
 */
internal class OutlineFacts(val milestones: List<OutlineLiveMilestone>, val teams: Map<UInt, OutlineTeamFact>)

/** A milestone as the hash sees an unlisted one: what a name clash is decided on, not the dates a drag moves. */
@Serializable
private class OutlineDigestMilestone(val id: UInt, val name: String)

/** What the preview hash covers: everything an apply would do or refuse for, the blockers whole (never capped). */
@Serializable
private class OutlineDigest(
    val blockers: List<OutlineBlocker>,
    val creates: List<OutlineCreate>,
    val updates: List<OutlineUpdate>,
    val kept: List<OutlineKept>,
    val unlisted: List<OutlineDigestMilestone>,
)

/** One entry's leaves: how many are assigned to it and their estimates' sum in hundredths. */
private class EntryFigure(val leaves: Int, val centi: Long)

/**
 * The outline's pure arithmetic (`outlines.md`), shared by the read, the save's answer and the apply: roll-ups, the sums per entry,
 * the blockers and the plan an apply would carry out. Every sum is made in integer hundredths, so 33 leaves of 0.01 total exactly
 * 0.33; a won't-do leaf is left out of every roll-up and of every milestone's figure.
 */
internal object OutlineKernels {
    /** One milestone's estimate must stay below 1,000,000.00 (`NUMERIC(8,2)` holds 999,999.99). */
    private const val TOO_LARGE_CENTI = 100_000_000L

    /** A node is a leaf when no deeper node follows it. */
    fun isLeaf(nodes: List<StoredOutlineNode>, index: Int): Boolean =
        index + 1 >= nodes.size || nodes[index + 1].level <= nodes[index].level

    /** Per node (document order): the index of its parent (the nearest node before it on a shallower level), -1 for a top-level one. */
    fun outlineParents(nodes: List<StoredOutlineNode>): IntArray {
        val parents = IntArray(nodes.size) { -1 }
        val open = ArrayDeque<Int>()
        nodes.forEachIndexed { index, node ->
            while (open.isNotEmpty() && nodes[open.last()].level >= node.level) open.removeLast()
            parents[index] = open.lastOrNull() ?: -1
            open.addLast(index)
        }
        return parents
    }

    /** The one case-fold both name blockers compare by (the database's unique index is over `LOWER(name)`). */
    private fun String.folded() = lowercase()

    /**
     * Per node (document order): the sum in hundredths of the estimates of the leaves at or under it, won't-do leaves left out. The
     * reference the web util (`outlineTotals`) is pinned against, vector for vector.
     */
    fun rollUps(nodes: List<StoredOutlineNode>): List<Long> {
        val sums = LongArray(nodes.size)
        val parents = outlineParents(nodes)
        for (index in nodes.indices.reversed()) {
            if (isLeaf(nodes, index) && nodes[index].wontDo != true) sums[index] = nodes[index].estimateCenti ?: 0L
            if (parents[index] >= 0) sums[parents[index]] += sums[index]
        }
        return sums.toList()
    }

    /** The plan of an apply (and its refusals) for [outline] against the project as [facts] describe it. */
    fun plan(outline: StoredOutline, facts: OutlineFacts): OutlinePreview {
        val leaves = outline.nodes.filterIndexed { index, _ -> isLeaf(outline.nodes, index) }
        val figures = leaves.filter { it.entryKey != null }.groupBy { it.entryKey }
            .mapValues { (_, assigned) -> EntryFigure(assigned.size, assigned.sumOf { it.estimateCenti ?: 0L }) }
        val live = facts.milestones.associateBy { it.id }
        val blockers = leafBlockers(outline, leaves) + entryBlockers(outline.entries, figures, live, facts)
        val linked = outline.entries.mapNotNull { it.milestoneId }.toSet()
        val creates = outline.entries.filter { it.milestoneId == null }.map { createOf(it, figures[it.key], facts) }
        val (updates, kept) = linkedPlans(outline.entries, figures, live)
        // By id, never the project view's date order: a reschedule of an unlisted milestone must not stale a confirmed preview.
        val unlisted = facts.milestones.filter { it.id !in linked }.sortedBy { it.id }.map { OutlineDigestMilestone(it.id, it.name) }
        val hash = fingerprintOf(OutlineDigest.serializer(), OutlineDigest(blockers, creates, updates, kept, unlisted))
        return OutlinePreview(
            hash = hash,
            ready = blockers.isEmpty(),
            blockers = blockers.take(MAX_OUTLINE_BLOCKERS),
            blockerCounts = OutlineBlockerKind.entries.mapNotNull { kind ->
                blockers.count { it.kind == kind }.takeIf { it > 0 }?.let { OutlineBlockerCount(kind, it) }
            },
            blockersTruncated = blockers.size > MAX_OUTLINE_BLOCKERS,
            creates = creates,
            updates = updates,
            kept = kept,
            totals = totals(leaves),
        )
    }

    /** The leaf and whole-outline blockers, by kind then document order. */
    private fun leafBlockers(outline: StoredOutline, leaves: List<StoredOutlineNode>): List<OutlineBlocker> {
        val empty = if (outline.nodes.isEmpty()) listOf(OutlineBlocker(OutlineBlockerKind.OUTLINE_EMPTY)) else emptyList()
        val unassigned = leaves.filter { it.entryKey == null && it.wontDo != true }
            .map { OutlineBlocker(OutlineBlockerKind.LEAF_UNASSIGNED, nodeKey = it.key) }
        val withoutEstimate = leaves.filter { it.entryKey != null && it.estimateCenti == null }
            .map { OutlineBlocker(OutlineBlockerKind.LEAF_WITHOUT_ESTIMATE, nodeKey = it.key) }
        return empty + unassigned + withoutEstimate
    }

    /** The entry blockers, by kind then list order. */
    private fun entryBlockers(
        entries: List<StoredOutlineEntry>,
        figures: Map<String?, EntryFigure>,
        live: Map<UInt, OutlineLiveMilestone>,
        facts: OutlineFacts,
    ): List<OutlineBlocker> {
        fun blockers(kind: OutlineBlockerKind, test: (StoredOutlineEntry) -> Boolean) =
            entries.filter(test).map { OutlineBlocker(kind, entryKey = it.key) }
        val names = entries.mapNotNull { effectiveName(it, live) }.groupingBy { it.folded() }.eachCount()
        return blockers(OutlineBlockerKind.ENTRY_WITHOUT_TEAM) { it.milestoneId == null && it.teamId == null } +
            blockers(OutlineBlockerKind.ENTRY_TEAM_GONE) { teamGone(it, facts) } +
            blockers(OutlineBlockerKind.ENTRY_MILESTONE_GONE) { it.milestoneId != null && it.milestoneId !in live } +
            blockers(OutlineBlockerKind.ENTRY_NAME_DUPLICATE) { entry ->
                effectiveName(entry, live)?.let { (names[it.folded()] ?: 0) > 1 } == true
            } +
            blockers(OutlineBlockerKind.ENTRY_NAME_TAKEN) { nameTaken(it, live) } +
            blockers(OutlineBlockerKind.ENTRY_ESTIMATE_TOO_LARGE) { (figures[it.key]?.centi ?: 0L) >= TOO_LARGE_CENTI }
    }

    /** A new entry whose team is deleted (or no team at all: that one is [OutlineBlockerKind.ENTRY_WITHOUT_TEAM]'s). */
    private fun teamGone(entry: StoredOutlineEntry, facts: OutlineFacts): Boolean =
        entry.milestoneId == null && entry.teamId != null && facts.teams[entry.teamId]?.active != true

    /** The name the entry's milestone will have after an apply: a pending rename, else its own; null for a gone link without one. */
    private fun effectiveName(entry: StoredOutlineEntry, live: Map<UInt, OutlineLiveMilestone>): String? =
        entry.name ?: entry.milestoneId?.let { live[it]?.name }

    /** A new name, or a rename, that another ACTIVE milestone of the project holds right now (two names cannot be swapped in one apply). */
    private fun nameTaken(entry: StoredOutlineEntry, live: Map<UInt, OutlineLiveMilestone>): Boolean {
        val own = entry.milestoneId?.let { live[it] }
        if (entry.milestoneId != null && own == null) return false
        val name = entry.name?.takeIf { own == null || it != own.name } ?: return false
        return live.values.any { it.id != entry.milestoneId && it.name.folded() == name.folded() }
    }

    private fun createOf(entry: StoredOutlineEntry, figure: EntryFigure?, facts: OutlineFacts): OutlineCreate {
        val team = entry.teamId?.let { facts.teams[it] }
        val name = checkNotNull(entry.name) { "a new entry has a name" }
        return OutlineCreate(entry.key, name, entry.teamId, team?.name, (figure?.centi ?: 0L).centiToMd())
    }

    /** The linked entries whose milestone is still active, split into what an apply changes and what it leaves alone. */
    private fun linkedPlans(
        entries: List<StoredOutlineEntry>,
        figures: Map<String?, EntryFigure>,
        live: Map<UInt, OutlineLiveMilestone>,
    ): Pair<List<OutlineUpdate>, List<OutlineKept>> {
        val updates = mutableListOf<OutlineUpdate>()
        val kept = mutableListOf<OutlineKept>()
        for (entry in entries) {
            val milestone = entry.milestoneId?.let { live[it] } ?: continue
            val figure = figures[entry.key]
            val nameTo = entry.name?.takeIf { it != milestone.name }
            // A linked milestone no leaf is assigned to keeps its estimate: the outline says nothing about it.
            val estimateTo = figure?.centi?.takeIf { it != milestone.estimateCenti }
            if (nameTo == null && estimateTo == null) {
                val reason = if (figure == null) OutlineKeptReason.NOTHING_ASSIGNED else OutlineKeptReason.UNCHANGED
                kept += OutlineKept(entry.key, milestone.id, milestone.name, milestone.estimateCenti.centiToMd(), reason)
            } else {
                updates += OutlineUpdate(
                    entryKey = entry.key,
                    milestoneId = milestone.id,
                    nameFrom = milestone.name,
                    nameTo = nameTo,
                    estimateFrom = milestone.estimateCenti.centiToMd(),
                    estimateTo = estimateTo?.centiToMd(),
                )
            }
        }
        return updates to kept
    }

    /** Each list entry's assigned leaves' man-days by priority (an entry with none is absent): the read-only figures of its row. */
    fun priorityFigures(nodes: List<StoredOutlineNode>): Map<String, OutlineFigures> =
        priorityCenti(nodes).mapValues { it.value.toWire() }

    /** [priorityFigures] in hundredths, what a frozen version stores per milestone (an entry with no leaf is absent). */
    fun priorityCenti(nodes: List<StoredOutlineNode>): Map<String, StoredOutlineFigures> {
        val leaves = nodes.filterIndexed { index, _ -> isLeaf(nodes, index) }.filter { it.entryKey != null }
        return leaves.groupBy { checkNotNull(it.entryKey) }.mapValues { (_, assigned) -> centiFiguresOf(assigned) }
    }

    /** How many leaves are assigned to each list entry (an entry with none is absent). */
    fun assignedLeafCounts(nodes: List<StoredOutlineNode>): Map<String, Int> =
        nodes.filterIndexed { index, _ -> isLeaf(nodes, index) }.mapNotNull { it.entryKey }.groupingBy { it }.eachCount()

    /** The sum in hundredths of the won't-do leaves' estimates (the version's `wont_do_md`). */
    fun wontDoCenti(nodes: List<StoredOutlineNode>): Long =
        nodes.filterIndexed { index, node -> isLeaf(nodes, index) && node.wontDo == true }.sumOf { it.estimateCenti ?: 0L }

    private fun centiFiguresOf(leaves: List<StoredOutlineNode>): StoredOutlineFigures {
        val byPriority = LongArray(PRIORITY_SLOTS)
        for (leaf in leaves) byPriority[leaf.priority?.ordinal ?: NO_PRIORITY_SLOT] += leaf.estimateCenti ?: 0L
        return StoredOutlineFigures(
            must = byPriority[OutlinePriority.MUST.ordinal],
            should = byPriority[OutlinePriority.SHOULD.ordinal],
            could = byPriority[OutlinePriority.COULD.ordinal],
            none = byPriority[NO_PRIORITY_SLOT],
        )
    }

    private fun figuresOf(leaves: List<StoredOutlineNode>): OutlineFigures = centiFiguresOf(leaves).toWire()

    private fun totals(leaves: List<StoredOutlineNode>): OutlineTotals {
        var assigned = 0L
        var wontDo = 0L
        var unassigned = 0L
        var unassignedCount = 0
        for (leaf in leaves) {
            val centi = leaf.estimateCenti ?: 0L
            when {
                leaf.entryKey != null -> {
                    assigned += centi
                }
                leaf.wontDo == true -> wontDo += centi
                else -> {
                    unassigned += centi
                    unassignedCount++
                }
            }
        }
        return OutlineTotals(
            leafCount = leaves.size,
            assignedMd = assigned.centiToMd(),
            wontDoMd = wontDo.centiToMd(),
            unassignedMd = unassigned.centiToMd(),
            unassignedCount = unassignedCount,
            byPriority = figuresOf(leaves.filter { it.entryKey != null }),
        )
    }

    private val NO_PRIORITY_SLOT = OutlinePriority.entries.size
    private val PRIORITY_SLOTS = OutlinePriority.entries.size + 1
}
