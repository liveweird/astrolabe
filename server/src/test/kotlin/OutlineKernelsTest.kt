package ch.nokillswit

import ch.nokillswit.planning.MAX_OUTLINE_BLOCKERS
import ch.nokillswit.planning.OutlineBlockerCount
import ch.nokillswit.planning.OutlineBlockerKind
import ch.nokillswit.planning.OutlineFacts
import ch.nokillswit.planning.OutlineKeptReason
import ch.nokillswit.planning.OutlineKernels
import ch.nokillswit.planning.OutlineLiveMilestone
import ch.nokillswit.planning.OutlinePreview
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.OutlineTeamFact
import ch.nokillswit.planning.StoredOutline
import ch.nokillswit.planning.StoredOutlineEntry
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

/** The outline's pure arithmetic: the hand-counted vectors of the plan, every blocker, the roll-ups and the hash. */
class OutlineKernelsTest {
    private val team = 5u
    private val teams = mapOf(team to OutlineTeamFact("Delivery", active = true))

    private fun milestone(id: UInt, name: String, centi: Long, start: String? = null) =
        OutlineLiveMilestone(id, name, team, "Delivery", centi, start, start)

    private fun facts(vararg live: OutlineLiveMilestone, teamFacts: Map<UInt, OutlineTeamFact> = teams) =
        OutlineFacts(live.toList(), teamFacts)

    private fun entry(name: String? = null, milestoneId: UInt? = null, teamId: UInt? = if (milestoneId == null) team else null) =
        TestOutlines.storedEntry(TestOutlines.key(), milestoneId, name, teamId)

    private fun leaf(
        centi: Long?,
        to: StoredOutlineEntry? = null,
        priority: OutlinePriority? = null,
        wontDo: Boolean = false,
        level: Int = 1,
    ) = TestOutlines.storedNode(level, "leaf", centi, priority, to?.key, wontDo)

    private fun kinds(preview: OutlinePreview) = preview.blockerCounts.associate { it.kind to it.count }

    /** The plan's first vector: A > A1 3.00 Must -> e1, A2 1.50 Should -> e1; B 2.25 Could -> e2; C > C1 4.00 won't do, C2 no estimate. */
    private fun vectorOne(e1: StoredOutlineEntry, e2: StoredOutlineEntry, c2Wont: Boolean = false) = listOf(
        TestOutlines.storedNode(1, "A"),
        leaf(300, e1, OutlinePriority.MUST, level = 2),
        leaf(150, e1, OutlinePriority.SHOULD, level = 2),
        leaf(225, e2, OutlinePriority.COULD),
        TestOutlines.storedNode(1, "C"),
        leaf(400, wontDo = true, level = 2),
        leaf(null, wontDo = c2Wont, level = 2),
    )

    @Test
    fun `vector one - the entries total their leaves, won't do is left out and one leaf is unassigned`() {
        val e1 = entry("Design")
        val e2 = entry("Build")
        val nodes = vectorOne(e1, e2)
        val preview = OutlineKernels.plan(StoredOutline(listOf(e1, e2), nodes), facts())
        assertEquals(listOf(4.50, 2.25), preview.creates.map { it.estimateMd })
        assertEquals(6.75, preview.totals.assignedMd, "e1 4.50 and e2 2.25")
        assertEquals(3.00, preview.totals.byPriority.must)
        assertEquals(1.50, preview.totals.byPriority.should)
        assertEquals(2.25, preview.totals.byPriority.could)
        assertEquals(0.0, preview.totals.byPriority.none)
        assertEquals(4.00, preview.totals.wontDoMd)
        assertEquals(1, preview.totals.unassignedCount)
        assertEquals(0.0, preview.totals.unassignedMd)
        assertEquals(listOf(OutlineBlockerCount(OutlineBlockerKind.LEAF_UNASSIGNED, 1)), preview.blockerCounts)
        assertEquals(nodes[6].key, preview.blockers.single().nodeKey)
        assertFalse(preview.ready)
        assertEquals(listOf(450L, 300L, 150L, 225L, 0L, 0L, 0L), OutlineKernels.rollUps(nodes),
            "A sums 4.50, C 0.00 (won't do and no estimate)")
    }

