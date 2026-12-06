package ch.nokillswit

import ch.nokillswit.authz.ServiceBusyException
import ch.nokillswit.planning.CrossTeamAcceptRequest
import ch.nokillswit.planning.CrossTeamProposalRequest
import ch.nokillswit.planning.SCHEDULE_BUSY_PROBLEM
import ch.nokillswit.planning.ScheduleKernelGate
import ch.nokillswit.planning.ScheduleKernelGateKey
import ch.nokillswit.planning.TeamScheduleBatchItem
import ch.nokillswit.plugins.ProblemDetail
import io.ktor.client.call.body
import io.ktor.client.statement.HttpResponse
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/**
 * The kernel gate (`planning/ScheduleKernelGate.kt`, `scheduling.md` "The kernel gate"): the cross-team kernel runs on a small
 * dedicated pool behind a few permits and answers `503` + `Retry-After` (`urn:astrolabe:problem:schedule-busy`) when none is free,
 * on the three operations that compute it - the run, the accept's look-again under the plan lock, the proposal save. The first block
 * pins the gate itself (no database); the second the answers over the wire, each by holding every permit. The kernel's own results are
 * `CrossTeamProposalTest` and `CrossTeamAcceptTest`, which run through the gate on every call.
 */
class ScheduleKernelGateTest {

    @Test
    fun `a free permit runs the block on the gate's own thread, not the caller's`() = runBlocking {
        ScheduleKernelGate(1).use { gate ->
            val caller = Thread.currentThread()
            val ran = gate.run { Thread.currentThread() }
            assertTrue(ran !== caller, "the block must leave the caller's thread")
            assertTrue(ran.name.startsWith("schedule-kernel-"), "ran on ${ran.name}")
            assertTrue(ran.isDaemon, "a gate thread never keeps the JVM alive")
            assertEquals(1, gate.slots.availablePermits(), "the permit is back")
        }
    }

    @Test
    fun `with every permit taken a run is refused at once and nothing of it executes, then the next one passes`() = runBlocking {
        ScheduleKernelGate(1).use { gate ->
            val release = CountDownLatch(1)
            val holder = async(Dispatchers.Default) { gate.run { release.await(30, TimeUnit.SECONDS) } }
            awaitUntil("the holder must take the permit") { gate.slots.availablePermits() == 0 }

            var executed = false
            val refusal = assertFailsWith<ServiceBusyException> { gate.run { executed = true } }
            assertEquals(SCHEDULE_BUSY_PROBLEM, refusal.problemType)
            assertTrue(refusal.retryAfterSeconds >= 1, "a client honouring Retry-After: 0 would spin")
            assertTrue(!executed, "a refused block never runs")

            release.countDown()
            holder.await()
            assertEquals(7, gate.run { 7 }, "the permit came back")
        }
    }

    @Test
    fun `the gate allows as many runs at once as it has permits`() = runBlocking {
        ScheduleKernelGate(2).use { gate ->
            val release = CountDownLatch(1)
            val holders = List(2) { async(Dispatchers.Default) { gate.run { release.await(30, TimeUnit.SECONDS) } } }
            awaitUntil("both permits taken, both blocks running") { gate.slots.availablePermits() == 0 }
            assertFailsWith<ServiceBusyException> { gate.run { } }
            release.countDown()
            holders.forEach { it.await() }
            assertEquals(2, gate.slots.availablePermits())
        }
    }

    @Test
    fun `a failing block gives its permit back and its exception through`() = runBlocking {
        ScheduleKernelGate(1).use { gate ->
            assertFailsWith<IllegalStateException> { gate.run { error("kernel bug") } }
            assertEquals(1, gate.slots.availablePermits())
            assertEquals("ok", gate.run { "ok" })
        }
    }

    @Test
    fun `a caller cancelled while its block runs keeps the permit until the block has ended`() = runBlocking {
        ScheduleKernelGate(1).use { gate ->
            val started = CountDownLatch(1)
            val release = CountDownLatch(1)
            val caller = launch(Dispatchers.Default) {
                gate.run {
                    started.countDown()
                    release.await(30, TimeUnit.SECONDS)
                }
            }
            assertTrue(started.await(10, TimeUnit.SECONDS), "the block must start")
            val cancelling = launch { caller.cancelAndJoin() }
            // The block cannot be interrupted, so the permit must stay out while it runs: the pool never has more blocks than permits.
            awaitUntil("the caller is cancelled") { caller.isCancelled }
            assertEquals(0, gate.slots.availablePermits(), "the block is still running, its permit is still taken")
            assertFailsWith<ServiceBusyException> { gate.run { } }
            release.countDown()
            cancelling.join()
            awaitUntil("the permit returns once the block ended") { gate.slots.availablePermits() == 1 }
        }
    }

