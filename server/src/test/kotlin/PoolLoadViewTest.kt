package ch.nokillswit

import ch.nokillswit.planning.CrossTeamProposal
import ch.nokillswit.planning.CrossTeamProposalRequest
import ch.nokillswit.planning.HomeView
import ch.nokillswit.planning.ScheduleCheckRequest
import ch.nokillswit.planning.ScheduleCheckResponse
import ch.nokillswit.planning.ScheduleProposal
import ch.nokillswit.planning.ScheduleProposalRequest
import ch.nokillswit.planning.TeamLoadViewService
import ch.nokillswit.planning.TeamScheduleBatchItem
import ch.nokillswit.planning.TeamView
import ch.nokillswit.planning.UnplacedReason
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The per-pool load on the wire (`capacity-pools.md` "Load"), end to end: the team view's weeks name the pools in play (`poolId` for
 * one, `pools` + `poolOverloaded` for two or more, nothing else when no pool is), the team-load row and Home count a week over in one
 * pool, and the proposals and the check carry the pools of their weeks and the effective pool of every move and unplaced milestone.
 * The arithmetic is `PoolLoadKernelsTest`'s. 2027-02-01 is a Monday, `asOf` 2027-01-31 a Sunday; 10 MD a week is 2 MD a day.
 */
class PoolLoadViewTest {
    private val asOf = "2027-01-31"

    private fun JsonObject.week(start: String): JsonObject = getValue("weeks").jsonArray.map { it.jsonObject }.single {
        it.getValue("weekStart").toString() == "\"$start\""
    }

    private suspend fun HttpClient.rawTeamView(teamId: UInt): JsonObject =
        Json.parseToJsonElement(get("/api/v1/views/team/$teamId").bodyAsText()).jsonObject

    private fun setProjectPool(projectId: UInt, pool: UInt) =
        jbSql("UPDATE projects SET pool_id = ? WHERE id = ?", pool.toInt(), projectId.toInt())

    private fun setMilestonePool(milestoneId: UInt, pool: UInt?) {
        if (pool == null) jbSql("UPDATE milestones SET pool_id = NULL WHERE id = ?", milestoneId.toInt())
        else jbSql("UPDATE milestones SET pool_id = ? WHERE id = ?", pool.toInt(), milestoneId.toInt())
    }

