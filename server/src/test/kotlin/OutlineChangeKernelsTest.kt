package ch.nokillswit

import ch.nokillswit.planning.OutlineApplyAction
import ch.nokillswit.planning.OutlineChangeKernels
import ch.nokillswit.planning.OutlineEntryChangeKind
import ch.nokillswit.planning.OutlineNodeChangeKind
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.StoredAppliedEntry
import ch.nokillswit.planning.StoredOutline
import ch.nokillswit.planning.StoredOutlineFigures
import ch.nokillswit.planning.StoredOutlineNode
import ch.nokillswit.planning.StoredOutlineVersion
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The pure comparison of a frozen version with a draft, by key: every kind, the place rule and the entries' then and now. */
class OutlineChangeKernelsTest {
    private fun node(key: String, level: Int, name: String = key, centi: Long? = null, entry: String? = null, wontDo: Boolean = false) =
        TestOutlines.storedNode(level, name, centi, if (centi != null) OutlinePriority.MUST else null, entry, wontDo, key)

    private fun kinds(then: List<StoredOutlineNode>, now: List<StoredOutlineNode>) =
        OutlineChangeKernels.nodes(then, now).associate { it.key to it.kinds.toSet() }

    @Test
    fun `identical trees differ in nothing`() {
        val tree = listOf(node("a", 1), node("b", 2, centi = 100, entry = "e1"), node("c", 1, centi = 50, wontDo = true))
        assertTrue(OutlineChangeKernels.nodes(tree, tree).isEmpty())
    }

    @Test
    fun `an item is added, removed, renamed, re-estimated, re-prioritised or re-assigned`() {
        val then = listOf(node("a", 1, centi = 100, entry = "e1"), node("b", 1, centi = 200, entry = "e1"), node("gone", 1, wontDo = true))
        val now = listOf(
            node("a", 1, name = "renamed", centi = 100, entry = "e1"),
            TestOutlines.storedNode(1, "b", 300, OutlinePriority.COULD, "e2", key = "b"),
            node("new", 1),
        )
        assertEquals(
            mapOf(
                "a" to setOf(OutlineNodeChangeKind.RENAMED),
                "b" to setOf(OutlineNodeChangeKind.ESTIMATE, OutlineNodeChangeKind.PRIORITY, OutlineNodeChangeKind.ASSIGNMENT),
                "new" to setOf(OutlineNodeChangeKind.ADDED),
                "gone" to setOf(OutlineNodeChangeKind.REMOVED),
            ),
            kinds(then, now),
        )
        val order = OutlineChangeKernels.nodes(then, now).map { it.key }
        assertEquals(listOf("a", "b", "new", "gone"), order, "the draft's order, then the removed")
        val changed = OutlineChangeKernels.nodes(then, now).first { it.key == "b" }
        assertEquals(2.0 to 3.0, changed.estimateFrom to changed.estimateTo)
        assertEquals("e1" to "e2", changed.assignmentFrom?.entryKey to changed.assignmentTo?.entryKey)
    }

    @Test
    fun `a node is moved when its parent changes or the item before it among its siblings does`() {
        val then = listOf(node("p", 1), node("x", 2), node("y", 2), node("q", 1), node("z", 2))
        // y goes under q; x then has no sibling after it and keeps its place: only y moved.
        val reparented = listOf(node("p", 1), node("x", 2), node("q", 1), node("z", 2), node("y", 2))
        assertEquals(mapOf("y" to setOf(OutlineNodeChangeKind.MOVED)), kinds(then, reparented))
        // Two siblings swapped: both read moved, the parent does not.
        val swapped = listOf(node("p", 1), node("y", 2), node("x", 2), node("q", 1), node("z", 2))
        assertEquals(setOf("x", "y"), kinds(then, swapped).keys)
        // A removed sibling is no move for the ones that stay.
        val withoutX = listOf(node("p", 1), node("y", 2), node("q", 1), node("z", 2))
        assertEquals(mapOf("x" to setOf(OutlineNodeChangeKind.REMOVED)), kinds(then, withoutX))
    }

    private fun applied(key: String, name: String, vararg must: Long) =
        StoredAppliedEntry(
            key, OutlineApplyAction.CREATED, 1u, name, null, "T", must.sum(), null, must.size, StoredOutlineFigures(must.sum(), 0, 0, 0),
        )

    @Test
    fun `entries read their names and man-days then and now, an added or removed one on a side only`() {
        val version = StoredOutlineVersion(
            outline = StoredOutline(emptyList(), emptyList()),
            applied = listOf(applied("same", "Same", 100), applied("changed", "Changed", 200), applied("old", "Old", 50)),
            unlisted = emptyList(),
            unlistedCount = 0,
        )
        val draft = StoredOutline(
            listOf(
                TestOutlines.storedEntry("same", milestoneId = 1u),
                TestOutlines.storedEntry("changed", milestoneId = 2u, name = "Changed again"),
                TestOutlines.storedEntry("fresh", name = "Fresh", teamId = 3u),
            ),
            listOf(node("l1", 1, centi = 100, entry = "same"), node("l2", 1, centi = 400, entry = "changed")),
        )
        val rows = OutlineChangeKernels.entries(version, draft, mapOf(1u to "Same")).associateBy { it.key }
        assertEquals(listOf("same", "changed", "fresh", "old"), OutlineChangeKernels.entries(version, draft, emptyMap()).map { it.key })
        assertTrue(rows.getValue("same").kinds.isEmpty(), "the linked milestone's own name is what the draft shows")
        assertEquals(listOf(OutlineEntryChangeKind.RENAMED, OutlineEntryChangeKind.FIGURES), rows.getValue("changed").kinds)
        assertEquals(2.0 to 4.0, rows.getValue("changed").let { it.totalFromMd to it.totalToMd })
        assertEquals(listOf(OutlineEntryChangeKind.ADDED), rows.getValue("fresh").kinds)
        assertEquals(null to 0.0, rows.getValue("fresh").let { it.totalFromMd to it.totalToMd })
        assertEquals(listOf(OutlineEntryChangeKind.REMOVED), rows.getValue("old").kinds)
        assertEquals(0.5 to null, rows.getValue("old").let { it.totalFromMd to it.totalToMd })
    }
}