    @Test
    fun `scheduling kernel maxConcurrent ships as 2 and out of range or malformed fails startup naming the key`() {
        val yaml = checkNotNull(ScheduleKernelGateTest::class.java.classLoader.getResource("application.yaml")).readText()
        assertTrue("""maxConcurrent: "${'$'}SCHEDULING_KERNEL_MAX_CONCURRENT:2"""" in yaml, "the shipped default is 2")
        for (bad in listOf("0", "17", "abc")) {
            testApplication {
                configureApp("scheduling.kernel.maxConcurrent" to bad)
                assertStartupFails("scheduling.kernel.maxConcurrent") { startApplication() }
            }
        }
    }

    // ---- over the wire: every permit taken ------------------------------------------------------------------------------------

    /** Takes every permit of the app's gate for [block] (what a burst of runs does), and gives them back in a `finally`. */
    private suspend fun <T> ApplicationTestBuilder.withEveryPermitTaken(block: suspend () -> T): T {
        val gate = application.attributes[ScheduleKernelGateKey]
        gate.slots.acquire(gate.permits)
        try {
            return block()
        } finally {
            gate.slots.release(gate.permits)
        }
    }

    private suspend fun HttpResponse.assertBusy(path: String) {
        assertEquals(HttpStatusCode.ServiceUnavailable, status)
        assertTrue(headers[HttpHeaders.ContentType]?.startsWith("application/problem+json") == true)
        assertTrue((headers[HttpHeaders.RetryAfter]?.toIntOrNull() ?: 0) >= 1, "Retry-After: ${headers[HttpHeaders.RetryAfter]}")
        val problem = body<ProblemDetail>()
        assertEquals(SCHEDULE_BUSY_PROBLEM, problem.type)
        assertEquals(503, problem.status)
        assertEquals("The schedule computation is busy. Try again in a few seconds.", problem.detail)
        assertEquals(path, problem.instance)
    }

    @Test
    fun `the run answers 503 with Retry-After while every permit is taken, with one warning and no audit line, after its own checks`() =
        testApplication {
            val s = savedWorld("kgrun")
            val client = s.both.client
            val runPath = "/api/v1/schedule-proposals"
            val capture = LogCapture(org.slf4j.Logger.ROOT_LOGGER_NAME)
            try {
                withAuditCapture { audit ->
                    withEveryPermitTaken {
                        client.postJson(runPath, CrossTeamProposalRequest(SAVED_AS_OF, s.pair)).assertBusy(runPath)
                        // The checks that come first still win: an unknown team is the 404, a bad date the 400, busy or not.
                        assertEquals(
                            HttpStatusCode.NotFound,
                            client.postJson(runPath, CrossTeamProposalRequest(SAVED_AS_OF, listOf(s.t1, 999_999u))).status,
                        )
                        assertEquals(
                            HttpStatusCode.BadRequest,
                            client.postJson(runPath, CrossTeamProposalRequest("not-a-date", s.pair)).status,
                        )
                    }
                    assertTrue(audit.events.isEmpty(), "a refusal is no audit event: ${audit.events.map { it.formattedMessage }}")
                }
                assertEquals(
                    1,
                    capture.events.count {
                        it.formattedMessage == "Refused with 503 ($SCHEDULE_BUSY_PROBLEM) while processing POST $runPath"
                    },
                    "one WARN: the method and the path, no exception",
                )
            } finally {
                capture.detach()
            }
            assertEquals(HttpStatusCode.OK, client.postJson(runPath, CrossTeamProposalRequest(SAVED_AS_OF, s.pair)).status, "permits back")
        }

    @Test
    fun `the accept answers 503 only on its look-again path, writes nothing, and passes once a permit is free`() = testApplication {
        val s = savedWorld("kgacc")
        val client = s.both.client
        val run = client.savedRun(s.pair)
        val items = run.teams.flatMap { it.moves }.map { TeamScheduleBatchItem(it.milestoneId, it.to.start, it.to.end) }
        assertTrue(items.isNotEmpty(), "the run has moves")
        val acceptPath = "/api/v1/schedule-proposals/accept"
        fun startDates() = items.map {
            TestPlan.scalar("SELECT start_date::text FROM milestones WHERE id = ${it.milestoneId}") { r -> r.getString(1) }
        }
        val stored = startDates()
        suspend fun accept() = client.postJson(acceptPath, CrossTeamAcceptRequest(run.revision, run.scopeHash, s.pair, items, null))

        TestHolidays.with("2028-08-16") {
            // A holiday changed since the proposal: the accept looks again, which computes, which needs a permit.
            withEveryPermitTaken { accept().assertBusy(acceptPath) }
            assertEquals(stored, startDates(), "a refused accept wrote nothing")
            assertEquals(HttpStatusCode.OK, accept().status, "the permits are back: the same request now passes")
        }
    }

    @Test
    fun `the accept without a changed holiday never needs a permit`() = testApplication {
        val s = savedWorld("kgacc2")
        val client = s.both.client
        val run = client.savedRun(s.pair)
        val items = run.teams.flatMap { it.moves }.map { TeamScheduleBatchItem(it.milestoneId, it.to.start, it.to.end) }
        withEveryPermitTaken {
            val response = client.postJson(
                "/api/v1/schedule-proposals/accept",
                CrossTeamAcceptRequest(run.revision, run.scopeHash, s.pair, items, null),
            )
            assertEquals(HttpStatusCode.OK, response.status, "no look-again, no kernel: the permits are not asked for")
        }
    }

    @Test
    fun `the proposal save answers 503 while every permit is taken, stores nothing, and passes once one is free`() = testApplication {
        val s = savedWorld("kgsave")
        val client = s.both.client
        val run = client.savedRun(s.pair)
        fun storedCount() = TestPlan.scalar("SELECT count(*) FROM saved_schedule_proposals WHERE name = 'Busy save'") { it.getInt(1) }
        withEveryPermitTaken {
            client.saveProposal(run, s.pair, name = "Busy save").assertBusy(SAVED_PATH)
        }
        assertEquals(0, storedCount(), "a refused save stored nothing")
        assertEquals(HttpStatusCode.Created, client.saveProposal(run, s.pair, name = "Busy save").status)
        assertEquals(1, storedCount())
    }
}
