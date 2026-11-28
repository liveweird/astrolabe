package ch.nokillswit

import ch.nokillswit.planning.MAX_OUTLINE_ENTRIES
import ch.nokillswit.planning.MAX_OUTLINE_NODES
import ch.nokillswit.planning.OutlineApplyResponse
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.OutlineVersion
import io.ktor.client.call.body
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource

/**
 * The caps of one outline at once: 1,000 items and 100 new milestones saved, read with their verdict and applied in ONE plan write.
 * The bounds are loose tripwires for an accidental quadratic, not a benchmark.
 */
class OutlineScaleTest {
    @Test
    fun `a thousand items and a hundred new milestones apply in one write`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("osc", teams = true)
        val team = w.requireTeams().teamId
        val owner = w.projectOwner.client
        val entries = (1..MAX_OUTLINE_ENTRIES).map { TestOutlines.fresh("Scale $it", team) }
        val nodes = buildList {
            entries.forEachIndexed { index, entry ->
                add(TestOutlines.node(1, "Group $index"))
                repeat(MAX_OUTLINE_NODES / MAX_OUTLINE_ENTRIES - 1) { leaf ->
                    add(TestOutlines.node(2, "Leaf $index.$leaf", 0.5, OutlinePriority.entries[leaf % 3], entry))
                }
            }
        }
        assertEquals(MAX_OUTLINE_NODES, nodes.size)

        val started = TimeSource.Monotonic.markNow()
        val draft = owner.saveOutline(w.projectId, entries, nodes)
        assertTrue(draft.preview.ready, "${draft.preview.blockers.take(3)}")
        assertEquals(MAX_OUTLINE_ENTRIES, draft.preview.creates.size)
        assertTrue(started.elapsedNow() < 5.seconds, "save and read took ${started.elapsedNow()}")

        val before = TestPlan.revision()
        val applying = TimeSource.Monotonic.markNow()
        val applied = owner.applyOutline(w.projectId, draft)
        assertEquals(HttpStatusCode.OK, applied.status)
        assertTrue(applying.elapsedNow() < 5.seconds, "the apply took ${applying.elapsedNow()}")
        val body = applied.body<OutlineApplyResponse>()
        assertEquals(before + 1, TestPlan.revision())
        assertEquals(MAX_OUTLINE_ENTRIES, body.created.size)
        assertEquals(MAX_OUTLINE_ENTRIES, TestOutlines.milestoneNames(w.projectId).size)

        val version = owner.getOutlineVersion(body.version.id).body<OutlineVersion>()
        assertEquals(MAX_OUTLINE_NODES, version.nodes.size)
        assertEquals(MAX_OUTLINE_ENTRIES, version.applied.size)
        assertTrue(version.applied.all { it.estimateMd == 4.5 && it.leafCount == 9 })
        assertEquals(450.0, version.version.totalMd)
    }
}
