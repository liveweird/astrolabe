package ch.nokillswit

import ch.nokillswit.planning.CriticalPath
import ch.nokillswit.planning.CriticalPathResult
import ch.nokillswit.planning.DaySpan
import ch.nokillswit.planning.DependencyType
import ch.nokillswit.planning.EndpointKind
import ch.nokillswit.planning.EndpointRef
import ch.nokillswit.planning.MilestoneFactRow
import ch.nokillswit.planning.PlanLinkFact
import ch.nokillswit.planning.PlanMilestoneFact
import ch.nokillswit.planning.ProjectCriticalPath
import ch.nokillswit.planning.UpstreamRef
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The project view's chain from the kernel's answer (`ProjectCriticalPath.chain`, pure): the members are the critical `upstream`
 * entries, the links the critical dependencies with both ends among the kept members, over the shared assembly
 * (`TeamCriticalChainTest` pins its order and caps). Project 1 is the viewed one; 9 holds the members.
 */
class ProjectCriticalChainTest {
    private fun ms(id: UInt) = EndpointRef(EndpointKind.MILESTONE, id)

    private fun row(id: UInt, project: UInt = 9u, start: String = "2027-02-01") =
        MilestoneFactRow(PlanMilestoneFact(id, project, 5u, DaySpan(LocalDate.parse(start), LocalDate.parse(start))), "Team Five", "m$id")

    private fun link(id: UInt, pred: EndpointRef, succ: EndpointRef) = PlanLinkFact(id, pred, succ, DependencyType.FS, 0)

    private fun up(id: UInt, slack: Long, hops: Int) = UpstreamRef(ms(id), slack, slack == 0L, hops)

    private fun path(upstream: List<UpstreamRef>, critical: Set<UInt>, rows: List<MilestoneFactRow>, links: List<PlanLinkFact>) =
        ProjectCriticalPath(
            CriticalPathResult(emptyMap(), emptySet(), critical, upstream),
            CriticalPath(emptyList(), false),
            rows,
            mapOf(1u to "Alpha", 9u to "Gamma"),
            links,
        )

    @Test
    fun `members are the critical upstream entries only, each naming the viewed project`() {
        val rows = listOf(row(10u), row(11u), row(12u))
        val block = path(listOf(up(12u, 0, 2), up(10u, 0, 1), up(11u, 3, 1)), emptySet(), rows, emptyList()).chain(1u, 100, 500)
        assertEquals(listOf(10u, 12u), block.members.map { it.id }, "nearest first; the one with slack is no member")
        assertEquals(listOf(listOf(1u), listOf(1u)), block.members.map { it.chainOf })
        assertEquals(listOf(1, 2), block.members.map { it.hops })
        assertFalse(block.truncated)
    }

    @Test
    fun `a link is listed only when it is critical and both its ends are members`() {
        val rows = listOf(row(10u), row(11u), row(12u))
        val links = listOf(
            link(201u, ms(12u), ms(10u)), // critical, both members
            link(202u, ms(12u), ms(10u)), // not a critical dependency
            link(203u, ms(10u), ms(77u)), // critical, but its end is the viewed project's own milestone
            link(204u, ms(11u), ms(10u)), // critical, but 11 has slack: no member
        )
        val block = path(listOf(up(10u, 0, 1), up(12u, 0, 2), up(11u, 3, 1)), setOf(201u, 203u, 204u), rows, links).chain(1u, 100, 500)
        assertEquals(listOf(201u), block.links.map { it.id })
    }

    @Test
    fun `no critical upstream is an empty block, and the caps cut the far end`() {
        val rows = (10u..12u).map { row(it) }
        val none = path(listOf(up(10u, 2, 1)), emptySet(), rows, emptyList()).chain(1u, 100, 500)
        assertEquals(emptyList(), none.members)
        assertFalse(none.truncated)
        val three = path(listOf(up(10u, 0, 1), up(11u, 0, 2), up(12u, 0, 3)), emptySet(), rows, emptyList())
        val cut = three.chain(1u, 2, 500)
        assertEquals(listOf(10u, 11u), cut.members.map { it.id })
        assertTrue(cut.truncated)
    }
}
