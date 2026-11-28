package ch.nokillswit.planning

import ch.nokillswit.infra.json.canonicalJson
import ch.nokillswit.plugins.ApiJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.math.BigDecimal
import java.util.UUID

/**
 * The shape version of the stored `document` ([StoredOutline]) of `project_outlines` and `outline_versions`: a version is history, so
 * a row of any format ever written must stay readable. A change to a stored type (or anything it nests) adds a NEW format with its
 * own decoder in [decodeStoredOutline] that keeps reading the old one, and a new fingerprint line in `StoredOutlineFormatTest`, which
 * fails otherwise; never edit an old line, never drop a decoder. The format only GROWS: a build older than the one that wrote a row
 * has no decoder for it, so a rollback past a format bump is unsupported for the outlines saved since (`outlines.md` "Storage").
 */
const val STORED_OUTLINE_FORMAT: Short = 1

/**
 * One list entry as stored: the same four facts as [OutlineEntryDoc] (a linked entry's [milestoneId] and pending rename [name], or
 * a new entry's [name] and [teamId]).
 */
@Serializable
data class StoredOutlineEntry(val key: String, val milestoneId: UInt? = null, val name: String? = null, val teamId: UInt? = null)

/**
 * One node as stored: [estimateCenti] is the estimate in hundredths of a man-day (an exact integer, so sums never drift), [wontDo] is
 * written only when true. Absent fields are not written ([storedOutlineJson]).
 */
@Serializable
data class StoredOutlineNode(
    val key: String,
    val level: Int,
    val name: String,
    val note: String? = null,
    val estimateCenti: Long? = null,
    val priority: OutlinePriority? = null,
    val entryKey: String? = null,
    val wontDo: Boolean? = null,
)

/** The document of an outline or of a frozen version's tree: the list and the nodes in document order. */
@Serializable
data class StoredOutline(val entries: List<StoredOutlineEntry>, val nodes: List<StoredOutlineNode>)

/** The stored documents' JSON: [ApiJson] without nulls and defaults, so a node costs only what it says. */
internal val storedOutlineJson = Json(from = ApiJson) {
    explicitNulls = false
    encodeDefaults = false
}

/** [outline] as the canonical JSON text of the `document` column. */
internal fun encodeStoredOutline(outline: StoredOutline): String = canonicalJson(storedOutlineJson.encodeToString(outline))

/** The document of a row stored under [format]; a format this build has no decoder for is a broken invariant, never a silent guess. */
internal fun decodeStoredOutline(format: Short, text: String): StoredOutline = when (format) {
    STORED_OUTLINE_FORMAT -> storedOutlineJson.decodeFromString<StoredOutline>(text)
    else -> error("no decoder for the stored outline format $format: the format only grows, so an older build cannot read a newer row")
}

/** Hundredths as a wire figure: exact for every value the schema allows (below one million, two decimals). */
internal fun Long.centiToMd(): Double = BigDecimal.valueOf(this, 2).toDouble()

internal fun StoredOutlineNode.toDoc() = OutlineNodeDoc(
    key = key,
    level = level,
    name = name,
    note = note,
    estimateMd = estimateCenti?.centiToMd(),
    priority = priority,
    entryKey = entryKey,
    wontDo = wontDo == true,
)

internal fun StoredOutlineEntry.toDoc() = OutlineEntryDoc(key, milestoneId, name, teamId)

/** The linked entry a milestone gets when its project's outline is first read: its key derives from the id, so every reader agrees. */
internal fun linkedEntryFor(milestoneId: UInt) =
    StoredOutlineEntry(key = UUID.nameUUIDFromBytes("outline-entry:$milestoneId".toByteArray()).toString(), milestoneId = milestoneId)

/** A validated man-day figure (two decimals at most) in hundredths: the unit every sum is made in. */
internal fun centiOf(md: BigDecimal): Long = md.movePointRight(2).longValueExact()
