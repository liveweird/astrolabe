package ch.nokillswit

import ch.nokillswit.planning.CrossTeamProposal
import ch.nokillswit.planning.CrossTeamProposalRequest
import ch.nokillswit.planning.ScheduleProposal
import ch.nokillswit.planning.ScheduleProposalRequest
import ch.nokillswit.planning.UnplacedReason
import io.ktor.client.call.body
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The proposals place each milestone against its effective pool's capacity (`capacity-pools.md` "Placement"), through the routes: the
 * split and the pools come from the stored rows, the per-team proposal and the cross-team run answer the same dates. The lane
 * arithmetic is `PoolPlacementTest`'s. 2027-02-01 is a Monday, `asOf` 2027-01-31; 10 MD a week at 75/25 is 1.5 and 0.5 a day.
 */
class PoolPlacementProposalTest {
    private val asOf = "2027-01-31"

    private fun setProjectPool(projectId: UInt, pool: UInt) =
        jbSql("UPDATE projects SET pool_id = ? WHERE id = ?", pool.toInt(), projectId.toInt())

    private fun setMilestonePool(milestoneId: UInt, pool: UInt?) {
        if (pool == null) jbSql("UPDATE milestones SET pool_id = NULL WHERE id = ?", milestoneId.toInt())
        else jbSql("UPDATE milestones SET pool_id = ? WHERE id = ?", pool.toInt(), milestoneId.toInt())
    }

    @Test
    fun `the per-team proposal and the cross-team run place the 3 MD of pool A and the 1 MD of pool B on the same two days`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("plp1", teams = true)
            val t = w.requireTeams()
            withPools(2) { (a, b) ->
                val default = TestPools.defaultId()
                val period = TestPlan.capacityPeriod(t.teamId, "2027-01-04", 10.0)
                val x = TestPlan.milestone(w.projectId, t.teamId, planName("x"), 3.0)
                val y = TestPlan.milestone(w.projectId, t.teamId, planName("y"), 1.0)
                try {
                    assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(period, shares(a to 75, b to 25)).status)
                    setProjectPool(w.projectId, a)
                    setMilestonePool(y, b)
                    // A: 3 MD at 1.5/day = 02-01..02-02. B: 1 MD at 0.5/day = two days, 02-01..02-02; in one pool y would wait for 02-03.
                    val expected = mapOf(x to ("2027-02-01" to "2027-02-02"), y to ("2027-02-01" to "2027-02-02"))
                    val single: ScheduleProposal =
                        t.manager.client.postJson("/api/v1/teams/${t.teamId}/schedule-proposal", ScheduleProposalRequest(asOf)).body()
                    assertEquals(expected, single.moves.associate { it.milestoneId to (it.to.start to it.to.end) })
                    val run: CrossTeamProposal =
                        w.admin.client.postJson("/api/v1/schedule-proposals", CrossTeamProposalRequest(asOf, listOf(t.teamId))).body()
                    assertEquals(expected, run.teams.single().moves.associate { it.milestoneId to (it.to.start to it.to.end) })
                    val over = single.weeks.filter { it.overloaded || it.poolOverloaded == true }
                    assertTrue(over.isEmpty(), "the proposal adds no overload: $over")
                } finally {
                    setProjectPool(w.projectId, default)
                    setMilestonePool(y, null)
                }
            }
        }

    @Test
    fun `a milestone whose pool has no share is unplaced as NO_CAPACITY and names the pool, whatever the other pool has free`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("plp2", teams = true)
            val t = w.requireTeams()
            withPools(2) { (a, b) ->
                val default = TestPools.defaultId()
                val period = TestPlan.capacityPeriod(t.teamId, "2027-01-04", 10.0)
                val placed = TestPlan.milestone(w.projectId, t.teamId, planName("placed"), 2.0)
                val stuck = TestPlan.milestone(w.projectId, t.teamId, planName("stuck"), 2.0)
                try {
                    assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(period, shares(a to 100)).status)
                    setProjectPool(w.projectId, a)
                    setMilestonePool(stuck, b)
                    val proposal: ScheduleProposal =
                        t.manager.client.postJson("/api/v1/teams/${t.teamId}/schedule-proposal", ScheduleProposalRequest(asOf)).body()
                    assertEquals(listOf(placed), proposal.moves.map { it.milestoneId })
                    val row = proposal.unplaced.single()
                    assertEquals(stuck, row.milestoneId)
                    assertEquals(UnplacedReason.NO_CAPACITY, row.reason)
                    assertEquals(b, row.poolId)
                } finally {
                    setProjectPool(w.projectId, default)
                    setMilestonePool(stuck, null)
                }
            }
        }
}