    @Test
    fun `each entry's figures by priority - an entry mixing priorities, one with none, one with no priority`() {
        val e1 = entry("Design")
        val e2 = entry("Build")
        val e3 = entry("Empty")
        val nodes = vectorOne(e1, e2) + leaf(75, e2) + leaf(500, wontDo = true)
        val figures = OutlineKernels.priorityFigures(nodes)
        assertEquals(setOf(e1.key, e2.key), figures.keys, "an entry no leaf is assigned to is absent")
        assertEquals(listOf(3.00, 1.50, 0.0, 0.0), figures.getValue(e1.key).let { listOf(it.must, it.should, it.could, it.none) })
        assertEquals(listOf(0.0, 0.0, 2.25, 0.75), figures.getValue(e2.key).let { listOf(it.must, it.should, it.could, it.none) })
        assertEquals(setOf(e3.key), setOf(e3.key) - figures.keys)
    }

    @Test
    fun `vector one's e1 and e2 as figures per entry`() {
        val e1 = entry("Design")
        val e2 = entry("Build")
        val preview = OutlineKernels.plan(StoredOutline(listOf(e1, e2), vectorOne(e1, e2, c2Wont = true)), facts())
        assertTrue(preview.ready)
        assertEquals(listOf("Design" to 4.50, "Build" to 2.25), preview.creates.map { it.name to it.estimateMd })
        assertEquals(listOf("Delivery", "Delivery"), preview.creates.map { it.teamName })
    }

    @Test
    fun `vector two - a linked one is updated, a new one created, an unlisted one left, a linked one with no leaf kept`() {
        val e1 = entry(milestoneId = 1u)
        val e2 = entry("Build")
        val e3 = entry(milestoneId = 3u)
        val live = facts(milestone(1u, "Design", 500), milestone(3u, "Review", 100), milestone(9u, "Legacy", 700))
        val preview = OutlineKernels.plan(StoredOutline(listOf(e1, e2, e3), vectorOne(e1, e2, c2Wont = true)), live)
        assertTrue(preview.ready, "${preview.blockers}")
        val update = preview.updates.single()
        assertEquals(1u, update.milestoneId)
        assertEquals(5.00 to 4.50, update.estimateFrom to update.estimateTo)
        assertEquals(null, update.nameTo, "the milestone keeps its own name")
        assertEquals("Build" to 2.25, preview.creates.single().let { it.name to it.estimateMd })
        val kept = preview.kept.single()
        assertEquals(3u to OutlineKeptReason.NOTHING_ASSIGNED, kept.milestoneId to kept.reason)
        assertEquals(1.00, kept.estimateMd, "a linked milestone with no leaf keeps its estimate")
        // Legacy is in no entry: neither created, updated nor kept, and the hash knows it exists.
        assertEquals(setOf(1u, 3u), (preview.updates.map { it.milestoneId } + preview.kept.map { it.milestoneId }).toSet())
        val without = OutlineKernels.plan(StoredOutline(listOf(e1, e2, e3), vectorOne(e1, e2, c2Wont = true)), facts(milestone(1u,
            "Design", 500), milestone(3u, "Review", 100)))
        assertNotEquals(preview.hash, without.hash, "a milestone added since the preview changes the hash")
    }

    @Test
    fun `vector three - sums are exact hundredths`() {
        val e = entry("Sum")
        val tenths = OutlineKernels.plan(StoredOutline(listOf(e), listOf(leaf(10, e), leaf(20, e))), facts())
        assertEquals(0.30, tenths.creates.single().estimateMd)
        val pennies = OutlineKernels.plan(StoredOutline(listOf(e), List(33) { leaf(1, e) }), facts())
        assertEquals(0.33, pennies.creates.single().estimateMd)
        assertEquals(0.33, pennies.totals.assignedMd)
    }

    @Test
    fun `vector four - 999,999_99 fits a milestone and 1,000,000_00 does not`() {
        val e = entry("Huge")
        val fits = OutlineKernels.plan(StoredOutline(listOf(e), listOf(leaf(99_999_900, e), leaf(99, e))), facts())
        assertTrue(fits.ready)
        assertEquals(999_999.99, fits.creates.single().estimateMd)
        val over = OutlineKernels.plan(StoredOutline(listOf(e), listOf(leaf(99_999_900, e), leaf(100, e))), facts())
        assertEquals(mapOf(OutlineBlockerKind.ENTRY_ESTIMATE_TOO_LARGE to 1), kinds(over))
        assertEquals(e.key, over.blockers.single().entryKey)
    }

