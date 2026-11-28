package ch.nokillswit

import ch.nokillswit.planning.MAX_OUTLINE_ENTRIES
import ch.nokillswit.planning.MAX_OUTLINE_NODES
import ch.nokillswit.planning.OutlineEntryDoc
import ch.nokillswit.planning.OutlineNodeDoc
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.OutlineSaveRequest
import ch.nokillswit.planning.validateOutlineSave
import io.ktor.server.plugins.BadRequestException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The whole-document rules of the outline PUT, pure: what is refused as malformed, and what is let through to be a blocker. */
class OutlineValidationTest {
    private val e1 = TestOutlines.fresh("Build", 5u)
    private val e2 = TestOutlines.linked(7u)

    private fun doc(entries: List<OutlineEntryDoc> = listOf(e1, e2), nodes: List<OutlineNodeDoc>, expected: Long = 0) =
        OutlineSaveRequest(expected, entries, nodes)

    private fun refused(request: OutlineSaveRequest, part: String) {
        val failure = assertFailsWith<BadRequestException> { validateOutlineSave(request) }
        assertTrue(part in (failure.message ?: ""), "expected '$part' in '${failure.message}'")
    }

    @Test
    fun `a well-formed document is stored as given with names trimmed and estimates in hundredths`() {
        val stored = validateOutlineSave(
            doc(
                nodes = listOf(
                    TestOutlines.node(1, "  Phase  "),
                    TestOutlines.node(2, "Task", 1.25, OutlinePriority.MUST, e1),
                    TestOutlines.node(2, "Idea", 0.1, wontDo = true),
                    TestOutlines.node(1, "Open leaf"),
                ),
            ).copy(entries = listOf(e1, TestOutlines.linked(7u, "  Renamed  "))),
        )
        assertEquals(listOf("Phase", "Task", "Idea", "Open leaf"), stored.nodes.map { it.name })
        assertEquals(listOf(null, 125L, 10L, null), stored.nodes.map { it.estimateCenti })
        assertEquals(listOf(null, null, true, null), stored.nodes.map { it.wontDo }, "won't do is written only when true")
        assertEquals("Renamed", stored.entries[1].name)
        assertNull(stored.entries[1].teamId)
    }

    @Test
    fun `an empty document is well-formed - an unfinished outline is a blocker, never a refusal`() {
        assertEquals(0, validateOutlineSave(doc(entries = emptyList(), nodes = emptyList())).nodes.size)
        // Everything a user has mid-edit saves: an unassigned leaf, a leaf assigned without an estimate, a new entry with no team.
        val noTeam = TestOutlines.fresh("No team yet")
        val stored = validateOutlineSave(
            doc(entries = listOf(noTeam), nodes = listOf(TestOutlines.node(1, "Leaf"), TestOutlines.node(1, "Assigned", entry = noTeam))),
        )
        assertEquals(2, stored.nodes.size)
    }

    @Test
    fun `figures are exact hundredths`() {
        val nodes = listOf(0.1, 0.2, 0.01, 999999.99).map { TestOutlines.node(1, "n$it", it) }
        assertEquals(listOf(10L, 20L, 1L, 99_999_999L), validateOutlineSave(doc(nodes = nodes)).nodes.map { it.estimateCenti })
        for (bad in listOf(-1.0, 1_000_000.0, 0.001, Double.NaN, Double.POSITIVE_INFINITY)) {
            refused(doc(nodes = listOf(TestOutlines.node(1, "n", bad))), "man-day figure")
        }
        assertEquals(0L, validateOutlineSave(doc(nodes = listOf(TestOutlines.node(1, "n", -0.0)))).nodes.single().estimateCenti,
            "-0 reads as 0")
    }

    @Test
    fun `keys are lower-case UUIDs and never twice`() {
        for (bad in listOf("", "abc", UUID_UPPER, "${TestOutlines.key()}0")) {
            refused(doc(nodes = listOf(TestOutlines.node(1, "n", key = bad))), "no valid key")
            refused(doc(entries = listOf(TestOutlines.fresh("e", key = bad)), nodes = emptyList()), "no valid key")
        }
        val key = TestOutlines.key()
        refused(doc(nodes = listOf(TestOutlines.node(1, "a", key = key), TestOutlines.node(1, "b", key = key))), "Item key appears twice")
        refused(doc(entries = listOf(TestOutlines.fresh("a", key = key), TestOutlines.fresh("b", key = key)), nodes = emptyList()),
            "Milestone key appears twice")
        refused(doc(entries = listOf(TestOutlines.linked(7u), TestOutlines.linked(7u)), nodes = emptyList()),
            "Linked milestone appears twice")
    }

