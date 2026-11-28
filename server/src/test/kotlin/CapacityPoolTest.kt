package ch.nokillswit

import ch.nokillswit.authz.ConflictException
import ch.nokillswit.planning.MilestoneService
import ch.nokillswit.planning.ProjectService
import ch.nokillswit.planning.capacityPoolPlanUsage
import ch.nokillswit.planning.effectivePool
import ch.nokillswit.plugins.ProblemDetail
import ch.nokillswit.teams.CAPACITY_POOL_DEFAULT_PROBLEM
import ch.nokillswit.teams.CAPACITY_POOL_IN_USE_PROBLEM
import ch.nokillswit.teams.CAPACITY_POOL_LIMIT_PROBLEM
import ch.nokillswit.teams.CapacityPoolCreateRequest
import ch.nokillswit.teams.CapacityPoolList
import ch.nokillswit.teams.CapacityPoolResponse
import ch.nokillswit.teams.CapacityPoolUpdateRequest
import ch.nokillswit.teams.MAX_ACTIVE_CAPACITY_POOLS
import ch.nokillswit.teams.positiveShare
import ch.nokillswit.teams.requireActivePools
import ch.nokillswit.users.UserRole
import io.ktor.client.call.body
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction
import org.jetbrains.exposed.v1.r2dbc.update
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The capacity pool registry (V36): reads for any authenticated user, ADMIN-only writes with the guard before the body and the id lookup,
 * soft delete with a freed name, the default pool and its move, the cap of twenty, the delete's two 409s (the default, a pool in use) and
 * the lock protocol of `CapacityPoolService` (a write that names a pool against a delete, both ways). The registry is GLOBAL shared state
 * holding the seeded default "General": every test mints UNIQUE names, removes what it adds and restores the default it moved.
 */
class CapacityPoolTest {
    private val base = "/api/v1/capacity-pools"

    @Test
    fun `unauthenticated requests are 401`() = testApplication {
        usePostgresTestcontainer()
        val client = jsonClient()
        assertEquals(HttpStatusCode.Unauthorized, client.get(base).status)
        assertEquals(HttpStatusCode.Unauthorized, client.get("$base/1").status)
        assertEquals(HttpStatusCode.Unauthorized, client.post(base).status)
        assertEquals(HttpStatusCode.Unauthorized, client.put("$base/1").status)
        assertEquals(HttpStatusCode.Unauthorized, client.put("$base/1/default").status)
        assertEquals(HttpStatusCode.Unauthorized, client.delete("$base/1").status)
    }

    @Test
    fun `any authenticated user reads the registry by name and the seeded General is its one default`() = testApplication {
        usePostgresTestcontainer()
        val reader = seededClient("pool-reader", UserRole.USER)
        val zeta = TestPools.seed(TestPools.name("Zeta"))
        val alpha = TestPools.seed(TestPools.name("alpha"))
        try {
            val list = reader.get(base).body<CapacityPoolList>()
            val ours = list.items.filter { it.id == zeta || it.id == alpha }
            assertEquals(listOf(alpha, zeta), ours.map { it.id }, "by name, case-insensitively: alpha before Zeta")
            val expectedOrder = list.items.sortedWith(compareBy({ it.name.lowercase() }, { it.id }))
            assertEquals(expectedOrder, list.items, "ordered over the whole registry")
            assertEquals(1, list.items.count { it.isDefault }, "exactly one default")
            assertEquals(TestPools.defaultId(), list.items.single { it.isDefault }.id)
            assertTrue(list.items.any { it.name == "General" && it.isDefault })
            val one = reader.get("$base/$alpha").body<CapacityPoolResponse>()
            assertEquals(ours.first(), one)
            assertFalse(one.isDefault)
            assertEquals(HttpStatusCode.NotFound, reader.get("$base/999999").status)
        } finally {
            TestPools.remove(zeta)
            TestPools.remove(alpha)
        }
        assertEquals(HttpStatusCode.NotFound, reader.get("$base/$alpha").status, "a deleted pool reads as missing")
    }

