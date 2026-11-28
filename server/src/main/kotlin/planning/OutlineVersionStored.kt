package ch.nokillswit.planning

import ch.nokillswit.infra.json.canonicalJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString

/*
 * The `document` of a frozen `outline_versions` row (`outlines.md` "Versions"): the draft as it was applied plus what the apply did.
 * It shares [STORED_OUTLINE_FORMAT] with the draft's document: a change to a type here or in [StoredOutline] adds a NEW format with its
 * own decoder, and a new line in `StoredOutlineFormatTest`'s two histories. Blockers are never stored (an apply runs only when there
 * are none), so [OutlineBlockerKind] is not part of this shape.
 */

/** What an apply did to one list entry's milestone. Persisted by name: never renamed or removed. */
@Serializable
enum class OutlineApplyAction { CREATED, UPDATED, UNCHANGED, NOTHING_ASSIGNED }

/** Man-days in hundredths by priority; [none] is the leaves without one. The version's frozen per-milestone totals. */
@Serializable
data class StoredOutlineFigures(val must: Long, val should: Long, val could: Long, val none: Long) {
    companion object {
        val ZERO = StoredOutlineFigures(0L, 0L, 0L, 0L)
    }
}

/**
 * One list entry as the apply left it: the milestone's [name] and [estimateCenti] AFTER the apply (the `...From` pair is the state
 * before, when linked), its team as text, how many leaves were assigned and their man-days [byPriority]; the estimate and the
 * figures differ only for [OutlineApplyAction.NOTHING_ASSIGNED] (the estimate was kept, no leaf is assigned).
 */
@Serializable
data class StoredAppliedEntry(
    val key: String,
    val action: OutlineApplyAction,
    val milestoneId: UInt,
    val name: String,
    val nameFrom: String? = null,
    val teamName: String,
    val estimateCenti: Long,
    val estimateFromCenti: Long? = null,
    val leafCount: Int,
    val byPriority: StoredOutlineFigures,
)

/** A project milestone the list did not name, as it was (at most [MAX_OUTLINE_UNLISTED] are kept; the count is whole). */
@Serializable
data class StoredUnlistedMilestone(
    val milestoneId: UInt,
    val name: String,
    val teamName: String,
    val estimateCenti: Long,
    val startDate: String? = null,
    val endDate: String? = null,
)

/** The whole frozen version: the draft [outline] as applied (pending renames and new entries still as written), [applied] per entry. */
@Serializable
data class StoredOutlineVersion(
    val outline: StoredOutline,
    val applied: List<StoredAppliedEntry>,
    val unlisted: List<StoredUnlistedMilestone>,
    val unlistedCount: Int,
)

internal fun encodeStoredOutlineVersion(version: StoredOutlineVersion): String = canonicalJson(storedOutlineJson.encodeToString(version))

/** The version document of a row stored under [format]; a format this build has no decoder for is a broken invariant, never a guess. */
internal fun decodeStoredOutlineVersion(format: Short, text: String): StoredOutlineVersion = when (format) {
    STORED_OUTLINE_FORMAT -> storedOutlineJson.decodeFromString<StoredOutlineVersion>(text)
    else -> error("no decoder for the stored outline version format $format: the format only grows, so an older build cannot read it")
}

internal fun StoredOutlineFigures.toWire() =
    OutlineFigures(must.centiToMd(), should.centiToMd(), could.centiToMd(), none.centiToMd())

internal val StoredOutlineFigures.totalCenti: Long get() = must + should + could + none
