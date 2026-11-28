package ch.nokillswit

import ch.nokillswit.plugins.ProblemDetail
import ch.nokillswit.teams.CapacityPeriodResponse
import ch.nokillswit.teams.CapacitySource
import io.ktor.client.call.body
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * `PUT /capacity-periods/{id}/pool-split` (`capacity-pools.md` "The split"): a period's split on its own, for the team's manager or ADMIN,
 * read-before-guard (404, 403, then the body), re-guarded under the team row lock. It never changes `source` (a Flow period stays
 * Flow's), `applyToLater` writes this period and every later one of the team in one transaction, and a no-op writes and audits nothing.
 */
class TeamCapacityPoolSplitTest {
    private fun path(id: UInt) = "/api/v1/capacity-periods/$id/pool-split"

    @Test
    fun `the team's manager and ADMIN change a split - every other caller is 403, an unknown or deleted period is 404`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("splitguard", teams = true)
        val t = w.requireTeams()
        withPools(2) { (a, b) ->
            val default = TestPools.defaultId()
            val id = TestPlan.capacityPeriod(t.teamId, "2027-02-01", 10.0)
            val gone = TestPlan.capacityPeriod(t.teamId, "2027-03-01", 10.0)
            assertEquals(HttpStatusCode.NoContent, t.manager.client.delete("/api/v1/capacity-periods/$gone").status)
            assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(id, shares(a to 75, b to 25)).status)
            assertEquals(mapOf(a to 75, b to 25), storedSplit(id))
            assertEquals(HttpStatusCode.NoContent, w.admin.client.putSplit(id, shares(default to 100)).status)
            assertEquals(mapOf(default to 100), storedSplit(id))
            val denied = listOf(
                "project owner" to w.projectOwner, "program owner" to w.programOwner, "stream owner" to w.streamOwner,
                "stranger" to w.stranger, "personless" to w.personless, "roadmap editor" to w.editor,
                "the other team's manager" to t.otherManager,
            )
            for ((label, caller) in denied) {
                assertEquals(HttpStatusCode.Forbidden, caller.client.putSplit(id, shares(a to 100)).status, label)
                val malformed = caller.client.put(path(id)) {
                    contentType(ContentType.Application.Json)
                    setBody("{ not json")
                }
                assertEquals(HttpStatusCode.Forbidden, malformed.status, "$label: a forbidden caller's malformed body stays 403")
            }
            assertEquals(mapOf(default to 100), storedSplit(id), "the refused writes stored nothing")
            for ((label, caller) in listOf("stranger" to w.stranger, "manager" to t.manager, "admin" to w.admin)) {
                assertEquals(HttpStatusCode.NotFound, caller.client.putSplit(999999u, shares(a to 100)).status, "unknown: $label")
                assertEquals(HttpStatusCode.NotFound, caller.client.putSplit(gone, shares(a to 100)).status, "deleted: $label")
            }
            val malformed = t.manager.client.put(path(id)) {
                contentType(ContentType.Application.Json)
                setBody("{ not json")
            }
            assertEquals(HttpStatusCode.BadRequest, malformed.status, "the manager's malformed body is a 400")
        }
    }

    @Test
    fun `a Flow period stays Flow - its source, sprint and figure are untouched, only the split and the stamp move`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("splitflow", teams = true)
        val t = w.requireTeams()
        withPools(2) { (a, b) ->
            val id = TestPlan.capacityPeriod(t.teamId, "2047-03-02", 20.0, 3)
            jbSql(
                "UPDATE team_capacity_periods SET source = 'FLOW', flow_sprint_id = 4711, flow_sprint_name = 'Sprint 12' WHERE id = ?",
                id.toInt(),
            )
            val before = t.manager.client.get("/api/v1/capacity-periods/$id").body<CapacityPeriodResponse>()
            withAuditCapture { capture ->
                assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(id, shares(a to 60, b to 40)).status)
                val after = t.manager.client.get("/api/v1/capacity-periods/$id").body<CapacityPeriodResponse>()
                assertEquals(CapacitySource.FLOW, after.source, "the split write is not a takeover")
                assertEquals(listOf("Sprint 12", 20.0, 3), listOf(after.flowSprintName, after.mdPerWeek, after.wipLimit))
                assertEquals(4711L, TestPlan.scalar("SELECT flow_sprint_id FROM team_capacity_periods WHERE id = $id") { it.getLong(1) })
                assertEquals(mapOf(a to 60, b to 40), storedSplit(id))
                assertEquals(listOf(12.0, 8.0), after.pools.map { it.mdPerWeek })
                assertTrue(after.updatedAt >= before.updatedAt)
                val event = capture.awaitEvent { it.message == "team.capacity_split_changed" && it.hasKeyValue("periodId", id.toLong()) }
                assertNotNull(event)
                assertTrue(event.hasKeyValue("poolsFrom", "${TestPools.defaultId()}:100") && event.hasKeyValue("poolsTo", "$a:60,$b:40"))
                assertTrue(event.hasKeyValue("applyToLater", false))
                assertTrue(event.hasKeyValue("byUserId", t.manager.userId.toLong()) && event.hasKeyValue("teamId", t.teamId.toLong()))
                assertTrue(capture.events.none { it.message == "team.capacity_period_updated" }, "no takeover line")
            }
        }
    }

    @Test
    fun `applyToLater gives the split to this period and every later one of the team and nobody else`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("splitlater", teams = true)
        val t = w.requireTeams()
        withPools(2) { (a, b) ->
            val default = TestPools.defaultId()
            val early = TestPlan.capacityPeriod(t.teamId, "2027-01-04", 10.0)
            val from = TestPlan.capacityPeriod(t.teamId, "2027-02-01", 10.0)
            val same = TestPlan.capacityPeriod(t.teamId, "2027-03-01", 10.0)
            val last = TestPlan.capacityPeriod(t.teamId, "2027-04-05", 10.0)
            val other = TestPlan.capacityPeriod(t.otherTeamId, "2027-03-01", 10.0)
            seedSplit(same, mapOf(a to 75, b to 25))
            val stamp = periodUpdatedAt(same)
            val wanted = mapOf(a to 75, b to 25)
            withAuditCapture { capture ->
                val applied = t.manager.client.putSplit(from, shares(a to 75, b to 25), applyToLater = true)
                assertEquals(HttpStatusCode.NoContent, applied.status)
                assertEquals(
                    listOf(mapOf(default to 100), wanted, wanted, wanted, mapOf(default to 100)),
                    listOf(early, from, same, last, other).map(::storedSplit),
                    "this period and the later ones of THIS team; the earlier period and the other team keep theirs",
                )
                assertEquals(stamp, periodUpdatedAt(same), "a period that already held the split is not written")
                val changed = capture.events.filter { it.message == "team.capacity_split_changed" }
                assertEquals(2, changed.size, "one line per period written")
                assertEquals(listOf(from, last), listOf(from, last).filter { p -> changed.any { it.hasKeyValue("periodId", p.toLong()) } })
                assertTrue(changed.all { it.hasKeyValue("applyToLater", true) && it.hasKeyValue("poolsTo", "$a:75,$b:25") })
            }
            assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(last, shares(default to 100)).status)
            assertEquals(
                listOf(wanted, mapOf(default to 100)),
                listOf(same, last).map(::storedSplit),
                "without applyToLater only the named period changes",
            )
        }
    }

    @Test
    fun `a split the period already holds is a 204 that writes and audits nothing, in any order`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("splitnoop", teams = true)
        val t = w.requireTeams()
        withPools(2) { (a, b) ->
            val id = TestPlan.capacityPeriod(t.teamId, "2027-02-01", 10.0)
            val next = TestPlan.capacityPeriod(t.teamId, "2027-03-01", 10.0)
            seedSplit(id, mapOf(a to 50, b to 50))
            seedSplit(next, mapOf(a to 50, b to 50))
            val stamps = listOf(id, next).map(::periodUpdatedAt)
            withAuditCapture { capture ->
                assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(id, shares(b to 50, a to 50)).status)
                assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(id, shares(a to 50, b to 50), applyToLater = true).status)
                assertEquals(stamps, listOf(id, next).map(::periodUpdatedAt), "nothing was written")
                assertTrue(capture.events.none { it.message == "team.capacity_split_changed" }, "nothing was audited")
            }
        }
    }

    @Test
    fun `a wrong split is 400 and writes nothing, not even for later periods - and a pool the split names is in use`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("splitbad", teams = true)
            val t = w.requireTeams()
            withPools(2) { (a, b) ->
                val gone = TestPools.seed()
                TestPools.remove(gone)
                val default = TestPools.defaultId()
                val id = TestPlan.capacityPeriod(t.teamId, "2027-02-01", 10.0)
                val next = TestPlan.capacityPeriod(t.teamId, "2027-03-01", 10.0)
                val bad = listOf(
                    emptyList<Pair<UInt, Int>>() to "The pool percents must add up to 100",
                    listOf(a to 99) to "The pool percents must add up to 100",
                    listOf(a to 60, b to 41) to "The pool percents must add up to 100",
                    listOf(a to 101) to "Each pool's percent must be a whole number from 1 to 100",
                    listOf(a to 0, b to 100) to "Each pool's percent must be a whole number from 1 to 100",
                    listOf(a to 50, a to 50) to "pools names a pool twice",
                    listOf(999999u to 100) to "Unknown or deleted pool ids: 999999",
                    listOf(a to 50, gone to 50) to "Unknown or deleted pool ids: $gone",
                )
                for ((split, detail) in bad) {
                    val response = t.manager.client.putSplit(id, shares(*split.toTypedArray()), applyToLater = true)
                    assertEquals(HttpStatusCode.BadRequest, response.status, "$split")
                    assertEquals(detail, response.body<ProblemDetail>().detail, "$split")
                }
                assertEquals(listOf(mapOf(default to 100), mapOf(default to 100)), listOf(id, next).map(::storedSplit))
                val raw = t.manager.client.put(path(id)) {
                    contentType(ContentType.Application.Json)
                    setBody("""{"pools":[{"poolId":$a,"percent":2.5}]}""")
                }
                assertEquals(HttpStatusCode.BadRequest, raw.status, "a fractional percent")

                // The written split is what the registry reads: a positive share makes the pool in use, a zeroed one frees it.
                assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(id, shares(default to 50, a to 50)).status)
                assertEquals(HttpStatusCode.Conflict, w.admin.client.delete("/api/v1/capacity-pools/$a").status, "a share keeps the pool")
                assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(id, shares(default to 100)).status)
                assertEquals(HttpStatusCode.NoContent, w.admin.client.delete("/api/v1/capacity-pools/$a").status, "no share, deletable")
            }
        }

    @Test
    fun `applyToLater skips a soft-deleted later period`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("splitdel", teams = true)
        val t = w.requireTeams()
        withPools(1) { (a) ->
            val default = TestPools.defaultId()
            val from = TestPlan.capacityPeriod(t.teamId, "2027-02-01", 10.0)
            val deleted = TestPlan.capacityPeriod(t.teamId, "2027-03-01", 10.0)
            val last = TestPlan.capacityPeriod(t.teamId, "2027-04-05", 10.0)
            assertEquals(HttpStatusCode.NoContent, t.manager.client.delete("/api/v1/capacity-periods/$deleted").status)
            withAuditCapture { capture ->
                assertEquals(HttpStatusCode.NoContent, t.manager.client.putSplit(from, shares(a to 100), applyToLater = true).status)
                val stored = listOf(from, deleted, last).map(::storedSplit)
                assertEquals(listOf(mapOf(a to 100), mapOf(default to 100), mapOf(a to 100)), stored)
                val changed = capture.events.filter { it.message == "team.capacity_split_changed" }
                assertEquals(2, changed.size)
                assertTrue(changed.none { it.hasKeyValue("periodId", deleted.toLong()) }, "the deleted period is not written or audited")
            }
        }
    }
}
