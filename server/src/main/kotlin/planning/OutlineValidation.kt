package ch.nokillswit.planning

import ch.nokillswit.infra.validation.sanitizeSingleLine
import io.ktor.server.plugins.BadRequestException

/** A client-made key: the canonical lower-case text of a UUID, so two writers never disagree on what names a node. */
private val KEY_SHAPE = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")

/** The one `400` of an outline body (the save and the apply) whose `expectedRevision` is negative. */
internal fun requireNonNegativeRevision(expectedRevision: Long) {
    if (expectedRevision < 0) throw BadRequestException("expectedRevision must not be negative")
}

/**
 * The whole-document rules of `PUT /projects/{id}/outline`, pure: the route validates, the service adds the reference checks that
 * need the database (a milestone of another project, an unknown team). It refuses only a MALFORMED document (a client bug, `400`)
 * and returns the document as it will be stored (trimmed names, estimates in hundredths). Everything a user can legitimately have
 * mid-edit (an unassigned leaf, an estimate still missing, a new entry without a team, a name that clashes) is a blocker of the
 * apply and never a refusal of the save ([OutlineKernels.plan]).
 */
fun validateOutlineSave(request: OutlineSaveRequest): StoredOutline {
    requireNonNegativeRevision(request.expectedRevision)
    if (request.entries.size > MAX_OUTLINE_ENTRIES) throw BadRequestException("An outline lists at most $MAX_OUTLINE_ENTRIES milestones")
    if (request.nodes.size > MAX_OUTLINE_NODES) throw BadRequestException("An outline has at most $MAX_OUTLINE_NODES items")
    val entries = request.entries.mapIndexed { index, entry -> validateEntry(entry, index + 1) }
    requireDistinct(entries.map { it.key }, "Milestone key")
    requireDistinct(entries.mapNotNull { it.milestoneId }, "Linked milestone")
    val entryKeys = entries.map { it.key }.toSet()
    val nodes = request.nodes.mapIndexed { index, node -> validateNode(node, index + 1, entryKeys) }
    requireDistinct(nodes.map { it.key }, "Item key")
    requireShape(nodes)
    return StoredOutline(entries, nodes)
}

private fun validateEntry(entry: OutlineEntryDoc, position: Int): StoredOutlineEntry {
    requireKey(entry.key, "Milestone $position")
    val name = entry.name?.let { requireName(it, "Milestone $position") }
    if (entry.milestoneId != null && entry.teamId != null) {
        throw BadRequestException("Milestone $position is linked to a milestone and cannot name a team")
    }
    if (entry.milestoneId == null && name == null) throw BadRequestException("Milestone $position is new and needs a name")
    return StoredOutlineEntry(entry.key, entry.milestoneId, name, entry.teamId)
}

private fun validateNode(node: OutlineNodeDoc, position: Int, entryKeys: Set<String>): StoredOutlineNode {
    val label = "Item $position"
    requireKey(node.key, label)
    if (node.level < 1) throw BadRequestException("$label must be at level 1 or deeper")
    val note = node.note?.let { sanitizeSingleLine(it, "Note") }?.takeIf { it.isNotEmpty() }
    if (note != null && note.length > MAX_OUTLINE_NOTE_LENGTH) {
        throw BadRequestException("$label: the note must be at most $MAX_OUTLINE_NOTE_LENGTH characters")
    }
    if (node.entryKey != null && node.wontDo) throw BadRequestException("$label is both assigned to a milestone and set aside")
    if (node.entryKey != null && node.entryKey !in entryKeys) throw BadRequestException("$label names a milestone the list does not have")
    // `+ 0.0` normalises a negative zero (which passes `>= 0`) so the stored figure never reads -0.
    val estimate = node.estimateMd?.let { centiOf(validateManDays(it + 0.0, "$label: the estimate")) }
    return StoredOutlineNode(
        key = node.key,
        level = node.level,
        name = requireName(node.name, label),
        note = note,
        estimateCenti = estimate,
        priority = node.priority,
        entryKey = node.entryKey,
        wontDo = node.wontDo.takeIf { it },
    )
}

/** The tree's one shape rule (it cannot then express a cycle or an orphan) and the leaf rule: only a leaf carries leaf fields. */
private fun requireShape(nodes: List<StoredOutlineNode>) {
    nodes.forEachIndexed { index, node ->
        val previous = if (index == 0) 0 else nodes[index - 1].level
        if (node.level > previous + 1) throw BadRequestException("Item ${index + 1} is more than one level deeper than the item before it")
        val inner = index + 1 < nodes.size && nodes[index + 1].level > node.level
        if (inner && node.carriesLeafFields()) {
            throw BadRequestException("Item ${index + 1} has sub-items, so it carries no estimate, priority or milestone")
        }
    }
}

private fun StoredOutlineNode.carriesLeafFields() = estimateCenti != null || priority != null || entryKey != null || wontDo == true

private fun requireKey(key: String, label: String) {
    if (!KEY_SHAPE.matches(key)) throw BadRequestException("$label has no valid key")
}

private fun requireName(raw: String, label: String): String {
    val name = sanitizeSingleLine(raw, "Name")
    if (name.isEmpty() || name.length > MAX_PLAN_NAME_LENGTH) {
        throw BadRequestException("$label: the name must be 1-$MAX_PLAN_NAME_LENGTH characters")
    }
    return name
}

private fun requireDistinct(values: List<Any>, what: String) {
    if (values.toSet().size != values.size) throw BadRequestException("$what appears twice")
}
