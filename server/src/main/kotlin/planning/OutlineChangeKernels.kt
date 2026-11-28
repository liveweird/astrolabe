package ch.nokillswit.planning

/** Where a node sits among the nodes both sides have: its parent's key and the key of the common sibling before it. */
private class Place(val parent: String?, val before: String?)

/**
 * The pure comparison of a frozen version with the project's current draft (`GET /outline-versions/{id}/changes`), by key. An item
 * that is on one side only is added or removed; one on both says what differs: its name, estimate, priority, assignment, or its place
 * (a different parent, or a different common sibling before it).
 */
internal object OutlineChangeKernels {
    /** The items that differ: the draft's in document order, then the version's that are gone, in its order. */
    fun nodes(then: List<StoredOutlineNode>, now: List<StoredOutlineNode>): List<OutlineNodeChange> {
        val thenByKey = then.associateBy { it.key }
        val nowByKey = now.associateBy { it.key }
        val common = thenByKey.keys intersect nowByKey.keys
        val thenPlaces = places(then, common)
        val nowPlaces = places(now, common)
        val present = now.mapNotNull { node ->
            val before = thenByKey[node.key]
            val kinds = if (before == null) {
                listOf(OutlineNodeChangeKind.ADDED)
            } else {
                differences(before, node, thenPlaces[node.key], nowPlaces[node.key])
            }
            if (kinds.isEmpty()) null else change(node.key, kinds, before, node)
        }
        val removed = then.filter { it.key !in nowByKey }.map { change(it.key, listOf(OutlineNodeChangeKind.REMOVED), it, null) }
        return present + removed
    }

    /** Every list entry on either side: the draft's in list order, then the version's that are gone. */
    fun entries(version: StoredOutlineVersion, draft: StoredOutline, liveNames: Map<UInt, String>): List<OutlineEntryChange> {
        val applied = version.applied.associateBy { it.key }
        val nowFigures = OutlineKernels.priorityCenti(draft.nodes)
        val present = draft.entries.map { entry ->
            val then = applied[entry.key]
            val now = nowFigures[entry.key] ?: StoredOutlineFigures.ZERO
            val nameTo = entry.name ?: entry.milestoneId?.let { liveNames[it] }
            entryChange(entry.key, then, nameTo, now)
        }
        val inDraft = draft.entries.map { it.key }.toSet()
        val removed = version.applied.filter { it.key !in inDraft }.map { entryChange(it.key, it, null, null) }
        return present + removed
    }

    private fun entryChange(key: String, then: StoredAppliedEntry?, nameTo: String?, now: StoredOutlineFigures?): OutlineEntryChange {
        val kinds = buildList {
            if (then == null) add(OutlineEntryChangeKind.ADDED)
            if (now == null) add(OutlineEntryChangeKind.REMOVED)
            if (then != null && now != null) {
                if (nameTo != null && nameTo != then.name) add(OutlineEntryChangeKind.RENAMED)
                if (then.byPriority != now) add(OutlineEntryChangeKind.FIGURES)
            }
        }
        return OutlineEntryChange(
            key = key,
            kinds = kinds,
            nameFrom = then?.name,
            nameTo = nameTo,
            figuresFrom = then?.byPriority?.toWire(),
            figuresTo = now?.toWire(),
            totalFromMd = then?.byPriority?.totalCenti?.centiToMd(),
            totalToMd = now?.totalCenti?.centiToMd(),
        )
    }

    private fun differences(before: StoredOutlineNode, after: StoredOutlineNode, was: Place?, now: Place?): List<OutlineNodeChangeKind> =
        buildList {
            if (before.name != after.name) add(OutlineNodeChangeKind.RENAMED)
            if (before.estimateCenti != after.estimateCenti) add(OutlineNodeChangeKind.ESTIMATE)
            if (before.priority != after.priority) add(OutlineNodeChangeKind.PRIORITY)
            if (assignmentOf(before) != assignmentOf(after)) add(OutlineNodeChangeKind.ASSIGNMENT)
            if (was?.parent != now?.parent || was?.before != now?.before) add(OutlineNodeChangeKind.MOVED)
        }

    private fun assignmentOf(node: StoredOutlineNode) = OutlineAssignment(node.entryKey, node.wontDo == true)

    private fun change(
        key: String,
        kinds: List<OutlineNodeChangeKind>,
        from: StoredOutlineNode?,
        to: StoredOutlineNode?,
    ) = OutlineNodeChange(
        key = key,
        kinds = kinds,
        nameFrom = from?.name,
        nameTo = to?.name,
        estimateFrom = from?.estimateCenti?.centiToMd(),
        estimateTo = to?.estimateCenti?.centiToMd(),
        priorityFrom = from?.priority,
        priorityTo = to?.priority,
        assignmentFrom = from?.let(::assignmentOf),
        assignmentTo = to?.let(::assignmentOf),
    )

    /** The place of every node in [common]: the parent is read off the levels, the sibling before it among the [common] children. */
    private fun places(nodes: List<StoredOutlineNode>, common: Set<String>): Map<String, Place> {
        val places = HashMap<String, Place>()
        val ancestors = ArrayList<String>()
        val lastCommonChild = HashMap<String?, String>()
        for (node in nodes) {
            while (ancestors.size >= node.level) ancestors.removeAt(ancestors.lastIndex)
            val parent = ancestors.lastOrNull()
            if (node.key in common) places[node.key] = Place(parent, lastCommonChild.put(parent, node.key))
            ancestors.add(node.key)
        }
        return places
    }
}
