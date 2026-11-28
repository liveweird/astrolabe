package ch.nokillswit

import ch.nokillswit.authz.ConflictException
import ch.nokillswit.teams.CAPACITY_POOL_IN_USE_PROBLEM
import ch.nokillswit.teams.CapacityImportCreate
import ch.nokillswit.teams.CapacityImportWrites
import ch.nokillswit.teams.CapacityPeriodValues
import ch.nokillswit.teams.CapacityWriteListener
import ch.nokillswit.teams.CapacityWriteListeners
import ch.nokillswit.teams.CapacityWriteTrail
import ch.nokillswit.teams.TeamCapacityService
import ch.nokillswit.teams.requireActivePools
import io.ktor.server.plugins.BadRequestException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction
import java.math.BigDecimal
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The DEFAULT pool is taken under its row lock, never from the SQL `DEFAULT` (`CapacityPoolService.requireActivePools`, `capacity-pools.md`
 * "The registry"): the SQL default takes only the foreign key's `KEY SHARE`, which the registry's `NO KEY UPDATE` does not conflict with,
 * and a split has no foreign key at all, so a move of the default plus a delete could count 0 and let a write commit on a deleted pool.
 * The writers that create a project or a period (the service's create, the Flow import's apply) hold the default's row `FOR SHARE` to
 * their commit: the race below holds one in its `settle` hook, after its insert, and a move of the default followed by a delete must wait.
 */
class CapacityPoolDefaultPathTest {
    private class HoldInSettle(val holding: CompletableDeferred<Unit>, val release: CompletableDeferred<Unit>) : CapacityWriteListener {
        override suspend fun lockBeforeTeam(teamId: UInt): List<UInt> = emptyList()

        override suspend fun settle(teamId: UInt, locked: List<UInt>, trail: CapacityWriteTrail) {
            holding.complete(Unit)
            release.await()
        }
    }

    private fun splitOf(periodId: UInt): String =
        TestPlan.scalar("SELECT pool_split::text FROM team_capacity_periods WHERE id = $periodId") { it.getString(1) }

    /** Runs [write] on a team while pool X is the default, held open after its insert, against a move of the default plus a delete of X. */
    private fun raceWithMoveAndDelete(write: suspend (TeamCapacityService, UInt) -> UInt) = runBlocking<Unit> {
        PostgresTestSupport.ensureMigrated()
        val original = TestPools.defaultId()
        val x = TestPools.seed()
        val holding = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        try {
            TestPools.withDefault(x) {
                val listeners = CapacityWriteListeners().also { it.register(HoldInSettle(holding, release)) }
                val capacity = TeamCapacityService(sharedDatabaseForTests(), listeners)
                val team = TestTeams.seed(planName("pool-default-team"))
                coroutineScope {
                    val writer = async { write(capacity, team) }
                    holding.await()
                    val mover = async { runCatching { TestPools.service.makeDefault(original).also { TestPools.service.delete(x) } } }
                    awaitLockWait("capacity_pools")
                    assertFalse(mover.isCompleted, "the move waits for the writer that holds the default's row")
                    release.complete(Unit)
                    val periodId = writer.await()
                    val refusal = mover.await().exceptionOrNull()
                    assertTrue(
                        refusal is ConflictException && refusal.problemType == CAPACITY_POOL_IN_USE_PROBLEM,
                        "the delete counts the committed period: $refusal",
                    )
                    assertEquals("""{"$x": 100}""", splitOf(periodId), "the split names the default that was locked")
                }
            }
        } finally {
            release.complete(Unit)
            TestPools.remove(x)
        }
    }

    @Test
    fun `a period created on the default holds its row until it commits, so a move and a delete wait and are refused`() =
        raceWithMoveAndDelete { capacity, team ->
            capacity.create(team, CapacityPeriodValues(LocalDate.parse("2051-01-05"), BigDecimal("10.00"), null)) { }
        }

    @Test
    fun `a Flow import's created period holds the default's row the same way`() = raceWithMoveAndDelete { capacity, team ->
        val create = CapacityImportCreate(LocalDate.parse("2051-02-02"), BigDecimal("6.00"), 8, "Sprint")
        capacity.applyImport(team, { }) { CapacityImportWrites(listOf(create), emptyList(), emptyList()) to Unit }.created.single().periodId
    }

    @Test
    fun `a project and a period created while another pool is the default land on it`() = runBlocking<Unit> {
        PostgresTestSupport.ensureMigrated()
        val x = TestPools.seed()
        try {
            TestPools.withDefault(x) {
                val owner = TestPeople.seed(planName("pool-default-owner"))
                val project = TestPlan.project(TestPlan.program(TestPlan.workStream(owner), owner), owner)
                assertEquals(x.toInt(), TestPlan.scalar("SELECT pool_id FROM projects WHERE id = $project") { it.getInt(1) })
                val team = TestTeams.seed(planName("pool-default-team"))
                assertEquals("""{"$x": 100}""", splitOf(TestPlan.capacityPeriod(team, "2051-03-02", 10.0)))
            }
        } finally {
            TestPools.remove(x)
        }
    }

    @Test
    fun `requireActivePools locks the named pools and the default in one statement and answers the default`() = runBlocking<Unit> {
        PostgresTestSupport.ensureMigrated()
        val other = TestPools.seed()
        val gone = TestPools.seed()
        TestPools.remove(gone)
        val db = sharedDatabaseForTests()
        try {
            val default = TestPools.defaultId()
            assertNull(suspendTransaction(db) { requireActivePools(listOf(other)) }, "no default asked for, none answered")
            assertEquals(default, suspendTransaction(db) { requireActivePools(emptyList(), includeDefault = true) })
            assertEquals(default, suspendTransaction(db) { requireActivePools(listOf(other, default), includeDefault = true) })
            val failure = assertFailsWith<BadRequestException> {
                suspendTransaction(db) { requireActivePools(listOf(other, gone), includeDefault = true) }
            }
            assertEquals("Unknown or deleted pool ids: $gone", failure.message)
            // The default moved while the rows were being locked is read afresh: the answer is always the ACTIVE default.
            TestPools.withDefault(other) {
                assertEquals(other, suspendTransaction(db) { requireActivePools(listOf(default), includeDefault = true) })
            }
        } finally {
            TestPools.remove(other)
        }
    }
}