    @Test
    fun `non-admin writes are uniformly 403, before the body and before the id lookup`() = testApplication {
        usePostgresTestcontainer()
        val plain = seededClient("pool-plain", UserRole.USER)
        val existing = TestPools.seed()
        try {
            assertEquals(HttpStatusCode.Forbidden, plain.postJson(base, CapacityPoolCreateRequest(TestPools.name("x"))).status)
            assertEquals(HttpStatusCode.Forbidden, plain.postJson(base, CapacityPoolCreateRequest("")).status, "403 wins over the 400")
            val malformed = plain.post(base) {
                contentType(ContentType.Application.Json)
                setBody("{ not json")
            }
            assertEquals(HttpStatusCode.Forbidden, malformed.status)
            assertEquals(HttpStatusCode.Forbidden, plain.putJson("$base/$existing", CapacityPoolUpdateRequest("Renamed")).status)
            val unknown = plain.putJson("$base/999999", CapacityPoolUpdateRequest(""))
            assertEquals(HttpStatusCode.Forbidden, unknown.status, "403 over 400 and 404")
            assertEquals(HttpStatusCode.Forbidden, plain.put("$base/$existing/default").status)
            assertEquals(HttpStatusCode.Forbidden, plain.put("$base/999999/default").status)
            assertEquals(HttpStatusCode.Forbidden, plain.delete("$base/$existing").status)
            assertEquals(HttpStatusCode.Forbidden, plain.delete("$base/999999").status)
            assertTrue(TestPools.service.read(existing) != null, "nothing was deleted")
            assertEquals(TestPools.defaultId(), TestPools.service.list().items.single { it.isDefault }.id, "nothing moved the default")
        } finally {
            TestPools.remove(existing)
        }
    }

    @Test
    fun `admin CRUD round-trips - create, read, list, rename, delete`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("pool-crud", UserRole.ADMIN)
        val poolName = TestPools.name("Maintenance")