    @Test
    fun `names and notes are one line of the right length`() {
        refused(doc(nodes = listOf(TestOutlines.node(1, "   "))), "1-100 characters")
        refused(doc(nodes = listOf(TestOutlines.node(1, "x".repeat(101)))), "1-100 characters")
        refused(doc(nodes = listOf(TestOutlines.node(1, "two\nlines"))), "control characters")
        refused(doc(nodes = listOf(TestOutlines.node(1, "n").copy(note = "x".repeat(501)))), "at most 500")
        refused(doc(nodes = listOf(TestOutlines.node(1, "n").copy(note = "a\tb"))), "control characters")
        refused(doc(entries = listOf(TestOutlines.fresh("   ")), nodes = emptyList()), "1-100 characters")
        refused(doc(entries = listOf(TestOutlines.linked(7u, "x".repeat(101))), nodes = emptyList()), "1-100 characters")
        assertNull(validateOutlineSave(doc(nodes = listOf(TestOutlines.node(1, "n").copy(note = "   ")))).nodes.single().note,
            "a blank note is none")
    }

    @Test
    fun `the tree starts at level 1 and descends one level at a time`() {
        refused(doc(nodes = listOf(TestOutlines.node(0, "n"))), "level 1 or deeper")
        refused(doc(nodes = listOf(TestOutlines.node(2, "n"))), "more than one level")
        refused(doc(nodes = listOf(TestOutlines.node(1, "a"), TestOutlines.node(3, "b"))), "Item 2 is more than one level deeper")
        // Coming back up by any number of levels is fine.
        val stored = validateOutlineSave(
            doc(nodes = listOf(1, 2, 3, 4, 1).mapIndexed { i, level -> TestOutlines.node(level, "n$i") }),
        )
        assertEquals(listOf(1, 2, 3, 4, 1), stored.nodes.map { it.level })
    }

    @Test
    fun `only a leaf carries an estimate, a priority or an assignment`() {
        for (parent in listOf(
            TestOutlines.node(1, "p", 1.0),
            TestOutlines.node(1, "p", priority = OutlinePriority.COULD),
            TestOutlines.node(1, "p", entry = e1),
            TestOutlines.node(1, "p", wontDo = true),
        )) {
            refused(doc(nodes = listOf(parent, TestOutlines.node(2, "child"))), "has sub-items")
        }
        validateOutlineSave(doc(nodes = listOf(TestOutlines.node(1, "p"), TestOutlines.node(2, "child", 1.0, entry = e1))))
    }

    @Test
    fun `an assignment is one list entry or won't do, never both and never a stranger`() {
        refused(doc(nodes = listOf(TestOutlines.node(1, "n", entry = e1, wontDo = true))), "both assigned to a milestone and set aside")
        refused(doc(nodes = listOf(TestOutlines.node(1, "n").copy(entryKey = TestOutlines.key()))),
            "names a milestone the list does not have")
    }

    @Test
    fun `an entry is linked or new, never both`() {
        refused(doc(entries = listOf(OutlineEntryDoc(TestOutlines.key(), milestoneId = 7u, teamId = 5u)), nodes = emptyList()),
            "cannot name a team")
        refused(doc(entries = listOf(OutlineEntryDoc(TestOutlines.key())), nodes = emptyList()), "is new and needs a name")
    }

    @Test
    fun `the caps and the revision`() {
        refused(doc(nodes = emptyList(), expected = -1), "expectedRevision")
        validateOutlineSave(doc(entries = List(MAX_OUTLINE_ENTRIES) { TestOutlines.fresh("e$it") },
            nodes = List(MAX_OUTLINE_NODES) { TestOutlines.node(1, "n$it") }))
        refused(doc(entries = List(MAX_OUTLINE_ENTRIES + 1) { TestOutlines.fresh("e$it") }, nodes = emptyList()),
            "at most $MAX_OUTLINE_ENTRIES")
        refused(doc(entries = emptyList(), nodes = List(MAX_OUTLINE_NODES + 1) { TestOutlines.node(1, "n$it") }),
            "at most $MAX_OUTLINE_NODES")
    }

    private companion object {
        val UUID_UPPER = java.util.UUID.randomUUID().toString().uppercase()
    }
}