    @Test
    fun `the team view's week names the pools in play - two pools list them, a lone pool is a bare poolId, none is nothing`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("plv1", teams = true)
            val t = w.requireTeams()
            withPools(2) { (a, b) ->
                val default = TestPools.defaultId()
                val period = TestPlan.capacityPeriod(t.teamId, "2027-01-04", 10.0)
                val x = TestPlan.milestone(w.projectId, t.teamId, planName("x"), 8.0)
                val y = TestPlan.milestone(w.projectId, t.teamId, planName("y"), 2.0)
                for (id in listOf(x, y)) TestPlan.schedule(id, "2027-02-01", "2027-02-05")
                try {
                    // One pool: the default holds the project and the whole split.
                    val lone = w.stranger.client.rawTeamView(t.teamId).week("2027-02-01")
                    assertEquals(default.toString(), lone.getValue("poolId").toString())
                    assertTrue("pools" !in lone && "poolOverloaded" !in lone, "one pool lists nothing more: $lone")

                    // Two pools: 75/25, X in A (the project's), Y overridden to B.
                    assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(period, shares(a to 75, b to 25)).status)
                    setProjectPool(w.projectId, a)
                    setMilestonePool(y, b)
                    val two = w.stranger.client.rawTeamView(t.teamId).week("2027-02-01")
                    assertTrue("poolId" !in two, "two pools: no bare poolId: $two")
                    assertEquals(true, two["poolOverloaded"]?.toString()?.toBoolean())
                    assertEquals(false, two.getValue("overloaded").toString().toBoolean(), "the total is exactly full")
                    val pools = two.getValue("pools").jsonArray.map { it.jsonObject }
                    assertEquals(listOf(a.toString(), b.toString()), pools.map { it.getValue("poolId").toString() })
                    val first = listOf("load", "capacity", "overloadMd").map { pools[0].getValue(it).toString().toDouble() }
                    assertEquals(listOf(8.0, 7.5, 0.5), first)
                    assertEquals(listOf(2.0, 2.5), listOf("load", "capacity").map { pools[1].getValue(it).toString().toDouble() })
                    assertEquals(true, pools[0].getValue("overloaded").toString().toBoolean())
                    assertTrue("overloadMd" !in pools[1], "overloadMd only when the pool is over: ${pools[1]}")

                    // The typed document reads the same.
                    val typed: TeamView = w.stranger.client.get("/api/v1/views/team/${t.teamId}").body()
                    val week = typed.weeks.single { it.weekStart == "2027-02-01" }
                    assertNull(week.poolId)
                    assertEquals(listOf(a, b), week.pools?.map { it.poolId })
                    assertEquals(true, week.poolOverloaded)
                    assertEquals(listOf(a, b), listOf(x, y).map { id -> typed.scheduled.single { it.id == id }.effectivePoolId })
                } finally {
                    setProjectPool(w.projectId, default)
                    setMilestonePool(y, null)
                }
            }
        }

    @Test
    fun `a week without capacity or load names no pool, and a loaded week without a period names its one pool`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("plv2", teams = true)
        val t = w.requireTeams()
        val z = TestPlan.milestone(w.projectId, t.teamId, planName("z"), 3.0)
        TestPlan.schedule(z, "2027-02-01", "2027-02-05")
        val raw = w.stranger.client.rawTeamView(t.teamId).week("2027-02-01")
        assertEquals("null", raw.getValue("capacity").toString(), "no period: no capacity")
        assertEquals(TestPools.defaultId().toString(), raw.getValue("poolId").toString())
        assertEquals("false", raw.getValue("overloaded").toString(), "never flagged without capacity")
    }

    @Test
    fun `a week over in one pool is overloaded for the team-load row and for Home though the total is not`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("plv3", teams = true)
        val t = w.requireTeams()
        withPools(2) { (a, b) ->
            val default = TestPools.defaultId()
            val period = TestPlan.capacityPeriod(t.teamId, "2027-01-04", 10.0)
            val x = TestPlan.milestone(w.projectId, t.teamId, planName("x"), 8.0)
            val y = TestPlan.milestone(w.projectId, t.teamId, planName("y"), 2.0)
            for (id in listOf(x, y)) TestPlan.schedule(id, "2027-02-01", "2027-02-05")
            try {
                suspend fun rowAndHome(): Pair<Int, Int> {
                    val service = TeamLoadViewService(sharedDatabaseForTests(), maxRows = Int.MAX_VALUE)
                    val row = service.view().teams.single { it.id == t.teamId }
                    val home: HomeView = t.manager.client.get("/api/v1/views/home").body()
                    return row.overloadedWeeks to checkNotNull(home.me).teams.single { it.id == t.teamId }.overloadedWeeks
                }
                assertEquals(0 to 0, rowAndHome(), "one pool, exactly full: nothing over")
                assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(period, shares(a to 75, b to 25)).status)
                setProjectPool(w.projectId, a)
                setMilestonePool(y, b)
                val page: TeamView = w.stranger.client.get("/api/v1/views/team/${t.teamId}").body()
                assertFalse(page.weeks.single { it.weekStart == "2027-02-01" }.overloaded)
                assertEquals(1 to 1, rowAndHome(), "pool A is over by 0.50: the week counts")
                assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(period, shares(a to 80, b to 20)).status)
                assertEquals(0 to 0, rowAndHome(), "8.00 of 8.00 and 2.00 of 2.00: no pool over")
            } finally {
                setProjectPool(w.projectId, default)
                setMilestonePool(y, null)
            }
        }
    }

    @Test
    fun `a proposal's moves and unplaced name the effective pool and its weeks carry the pools - still placed against the total`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("plv4", teams = true)
            val t = w.requireTeams()
            withPools(2) { (a, b) ->
                val default = TestPools.defaultId()
                val period = TestPlan.capacityPeriod(t.teamId, "2027-01-04", 10.0)
                val owned = TestPlan.milestone(w.projectId, t.teamId, planName("own"), 4.0)
                val moved = TestPlan.milestone(w.projectId, t.teamId, planName("ovr"), 2.0)
                try {
                    assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(period, shares(a to 75, b to 25)).status)
                    setProjectPool(w.projectId, a)
                    setMilestonePool(moved, b)
                    val proposal: ScheduleProposal =
                        t.manager.client.postJson("/api/v1/teams/${t.teamId}/schedule-proposal", ScheduleProposalRequest(asOf)).body()
                    assertEquals(mapOf(owned to a, moved to b), proposal.moves.associate { it.milestoneId to it.poolId })
                    assertTrue(
                        proposal.weeks.isNotEmpty() && proposal.weeks.all { week -> week.pools?.map { it.poolId } == listOf(a, b) },
                        "two pools in play in every week",
                    )
                    assertTrue(proposal.weeks.all { week -> week.poolId == null }, "no bare poolId once two pools are in play")

                    // Nothing placeable: a team with load but no period, one pool named per unplaced row.
                    val bare = TestTeams.seed(planName("plv4-bare"), null)
                    val stuck = TestPlan.milestone(w.projectId, bare, planName("stuck"), 2.0)
                    setMilestonePool(stuck, b)
                    val none: ScheduleProposal =
                        w.admin.client.postJson("/api/v1/teams/$bare/schedule-proposal", ScheduleProposalRequest(asOf)).body()
                    val row = none.unplaced.single { it.milestoneId == stuck }
                    assertEquals(UnplacedReason.NO_CAPACITY, row.reason)
                    assertEquals(b, row.poolId)
                } finally {
                    setProjectPool(w.projectId, default)
                    setMilestonePool(moved, null)
                }
            }
        }

    @Test
    fun `the cross-team run and its check carry the same pools - moves name the pool, weeks list the pools in play`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("plv5", teams = true)
        val t = w.requireTeams()
        withPools(2) { (a, b) ->
            val default = TestPools.defaultId()
            val period = TestPlan.capacityPeriod(t.teamId, "2027-01-04", 10.0)
            val one = TestPlan.milestone(w.projectId, t.teamId, planName("one"), 4.0)
            val two = TestPlan.milestone(w.projectId, t.teamId, planName("two"), 2.0)
            try {
                assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(period, shares(a to 50, b to 50)).status)
                setProjectPool(w.projectId, a)
                setMilestonePool(two, b)
                val request = CrossTeamProposalRequest(asOf, listOf(t.teamId))
                val run: CrossTeamProposal = w.admin.client.postJson("/api/v1/schedule-proposals", request).body()
                val moves = run.teams.single().moves
                assertEquals(mapOf(one to a, two to b), moves.associate { it.milestoneId to it.poolId })
                assertTrue(run.teams.single().weeks.all { it.pools?.map { p -> p.poolId } == listOf(a, b) })

                val items = moves.map { TeamScheduleBatchItem(it.milestoneId, it.to.start, it.to.end) }
                val checkRequest = ScheduleCheckRequest(listOf(t.teamId), items)
                val check: ScheduleCheckResponse = w.stranger.client.postJson("/api/v1/schedule-proposals/check", checkRequest).body()
                assertEquals(run.teams.single().weeks, check.teams.single().weeks, "the check's weeks are the run's own")
                assertTrue(check.teams.single().weeks.any { it.pools != null })
            } finally {
                setProjectPool(w.projectId, default)
                setMilestonePool(two, null)
            }
        }
    }

    @Test
    fun `with one pool a proposal's weeks carry a bare poolId and the other two members are absent, never null`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("plv6", teams = true)
        val t = w.requireTeams()
        TestPlan.capacityPeriod(t.teamId, "2027-01-04", 10.0)
        TestPlan.milestone(w.projectId, t.teamId, planName("m"), 2.0)
        val text = w.admin.client.postJson("/api/v1/teams/${t.teamId}/schedule-proposal", ScheduleProposalRequest(asOf)).bodyAsText()
        val weeks = Json.parseToJsonElement(text).jsonObject.getValue("weeks").jsonArray.map { it.jsonObject }
        assertTrue(weeks.isNotEmpty())
        for (week in weeks) {
            assertEquals(TestPools.defaultId().toString(), week.getValue("poolId").toString())
            assertTrue("pools" !in week && "poolOverloaded" !in week, "$week")
        }
        assertFalse(text.contains("\"pools\":null") || text.contains("\"poolOverloaded\":null") || text.contains("\"poolId\":null"))
    }
}