        val create = admin.postJson(base, CapacityPoolCreateRequest(name = "  $poolName  ", description = "  Keeping the lights on  "))
        assertEquals(HttpStatusCode.Created, create.status)
        val created = create.body<CapacityPoolResponse>()
        try {
            assertEquals("$base/${created.id}", create.headers["Location"])
            assertEquals(poolName, created.name, "the sanitizer trims")
            assertEquals("Keeping the lights on", created.description)
            assertFalse(created.isDefault, "a created pool is never the default")
            assertEquals(created, admin.get("$base/${created.id}").body<CapacityPoolResponse>())
            assertTrue(admin.get(base).body<CapacityPoolList>().items.any { it == created })

            val renamed = TestPools.name("Run")
            assertEquals(HttpStatusCode.NoContent, admin.putJson("$base/${created.id}", CapacityPoolUpdateRequest(renamed, null)).status)
            val after = admin.get("$base/${created.id}").body<CapacityPoolResponse>()
            assertEquals(renamed, after.name)
            assertNull(after.description, "PUT is a full replace: an omitted description clears")
            assertFalse(after.isDefault, "a rename never moves the default flag")
            assertTrue(after.updatedAt >= created.updatedAt)
            assertEquals(created.createdAt, after.createdAt)

            assertEquals(HttpStatusCode.NoContent, admin.delete("$base/${created.id}").status)
            assertEquals(HttpStatusCode.NotFound, admin.get("$base/${created.id}").status)
            assertEquals(HttpStatusCode.NotFound, admin.delete("$base/${created.id}").status, "a second delete")
            assertTrue(
                TestPlan.scalar("SELECT marked_as_deleted FROM capacity_pools WHERE id = ${created.id}") { it.getBoolean(1) },
                "delete soft-deletes",
            )
        } finally {
            TestPools.remove(created.id)
        }
    }

    @Test
    fun `a PUT that changes nothing writes nothing and audits nothing`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("pool-noop", UserRole.ADMIN)
        val created = admin.postJson(base, CapacityPoolCreateRequest(TestPools.name("same"), "Same text")).body<CapacityPoolResponse>()
        try {
            withAuditCapture { capture ->
                val same = CapacityPoolUpdateRequest("  ${created.name}  ", "Same text")
                assertEquals(HttpStatusCode.NoContent, admin.putJson("$base/${created.id}", same).status)
                assertEquals(created, admin.get("$base/${created.id}").body<CapacityPoolResponse>(), "updatedAt did not move")
                val changed = admin.putJson("$base/${created.id}", CapacityPoolUpdateRequest(created.name, "Other text"))
                assertEquals(HttpStatusCode.NoContent, changed.status)
                capture.awaitEvent { it.message == "capacity_pool.updated" && it.hasKeyValue("poolId", created.id.toLong()) }
                assertEquals(
                    1,
                    capture.events.count { it.message == "capacity_pool.updated" && it.hasKeyValue("poolId", created.id.toLong()) },
                    "only the real change audited",
                )
            }
        } finally {
            TestPools.remove(created.id)
        }
    }

    @Test
    fun `invalid payloads are 400 and unknown ids 404`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("pool-bad", UserRole.ADMIN)
        val cases = listOf(
            CapacityPoolCreateRequest(name = "   "),
            CapacityPoolCreateRequest(name = "x".repeat(101)),
            CapacityPoolCreateRequest(name = TestPools.name("ok"), description = "d".repeat(501)),
            CapacityPoolCreateRequest(name = "tab\tcontrol"),
            CapacityPoolCreateRequest(name = "​"),
        )
        for (case in cases) {
            assertEquals(HttpStatusCode.BadRequest, admin.postJson(base, case).status, "expected 400 for $case")
        }
        assertEquals(HttpStatusCode.BadRequest, admin.putJson("$base/999999", CapacityPoolUpdateRequest(name = "")).status)
        assertEquals(HttpStatusCode.NotFound, admin.putJson("$base/999999", CapacityPoolUpdateRequest(TestPools.name("nf"))).status)
        assertEquals(HttpStatusCode.NotFound, admin.put("$base/999999/default").status)
        assertEquals(HttpStatusCode.NotFound, admin.delete("$base/999999").status)
        assertEquals(HttpStatusCode.BadRequest, admin.get("$base/-1").status, "a negative id is a 400")
        assertEquals(HttpStatusCode.BadRequest, admin.put("$base/-1/default").status)
    }

    @Test
    fun `an active name clash is 409 with its own problem type, case-insensitively, and a deleted pool frees its name`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("pool-dup", UserRole.ADMIN)
        val n = TestPools.name("Dup")
        val first = admin.postJson(base, CapacityPoolCreateRequest(n)).body<CapacityPoolResponse>()
        val other = admin.postJson(base, CapacityPoolCreateRequest(TestPools.name("other"))).body<CapacityPoolResponse>()
        var second: CapacityPoolResponse? = null
        try {
            val clash = admin.postJson(base, CapacityPoolCreateRequest(n.uppercase()))
            assertEquals(HttpStatusCode.Conflict, clash.status)
            val problem = clash.body<ProblemDetail>()
            assertEquals("urn:astrolabe:problem:capacity-pool-name-taken", problem.type)
            assertContains(problem.detail!!, "A capacity pool with this name already exists", message = "the SPA reads this")
            val renameClash = admin.putJson("$base/${other.id}", CapacityPoolUpdateRequest(n.lowercase()))
            assertEquals(HttpStatusCode.Conflict, renameClash.status)
            assertEquals("urn:astrolabe:problem:capacity-pool-name-taken", renameClash.body<ProblemDetail>().type)
            assertEquals(
                HttpStatusCode.Conflict,
                admin.postJson(base, CapacityPoolCreateRequest("general")).status,
                "the seeded default holds its name too",
            )
            assertEquals(HttpStatusCode.NoContent, admin.putJson("$base/${first.id}", CapacityPoolUpdateRequest(n)).status, "own name")
            assertEquals(HttpStatusCode.NoContent, admin.delete("$base/${first.id}").status)
            val again = admin.postJson(base, CapacityPoolCreateRequest(n))
            assertEquals(HttpStatusCode.Created, again.status)
            second = again.body<CapacityPoolResponse>()
            assertTrue(second.id != first.id)
        } finally {
            listOf(first.id, other.id, second?.id).filterNotNull().forEach(TestPools::remove)
        }
    }

    @Test
    fun `the default moves in one step, idempotently, and the new default is protected`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("pool-default", UserRole.ADMIN)
        val original = TestPools.defaultId()
        val target = TestPools.seed()
        try {
            assertEquals(HttpStatusCode.NoContent, admin.put("$base/$target/default").status)
            var list = admin.get(base).body<CapacityPoolList>().items
            assertEquals(listOf(target), list.filter { it.isDefault }.map { it.id }, "exactly one default, the new one")
            assertEquals(target, TestPools.defaultId())

            val updatedAt = list.single { it.id == target }.updatedAt
            assertEquals(HttpStatusCode.NoContent, admin.put("$base/$target/default").status, "idempotent")
            list = admin.get(base).body<CapacityPoolList>().items
            assertEquals(updatedAt, list.single { it.id == target }.updatedAt, "a no-op writes nothing")
            assertFalse(list.single { it.id == original }.isDefault, "the old default is an ordinary pool now")
            assertEquals(HttpStatusCode.Conflict, admin.delete("$base/$target").status, "the new default cannot be deleted")

            // Back to General: the target is ordinary again, deletable, and a deleted pool cannot become the default.
            assertEquals(HttpStatusCode.NoContent, admin.put("$base/$original/default").status)
            assertEquals(HttpStatusCode.NoContent, admin.delete("$base/$target").status)
            assertEquals(HttpStatusCode.NotFound, admin.put("$base/$target/default").status)
        } finally {
            // Put General back whatever happened (the registry is shared).
            admin.put("$base/$original/default")
            TestPools.remove(target)
        }
        assertEquals(original, TestPools.defaultId())
    }

    @Test
    fun `the default pool cannot be deleted and nothing changes`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("pool-del-default", UserRole.ADMIN)
        val default = TestPools.defaultId()
        val refused = admin.delete("$base/$default")
        assertEquals(HttpStatusCode.Conflict, refused.status)
        assertEquals(CAPACITY_POOL_DEFAULT_PROBLEM, refused.body<ProblemDetail>().type)
        assertEquals(HttpStatusCode.OK, admin.get("$base/$default").status)
        assertEquals(default, TestPools.defaultId())
    }

    /** A project, a milestone and a capacity period of one throwaway chain, each still on the default pool. */
    private class Chain(val projectId: UInt, val milestoneId: UInt, val periodId: UInt)

    private suspend fun chain(): Chain {
        val owner = TestPeople.seed(planName("pool-owner"))
        val project = TestPlan.project(TestPlan.program(TestPlan.workStream(owner), owner), owner)
        val team = TestTeams.seed(planName("pool-team"))
        return Chain(project, TestPlan.milestone(project, team), TestPlan.capacityPeriod(team, "2031-01-05", 10.0))
    }

    private fun sql(statement: String) = jbSql(statement)

    /** Puts the chain's rows back on the default pool (the shared fork must not keep an active row on a deleted pool). */
    private fun release(c: Chain) {
        sql("UPDATE projects SET pool_id = ${TestPools.defaultId()} WHERE id = ${c.projectId}")
        sql("UPDATE milestones SET pool_id = NULL WHERE id = ${c.milestoneId}")
        sql("UPDATE team_capacity_periods SET pool_split = default_capacity_split() WHERE id = ${c.periodId}")
    }

    /** The plan's usage of [pool], read in a transaction of its own (the function runs inside the caller's). */
    private suspend fun usage(pool: UInt) = suspendTransaction(sharedDatabaseForTests()) { capacityPoolPlanUsage(pool) }

    @Test
    fun `a pool an active project, milestone override or period names cannot be deleted, and the detail counts them`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("pool-inuse", UserRole.ADMIN)
        val pool = TestPools.seed()
        val general = TestPools.defaultId()
        val c = chain()
        try {
            sql("UPDATE projects SET pool_id = $pool WHERE id = ${c.projectId}")
            assertEquals(1, usage(pool).projects)
            val byProject = admin.delete("$base/$pool")
            assertEquals(HttpStatusCode.Conflict, byProject.status)
            val problem = byProject.body<ProblemDetail>()
            assertEquals(CAPACITY_POOL_IN_USE_PROBLEM, problem.type)
            assertContains(problem.detail!!, "1 project(s), 0 milestone override(s) and 0 capacity period(s)")

            sql("UPDATE milestones SET pool_id = $pool WHERE id = ${c.milestoneId}")
            sql("UPDATE team_capacity_periods SET pool_split = '{\"$general\": 60, \"$pool\": 40}' WHERE id = ${c.periodId}")
            val all = admin.delete("$base/$pool").body<ProblemDetail>()
            assertContains(all.detail!!, "1 project(s), 1 milestone override(s) and 1 capacity period(s)")

            // A zero share is no share (an absent key is 0 %), and what is deleted does not count.
            sql("UPDATE team_capacity_periods SET pool_split = '{\"$general\": 100}' WHERE id = ${c.periodId}")
            sql("UPDATE milestones SET marked_as_deleted = TRUE WHERE id = ${c.milestoneId}")
            val stillProject = admin.delete("$base/$pool").body<ProblemDetail>()
            assertContains(stillProject.detail!!, "1 project(s), 0 milestone override(s) and 0 capacity period(s)")
            sql("UPDATE team_capacity_periods SET pool_split = '{\"$general\": 60, \"$pool\": 40}' WHERE id = ${c.periodId}")
            sql("UPDATE team_capacity_periods SET marked_as_deleted = TRUE WHERE id = ${c.periodId}")
            sql("UPDATE projects SET marked_as_deleted = TRUE WHERE id = ${c.projectId}")
            assertEquals(0, usage(pool).projects, "a deleted project does not count")

            assertEquals(HttpStatusCode.NoContent, admin.delete("$base/$pool").status, "nothing active names it any more")
        } finally {
            release(c)
            TestPools.remove(pool)
        }
    }

    @Test
    fun `mutations audit and a refused mutation does not`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("pool-audit", UserRole.ADMIN)
        val original = TestPools.defaultId()
        withAuditCapture { capture ->
            val created = admin.postJson(base, CapacityPoolCreateRequest(TestPools.name("audited"))).body<CapacityPoolResponse>()
            try {
                val event = capture.awaitEvent { it.message == "capacity_pool.created" && it.hasKeyValue("poolId", created.id.toLong()) }
                assertTrue(event!!.hasKeyValue("name", created.name))

                admin.putJson("$base/${created.id}", CapacityPoolUpdateRequest(TestPools.name("renamed")))
                assertNotNull(capture.awaitEvent { it.message == "capacity_pool.updated" && it.hasKeyValue("poolId", created.id.toLong()) })

                admin.put("$base/${created.id}/default")
                val moved = capture.awaitEvent {
                    it.message == "capacity_pool.default_changed" && it.hasKeyValue("poolTo", created.id.toLong())
                }
                assertTrue(moved!!.hasKeyValue("poolFrom", original.toLong()))
                admin.put("$base/${created.id}/default") // a no-op leaves no trail
                admin.put("$base/$original/default")
                capture.awaitEvent { it.message == "capacity_pool.default_changed" && it.hasKeyValue("poolTo", original.toLong()) }
                assertEquals(
                    2,
                    capture.events.count {
                        it.message == "capacity_pool.default_changed" &&
                            (it.hasKeyValue("poolTo", created.id.toLong()) || it.hasKeyValue("poolFrom", created.id.toLong()))
                    },
                    "the no-op did not audit",
                )

                val before = capture.events.count { it.message == "capacity_pool.created" }
                assertEquals(HttpStatusCode.BadRequest, admin.postJson(base, CapacityPoolCreateRequest("")).status)
                assertEquals(HttpStatusCode.Conflict, admin.delete("$base/$original").status)
                assertEquals(before, capture.events.count { it.message == "capacity_pool.created" }, "a failed create must not audit")
                assertTrue(capture.events.none { it.message == "capacity_pool.deleted" && it.hasKeyValue("poolId", original.toLong()) })

                admin.delete("$base/${created.id}")
                assertNotNull(capture.awaitEvent { it.message == "capacity_pool.deleted" && it.hasKeyValue("poolId", created.id.toLong()) })
            } finally {
                admin.put("$base/$original/default")
                TestPools.remove(created.id)
            }
        }
    }

    @Test
    fun `the 21st active pool is 409 at the cap and a freed place can be taken`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("pool-cap", UserRole.ADMIN)
        val seeded = mutableListOf<UInt>()
        try {
            repeat((MAX_ACTIVE_CAPACITY_POOLS - TestPools.activeCount()).coerceAtLeast(0)) { seeded += TestPools.seed() }
            assertEquals(MAX_ACTIVE_CAPACITY_POOLS, TestPools.activeCount())
            val refused = admin.postJson(base, CapacityPoolCreateRequest(TestPools.name("one-too-many")))
            assertEquals(HttpStatusCode.Conflict, refused.status)
            assertEquals(CAPACITY_POOL_LIMIT_PROBLEM, refused.body<ProblemDetail>().type)
            assertEquals(MAX_ACTIVE_CAPACITY_POOLS, TestPools.activeCount(), "nothing was written")
            assertEquals(MAX_ACTIVE_CAPACITY_POOLS, admin.get(base).body<CapacityPoolList>().items.size)

            assertEquals(HttpStatusCode.NoContent, admin.delete("$base/${seeded.first()}").status)
            val taken = admin.postJson(base, CapacityPoolCreateRequest(TestPools.name("freed-place")))
            assertEquals(HttpStatusCode.Created, taken.status)
            seeded += taken.body<CapacityPoolResponse>().id
        } finally {
            seeded.forEach(TestPools::remove)
        }
    }

    @Test
    fun `two creates racing for the last place leave exactly one winner`() = runBlocking<Unit> {
        PostgresTestSupport.ensureMigrated()
        val seeded = mutableListOf<UInt>()
        try {
            repeat((MAX_ACTIVE_CAPACITY_POOLS - 1 - TestPools.activeCount()).coerceAtLeast(0)) { seeded += TestPools.seed() }
            assertEquals(MAX_ACTIVE_CAPACITY_POOLS - 1, TestPools.activeCount())
            // Both creates are held at the registry's row locks (a raw session holds them), so they truly contend for the last place.
            val outcomes = PostgresTestSupport.connect().use { raw ->
                raw.autoCommit = false
                try {
                    raw.createStatement().use {
                        it.executeQuery("SELECT id FROM capacity_pools WHERE NOT marked_as_deleted ORDER BY id FOR NO KEY UPDATE").close()
                    }
                    coroutineScope {
                        val pending = List(2) { i ->
                            async { runCatching { TestPools.service.create(CapacityPoolCreateRequest(TestPools.name("race$i"))) } }
                        }
                        awaitLockWait("capacity_pools", 2)
                        assertFalse(pending.any { it.isCompleted }, "both creates wait at the registry lock")
                        raw.commit()
                        pending.map { it.await() }
                    }
                } finally {
                    raw.rollback()
                }
            }
            val winners = outcomes.mapNotNull { it.getOrNull() }
            seeded += winners.map { it.id }
            assertEquals(1, winners.size, "one place, one winner")
            val loser = outcomes.single { it.isFailure }.exceptionOrNull()
            assertTrue(
                loser is ConflictException && loser.problemType == CAPACITY_POOL_LIMIT_PROBLEM,
                "the other one is refused at the cap: $loser",
            )
            assertEquals(MAX_ACTIVE_CAPACITY_POOLS, TestPools.activeCount())
        } finally {
            seeded.forEach(TestPools::remove)
        }
    }

    @Test
    fun `a write that names a pool beats a delete in flight - the delete waits, counts it and is refused`() = runBlocking<Unit> {
        PostgresTestSupport.ensureMigrated()
        val pool = TestPools.seed()
        val c = chain()
        val holding = CompletableDeferred<Unit>()
        val hold = CompletableDeferred<Unit>()
        try {
            coroutineScope {
                // The writer: names the pool (requireActivePools, FOR SHARE), then puts a project on it, and holds the transaction open.
                val writer = async {
                    suspendTransaction(sharedDatabaseForTests()) {
                        requireActivePools(listOf(pool))
                        val projects = ProjectService.Projects
                        projects.update({ projects.id eq c.projectId }) { it[poolId] = pool }
                        holding.complete(Unit)
                        hold.await()
                    }
                }
                holding.await()
                val deleter = async { runCatching { TestPools.service.delete(pool) } }
                awaitLockWait("capacity_pools")
                assertFalse(deleter.isCompleted, "the delete is held at the pool rows' lock")
                hold.complete(Unit)
                writer.await()
                val refusal = deleter.await().exceptionOrNull()
                assertTrue(
                    refusal is ConflictException && refusal.problemType == CAPACITY_POOL_IN_USE_PROBLEM,
                    "counted after the commit: $refusal",
                )
            }
            assertEquals(1, usage(pool).projects)
            assertNotNull(TestPools.service.read(pool), "the pool is still active")
        } finally {
            hold.complete(Unit)
            release(c)
            TestPools.remove(pool)
        }
    }

    @Test
    fun `a delete in flight beats a write that names the pool - the write waits and is refused 400`() = runBlocking<Unit> {
        PostgresTestSupport.ensureMigrated()
        val pool = TestPools.seed()
        val later = TestPools.seed() // a higher id: the delete locks it after `pool`, so a session holding it parks the delete in flight
        PostgresTestSupport.connect().use { raw ->
            raw.autoCommit = false
            try {
                raw.createStatement().use { it.executeQuery("SELECT id FROM capacity_pools WHERE id = $later FOR SHARE").close() }
                val refusal = coroutineScope {
                    // The real delete: it locks every active pool ascending, holds `pool`, and waits for `later`.
                    val deleter = async { TestPools.service.delete(pool) }
                    awaitLockWait("capacity_pools")
                    val naming = async {
                        runCatching { suspendTransaction(sharedDatabaseForTests()) { requireActivePools(listOf(pool)) } }
                    }
                    awaitLockWait("capacity_pools", 2)
                    assertFalse(deleter.isCompleted || naming.isCompleted, "the delete and the write are both held")
                    raw.commit()
                    assertEquals(1, deleter.await(), "the unused pool is deleted")
                    naming.await().exceptionOrNull()
                }
                assertTrue(refusal is BadRequestException, "the pool reads deleted once the delete committed: $refusal")
                assertContains(refusal.message.orEmpty(), "Unknown or deleted pool ids: $pool")
            } finally {
                raw.rollback()
                TestPools.remove(pool)
                TestPools.remove(later)
            }
        }
    }

    @Test
    fun `requireActivePools accepts active pools, lists every unknown or deleted id and ignores an empty set`() = runBlocking<Unit> {
        PostgresTestSupport.ensureMigrated()
        val live = TestPools.seed()
        val gone = TestPools.seed()
        TestPools.remove(gone)
        val db = sharedDatabaseForTests()
        try {
            suspendTransaction(db) { requireActivePools(emptyList()) }
            suspendTransaction(db) { requireActivePools(listOf(live, TestPools.defaultId(), live)) }
            val failure = assertFailsWith<BadRequestException> {
                suspendTransaction(db) { requireActivePools(listOf(live, gone, 2_000_000_000u)) }
            }
            assertEquals("Unknown or deleted pool ids: $gone, 2000000000", failure.message)
        } finally {
            TestPools.remove(live)
        }
    }

    @Test
    fun `the plan's usage counts active projects and milestone overrides only`() = runBlocking<Unit> {
        PostgresTestSupport.ensureMigrated()
        val pool = TestPools.seed()
        val c = chain()
        try {
            assertEquals(0, usage(pool).projects)
            assertEquals(0, usage(pool).milestones)
            sql("UPDATE projects SET pool_id = $pool WHERE id = ${c.projectId}")
            sql("UPDATE milestones SET pool_id = $pool WHERE id = ${c.milestoneId}")
            assertEquals(1, usage(pool).projects)
            assertEquals(1, usage(pool).milestones)
            sql("UPDATE milestones SET marked_as_deleted = TRUE WHERE id = ${c.milestoneId}")
            assertEquals(0, usage(pool).milestones, "a deleted override does not count")
            // The usage reads the Exposed columns the existing code compiles against.
            assertEquals("pool_id", MilestoneService.Milestones.poolId.name)
        } finally {
            release(c)
            TestPools.remove(pool)
        }
    }

    @Test
    fun `the effective pool is the milestone's own override, else its project's, and an override equal to the project's stays as given`() {
        assertEquals(3u, effectivePool(null, 3u))
        assertEquals(5u, effectivePool(5u, 3u))
        assertEquals(3u, effectivePool(3u, 3u))
    }

    @Test
    fun `a positive share is a stored share above zero, an absent key is none`() {
        assertTrue(positiveShare("""{"1": 100}""", "1"))
        assertTrue(positiveShare("""{"1": 60, "22": 40}""", "22"))
        assertFalse(positiveShare("""{"1": 60, "22": 40}""", "2"), "keys match whole, not by prefix")
        assertFalse(positiveShare("""{"1": 100}""", "7"))
        assertFalse(positiveShare("""{"1": 0}""", "1"))
        assertFalse(positiveShare("[]", "1"))
    }
}
