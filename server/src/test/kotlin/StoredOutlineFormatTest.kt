package ch.nokillswit

import ch.nokillswit.infra.json.canonicalJson
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.STORED_OUTLINE_FORMAT
import ch.nokillswit.planning.StoredOutline
import ch.nokillswit.planning.decodeStoredOutline
import ch.nokillswit.planning.encodeStoredOutline
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

/**
 * The tripwire of the stored outline's shape (V38 `format`). A draft and every frozen version keep `StoredOutline` as JSON, and a
 * version is HISTORY: that JSON outlives the code that wrote it and must stay readable, never "unreadable". So the serial shape is
 * fingerprinted (a DTO change that does not add a format fails), and one golden document per format, exactly as a row of that format
 * was written, must still decode to the same values.
 *
 * When the fingerprint test fails: add a NEW format with its own decoder in `decodeStoredOutline` that still reads the old one, bump
 * `STORED_OUTLINE_FORMAT`, ADD the new fingerprint line below (never edit an old one) and a golden file for the new format.
 */
class StoredOutlineFormatTest {
    /** Format -> the fingerprint of the stored shape when that format was current. Append-only. */
    private val history = mapOf(
        1 to "a36b9dc007ef2dee4a65e83127de828a8e7e5fe30f76d982a63c1536a78d714b",
    )

    @Test
    fun `the stored document's serial shape matches the current format's fingerprint`() {
        val current = STORED_OUTLINE_FORMAT.toInt()
        assertEquals(current, history.keys.max(), "the newest fingerprint below is the current format's: append a line when bumping")
        assertEquals(
            history.getValue(current),
            serialShapeFingerprint(StoredOutline.serializer().descriptor),
            "the stored shape changed: add a format with its own decoder, bump STORED_OUTLINE_FORMAT and add the new line",
        )
    }

    private fun golden(format: Int): String =
        checkNotNull(javaClass.getResource("/outline/format-$format.json")) { "no golden document for format $format" }.readText()

    @Test
    fun `every format ever written still decodes - format 1`() {
        val stored = decodeStoredOutline(1, golden(1))
        assertEquals(3, stored.entries.size)
        assertEquals(41u, stored.entries[0].milestoneId)
        assertEquals("Design, renamed", stored.entries[0].name)
        assertNull(stored.entries[0].teamId)
        assertEquals(7u, stored.entries[1].teamId)
        assertNull(stored.entries[2].name)

        assertEquals(6, stored.nodes.size)
        assertEquals(listOf(1, 2, 2, 2, 1, 1), stored.nodes.map { it.level })
        assertEquals("A parent: no leaf fields", stored.nodes[0].note)
        assertEquals(125L, stored.nodes[1].estimateCenti)
        assertEquals(OutlinePriority.MUST, stored.nodes[1].priority)
        assertEquals(stored.entries[0].key, stored.nodes[1].entryKey)
        assertEquals(99_999_999L, stored.nodes[2].estimateCenti)
        assertEquals(true, stored.nodes[3].wontDo)
        assertNull(stored.nodes[4].estimateCenti)
        assertEquals(0L, stored.nodes[5].estimateCenti, "a stored zero is a figure, not an absence")
    }

    @Test
    fun `the current writer reproduces the golden document byte for byte once canonical`() {
        val golden = golden(STORED_OUTLINE_FORMAT.toInt())
        assertEquals(canonicalJson(golden), encodeStoredOutline(decodeStoredOutline(STORED_OUTLINE_FORMAT, golden)))
    }

    @Test
    fun `a format no decoder exists for is refused loudly`() {
        assertFailsWith<IllegalStateException> { decodeStoredOutline(99, golden(1)) }
    }
}