    @Test
    fun `an empty outline and a leaf assigned without an estimate block`() {
        assertEquals(mapOf(OutlineBlockerKind.OUTLINE_EMPTY to 1), kinds(OutlineKernels.plan(StoredOutline(emptyList(), emptyList()),
            facts())))
        val e = entry("Build")
        val preview = OutlineKernels.plan(StoredOutline(listOf(e), listOf(leaf(null, e), leaf(100, e))), facts())
        assertEquals(mapOf(OutlineBlockerKind.LEAF_WITHOUT_ESTIMATE to 1), kinds(preview))
        assertEquals(1.00, preview.creates.single().estimateMd, "the leaf without a figure adds nothing")
    }

    @Test
    fun `a new entry needs an ACTIVE team`() {
        val none = entry("None", teamId = null)
        val gone = entry("Gone", teamId = 8u)
        val unknown = entry("Unknown", teamId = 9u)
        val fine = entry("Fine")
        val nodes = listOf(none, gone, unknown, fine).map { leaf(100, it) }
        val preview = OutlineKernels.plan(
            StoredOutline(listOf(none, gone, unknown, fine), nodes),
            facts(teamFacts = teams + (8u to OutlineTeamFact("Closed", active = false))),
        )
        assertEquals(mapOf(OutlineBlockerKind.ENTRY_WITHOUT_TEAM to 1, OutlineBlockerKind.ENTRY_TEAM_GONE to 2), kinds(preview))
        assertEquals(listOf(none.key), preview.blockers.filter { it.kind == OutlineBlockerKind.ENTRY_WITHOUT_TEAM }.map { it.entryKey })
        assertEquals(setOf(gone.key, unknown.key),
            preview.blockers.filter { it.kind == OutlineBlockerKind.ENTRY_TEAM_GONE }.map { it.entryKey }.toSet())
        assertEquals(listOf(null, "Closed", null, "Delivery"), preview.creates.map { it.teamName })
    }

    @Test
    fun `a linked entry whose milestone is gone blocks and plans nothing`() {
        val e = entry("Renamed", milestoneId = 4u)
        val preview = OutlineKernels.plan(StoredOutline(listOf(e), listOf(leaf(100, e))), facts())
        assertEquals(mapOf(OutlineBlockerKind.ENTRY_MILESTONE_GONE to 1), kinds(preview))
        assertTrue(preview.updates.isEmpty() && preview.kept.isEmpty() && preview.creates.isEmpty())
    }

    @Test
    fun `names - two entries ending with one name, a name another milestone holds, and no swap in one apply`() {
        val a = entry(milestoneId = 1u)
        val b = entry(milestoneId = 2u)
        val live = facts(milestone(1u, "Alpha", 100), milestone(2u, "Beta", 100), milestone(3u, "Legacy", 100))
        val plan = { entries: List<StoredOutlineEntry> -> OutlineKernels.plan(StoredOutline(entries, entries.map { leaf(100, it) }), live) }

        // Unchanged names are fine, and a rename to the milestone's own name (or case) is no clash with itself.
        assertTrue(plan(listOf(a, b)).ready)
        assertTrue(plan(listOf(a.copy(name = "alpha"), b)).ready)
        assertEquals("alpha", plan(listOf(a.copy(name = "alpha"), b)).updates.single().nameTo)

        // A swap: both names are held by the other right now.
        val swap = plan(listOf(a.copy(name = "Beta"), b.copy(name = "Alpha")))
        assertEquals(mapOf(OutlineBlockerKind.ENTRY_NAME_TAKEN to 2), kinds(swap))

        // An unlisted milestone holds its name.
        val taken = plan(listOf(a.copy(name = "LEGACY"), b))
        assertEquals(mapOf(OutlineBlockerKind.ENTRY_NAME_TAKEN to 1), kinds(taken))

        // Two new entries of one name, case aside, clash with each other and with nothing else.
        val x = entry("Gamma")
        val y = entry("gamma")
        val duplicate = plan(listOf(x, y))
        assertEquals(mapOf(OutlineBlockerKind.ENTRY_NAME_DUPLICATE to 2), kinds(duplicate))
        assertEquals(setOf(x.key, y.key), duplicate.blockers.map { it.entryKey }.toSet())
    }

    @Test
    fun `a pending rename is an update and an unchanged one is kept`() {
        val a = entry(name = "Alpha 2", milestoneId = 1u)
        val b = entry(name = "Beta", milestoneId = 2u)
        val live = facts(milestone(1u, "Alpha", 100), milestone(2u, "Beta", 100))
        val preview = OutlineKernels.plan(StoredOutline(listOf(a, b), listOf(leaf(100, a), leaf(100, b))), live)
        val update = preview.updates.single()
        assertEquals("Alpha" to "Alpha 2", update.nameFrom to update.nameTo)
        assertEquals(null, update.estimateTo, "the estimate already matches")
        assertEquals(OutlineKeptReason.UNCHANGED, preview.kept.single().reason)
        // A rename of a milestone nothing is assigned to is still an update, its estimate untouched.
        val renamedOnly = OutlineKernels.plan(StoredOutline(listOf(a), listOf(leaf(null, wontDo = true))), live)
        assertEquals(null to "Alpha 2", renamedOnly.updates.single().let { it.estimateTo to it.nameTo })
    }

    @Test
    fun `the blockers list is capped, the counts and the hash are whole`() {
        val nodes = List(MAX_OUTLINE_BLOCKERS + 50) { leaf(100) }
        val preview = OutlineKernels.plan(StoredOutline(emptyList(), nodes), facts())
        assertEquals(MAX_OUTLINE_BLOCKERS, preview.blockers.size)
        assertTrue(preview.blockersTruncated)
        assertEquals(MAX_OUTLINE_BLOCKERS + 50, kinds(preview).getValue(OutlineBlockerKind.LEAF_UNASSIGNED))
        val more = OutlineKernels.plan(StoredOutline(emptyList(), nodes + leaf(100)), facts())
        assertNotEquals(preview.hash, more.hash, "a blocker beyond the cap still moves the hash")
    }

    @Test
    fun `the hash follows what an apply would do and ignores what it would not`() {
        val e = entry(milestoneId = 1u)
        val outline = StoredOutline(listOf(e), listOf(leaf(450, e)))
        val base = OutlineKernels.plan(outline, facts(milestone(1u, "Design", 500), milestone(9u, "Legacy", 100)))
        assertEquals(base.hash, OutlineKernels.plan(outline, facts(milestone(1u, "Design", 500), milestone(9u, "Legacy", 100))).hash,
            "stable")
        // A scheduled bar moves nothing an apply writes.
        val dragged = OutlineKernels.plan(outline, facts(milestone(1u, "Design", 500, "2026-03-02"), milestone(9u, "Legacy", 100,
            "2026-04-06")))
        assertEquals(base.hash, dragged.hash)
        for (changed in listOf(
            facts(milestone(1u, "Design v2", 500), milestone(9u, "Legacy", 100)),
            facts(milestone(1u, "Design", 450), milestone(9u, "Legacy", 100)),
            facts(milestone(1u, "Design", 500), milestone(9u, "Old", 100)),
            facts(milestone(1u, "Design", 500)),
        )) {
            assertNotEquals(base.hash, OutlineKernels.plan(outline, changed).hash)
        }
    }

    @Test
    fun `roll-ups follow the tree at any depth`() {
        val e = entry("x")
        val nodes = listOf(
            TestOutlines.storedNode(1, "a"),
            TestOutlines.storedNode(2, "b"),
            leaf(100, e, level = 3),
            leaf(250, wontDo = true, level = 3),
            leaf(50, level = 2),
            leaf(25, level = 1),
            TestOutlines.storedNode(1, "empty parent"),
            leaf(null, e, level = 2),
        )
        assertEquals(listOf(150L, 100L, 100L, 0L, 50L, 25L, 0L, 0L), OutlineKernels.rollUps(nodes))
        assertEquals(emptyList(), OutlineKernels.rollUps(emptyList()))
        assertEquals(listOf(false, false, true, true, true, true, false, true), nodes.indices.map { OutlineKernels.isLeaf(nodes, it) })
    }
}
