package ch.nokillswit

import ch.nokillswit.infra.db.PoolStatsKey
import ch.nokillswit.infra.db.R2dbcDatabaseKey
import ch.nokillswit.plugins.DATABASE_TIMEOUT_PROBLEM
import ch.nokillswit.plugins.ProblemDetail
import ch.nokillswit.plugins.isQueryCanceled
import ch.nokillswit.users.UserService
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.http.HttpStatusCode
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.jetbrains.exposed.v1.core.statements.StatementType
import org.jetbrains.exposed.v1.r2dbc.R2dbcTransaction
import org.jetbrains.exposed.v1.r2dbc.selectAll
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * A database that does not answer at all (`infra/db/ResponseDeadline.kt`, the acquire-time `REMOTE` validation and the connect and
 * create deadlines; `.claude/docs/persistence.md` "Connection pool" and "Response deadline: every exchange below the pool"; ported
 * from Toadie's `ConnectionPoolTest`). The shape of a freeze is a [FreezableRelay] in front of the shared Testcontainer: it keeps
 * ACKing and holds every byte, as a paused server's kernel does, so only the CLIENT-side bounds can fire. Never pause the shared
 * container itself - the whole suite runs against it. The deadline's own unit cases (no database) are `ResponseDeadlineConnectionTest`.
 */
class DatabaseFreezeTest {

    /** A trivial query: just enough to make the transaction acquire a pooled connection. */
    private suspend fun R2dbcTransaction.touchDatabase() {
        UserService.Users.selectAll().limit(1).toList()
    }

    /** The pooled backend's pid, read inside the caller's transaction. */
    private suspend fun R2dbcTransaction.backendPid(): Int =
        exec("SELECT pg_backend_pid()", explicitStatementType = StatementType.SELECT) { row ->
            row.get(0, Int::class.javaObjectType)!!
        }?.toList()?.single() ?: error("pg_backend_pid() returned no row")

    /** Whether backend [pid] still exists - a plain JDBC read against the shared Testcontainer, never through the pool under test. */
    private fun backendExists(pid: Int): Boolean =
        PostgresTestSupport.connect().use { conn ->
            conn.prepareStatement("SELECT count(*) FROM pg_stat_activity WHERE pid = ?").use { stmt ->
                stmt.setInt(1, pid)
                stmt.executeQuery().use { rs ->
                    rs.next()
                    rs.getInt(1) > 0
                }
            }
        }

    /** [awaitUntil] on the IO dispatcher (blocking JDBC and pool reads stay off the test thread). */
    private suspend fun awaitOnIo(what: String, limitMillis: Long = 10_000, done: suspend () -> Boolean) =
        withContext(Dispatchers.IO) { awaitUntil(what, limitMillis, done) }

    /**
     * Thaws [relay] after [afterMillis] whatever the test does. The rollback and close after a failed exchange are non-cancellable, so
     * on a REGRESSION (no response deadline) an outer `withTimeout` cannot abort them and the test would wait for a thaw that only its
     * own `finally` provides: this turns that hang into an assertion failure. Cancel it AS SOON AS the frozen exchange has returned
     * (and in `finally`): a later thaw must never be able to fake "still frozen" assertions.
     */
    private fun thawWatchdog(relay: FreezableRelay, afterMillis: Long = 15_000) =
        CoroutineScope(Dispatchers.IO).launch {
            delay(afterMillis)
            relay.frozen = false
        }

    /**
     * Waits (bounded) until the pool holds NO connection at all (the frozen one was invalidated, not merely released to idle), and
     * that this happened while the relay was STILL frozen.
     */
    private suspend fun ApplicationTestBuilder.assertSlotFree(relay: FreezableRelay) {
        val stats = application.attributes[PoolStatsKey]
        awaitOnIo("the frozen connection to be invalidated and free its pool slot") {
            stats()?.let { it.acquired == 0 && it.allocated == 0 } == true
        }
        assertTrue(relay.frozen, "the slot must come back WHILE THE SERVER IS STILL FROZEN")
    }

    /** Waits (bounded) until backend [pid] ended, i.e. the server read the Terminate the discarded connection queued. */
    private suspend fun assertBackendEnds(pid: Int) =
        awaitOnIo("the discarded backend $pid to end once the server reads Terminate") { !backendExists(pid) }

    /** The in-flight cases' config: one slot, short bounds, a 2 s response deadline over a 1 s statement timeout. */
    private fun ApplicationTestBuilder.configureFrozenApp(
        relay: FreezableRelay,
        prefix: String,
        vararg more: Pair<String, String>,
    ) = configureApp(
        "postgres.r2dbcUrl" to relay.relayed(PostgresTestSupport.r2dbcUrl),
        "postgres.pool.applicationName" to "$prefix-${UUID.randomUUID()}",
        "postgres.pool.maxSize" to "1",
        "postgres.pool.initialSize" to "1",
        "postgres.pool.maxValidationTimeSeconds" to "1",
        "postgres.pool.maxCreateConnectionTimeSeconds" to "2",
        "postgres.pool.maxAcquireTimeSeconds" to "3",
        "postgres.statementTimeoutSeconds" to "1",
        "postgres.responseTimeoutSeconds" to "2",
        "postgres.ownQueryTimeoutCapSeconds" to "1",
        *more,
    )

    @Test
    fun `a hung database fails an authenticated request within the pool bounds and heals when it answers again`() {
        // The relay goes silent mid-life: established pooled connections stop answering and a new connection's handshake never
        // completes. The acquire-time validation fails after maxValidationTime and a new connection after maxCreateConnectionTime, so
        // the acquire fails within its budget instead of hanging forever (the driver has no read timeout).
        FreezableRelay.forTestDatabase().use { relay ->
            testApplication {
                configureFrozenApp(relay, "pool-hung", "postgres.pool.maxSize" to "2")
                startApplication()
                val client = seededClient("pool-hung")
                assertEquals(HttpStatusCode.OK, client.get("/api/v1/teams").status, "the relay must work while thawed")

                relay.frozen = true
                try {
                    val startedAt = System.nanoTime()
                    val response = withTimeout(30_000) { client.get("/api/v1/teams") }
                    val elapsedMillis = (System.nanoTime() - startedAt) / 1_000_000
                    assertEquals(HttpStatusCode.InternalServerError, response.status)
                    // ~2 x maxAcquireTime worst case (r2dbc-pool retries a timed-out acquire once).
                    assertTrue(elapsedMillis < 12_000, "a hung database must fail within the pool bounds (took $elapsedMillis ms)")

                    val probeStartedAt = System.nanoTime()
                    val probe = withTimeout(30_000) { client.get("/api/v1/ready").status }
                    val probeMillis = (System.nanoTime() - probeStartedAt) / 1_000_000
                    assertEquals(HttpStatusCode.ServiceUnavailable, probe)
                    assertTrue(probeMillis < 8_000, "the readiness probe must answer 503 within its own deadline (took $probeMillis ms)")
                } finally {
                    // Thaw before the app stops, so disposing the pool does not wait on silent sockets.
                    relay.frozen = false
                }

                // Healing: a bounded poll, never a sleep.
                awaitUntil("readiness to recover after the database answers again", 20_000) {
                    client.get("/api/v1/ready").status == HttpStatusCode.OK
                }
                assertEquals(HttpStatusCode.OK, client.get("/api/v1/teams").status)
            }
        }
    }

    @Test
    fun `a request on the wire when the database freezes answers the typed database-timeout problem within the response deadline`() {
        FreezableRelay.forTestDatabase().use { relay ->
            testApplication {
                configureFrozenApp(relay, "pool-http")
                application {
                    routing {
                        get("/zz-freeze/in-flight") {
                            suspendTransaction(call.application.attributes[R2dbcDatabaseKey]) {
                                touchDatabase()
                                relay.frozen = true
                                // Already on the wire when the server goes silent; the driver has no read timeout.
                                exec("SELECT 1") { row -> row.get(0) }?.toList()
                            }
                        }
                    }
                }
                startApplication()
                val capture = LogCapture(org.slf4j.Logger.ROOT_LOGGER_NAME)
                val watchdog = thawWatchdog(relay)
                try {
                    val startedAt = System.nanoTime()
                    val response = withTimeout(20_000) { jsonClient().get("/zz-freeze/in-flight") }
                    watchdog.cancel()
                    val elapsedMillis = (System.nanoTime() - startedAt) / 1_000_000
                    assertEquals(HttpStatusCode.InternalServerError, response.status)
                    val problem = response.body<ProblemDetail>()
                    assertEquals(DATABASE_TIMEOUT_PROBLEM, problem.type)
                    assertEquals("The database did not answer in time. Try again shortly.", problem.detail)
                    assertEquals("/zz-freeze/in-flight", problem.instance)
                    assertTrue(elapsedMillis < 8_000, "responseTimeoutSeconds is 2: the request took $elapsedMillis ms")
                    assertEquals(
                        1, capture.events.count { it.formattedMessage.startsWith("Statement cancelled by the database time limit") },
                        "one warning, and no ERROR with a stack for the typed answer",
                    )
                    assertTrue(capture.events.none { it.level.levelStr == "ERROR" }, "a database timeout is not an unhandled exception")
                    assertSlotFree(relay)
                } finally {
                    capture.detach()
                    watchdog.cancel()
                    relay.frozen = false
                }
            }
        }
    }

    @Test
    fun `a write that meets the response deadline answers the typed problem and its warning says it may have committed`() {
        FreezableRelay.forTestDatabase().use { relay ->
            testApplication {
                configureFrozenApp(relay, "pool-write")
                application {
                    routing {
                        post("/zz-freeze/write") {
                            suspendTransaction(call.application.attributes[R2dbcDatabaseKey]) {
                                touchDatabase()
                                relay.frozen = true
                                exec("SELECT 1") { row -> row.get(0) }?.toList()
                            }
                        }
                    }
                }
                startApplication()
                val capture = LogCapture(org.slf4j.Logger.ROOT_LOGGER_NAME)
                val watchdog = thawWatchdog(relay)
                try {
                    val response = withTimeout(20_000) { jsonClient().post("/zz-freeze/write") }
                    watchdog.cancel()
                    assertEquals(HttpStatusCode.InternalServerError, response.status)
                    assertEquals(DATABASE_TIMEOUT_PROBLEM, response.body<ProblemDetail>().type)
                    val warnings = capture.events.filter { it.formattedMessage.startsWith("Statement cancelled by the database") }
                    assertEquals(1, warnings.size, "one warning: ${warnings.map { it.formattedMessage }}")
                    val warning = warnings.single()
                    assertEquals(ch.qos.logback.classic.Level.WARN, warning.level)
                    assertTrue(warning.formattedMessage.endsWith("while processing POST /zz-freeze/write; the write may have committed"))
                    assertTrue(capture.events.none { it.level.levelStr == "ERROR" })
                    assertSlotFree(relay)
                } finally {
                    capture.detach()
                    watchdog.cancel()
                    relay.frozen = false
                }
            }
        }
    }

    @Test
    fun `a statement already in flight when the server freezes fails within the response deadline and frees its slot while still frozen`() {
        FreezableRelay.forTestDatabase().use { relay ->
            testApplication {
                configureFrozenApp(relay, "pool-inflight")
                startApplication()
                val db = application.attributes[R2dbcDatabaseKey]

                var oldPid = 0
                var frozenAt = 0L
                val watchdog = thawWatchdog(relay)
                try {
                    val failure = withTimeoutOrNull(20_000) {
                        runCatching {
                            suspendTransaction(db) {
                                touchDatabase()
                                oldPid = backendPid()
                                frozenAt = System.nanoTime()
                                relay.frozen = true
                                exec("SELECT 1") { row -> row.get(0) }?.toList()
                            }
                        }.exceptionOrNull()
                    }
                    watchdog.cancel()
                    val elapsedMillis = (System.nanoTime() - frozenAt) / 1_000_000
                    assertNotNull(failure, "the in-flight statement must fail rather than wait for the thaw")
                    assertTrue(failure.isResponseTimeout(), "expected the response-deadline failure (08006), got $failure")
                    assertTrue(!failure.isQueryCanceled(), "the client deadline must not masquerade as the server's 57014")
                    assertTrue(elapsedMillis < 6_000, "responseTimeoutSeconds is 2: the failure took $elapsedMillis ms")
                    // The slot is back WHILE THE SERVER IS STILL FROZEN: destroy is local, only the socket lingers.
                    assertSlotFree(relay)
                } finally {
                    watchdog.cancel()
                    relay.frozen = false
                }
                withTimeout(20_000) { suspendTransaction(db) { touchDatabase() } }
                assertBackendEnds(oldPid)
            }
        }
    }

    @Test
    fun `a commit held by a frozen server fails within the response deadline without any cancel and frees its slot`() {
        FreezableRelay.forTestDatabase().use { relay ->
            testApplication {
                configureFrozenApp(relay, "pool-commit")
                startApplication()
                val db = application.attributes[R2dbcDatabaseKey]

                val inBody = CompletableDeferred<Unit>()
                val finish = CompletableDeferred<Unit>()
                var oldPid = 0
                val watchdog = thawWatchdog(relay)
                try {
                    coroutineScope {
                        val transaction = async(Dispatchers.IO) {
                            runCatching {
                                suspendTransaction(db) {
                                    touchDatabase()
                                    oldPid = backendPid()
                                    inBody.complete(Unit)
                                    finish.await()
                                }
                            }.exceptionOrNull()
                        }
                        inBody.await()
                        relay.frozen = true
                        finish.complete(Unit)
                        awaitOnIo("the commit to reach the frozen relay") { relay.held.get() > 0 }
                        // No cancel anywhere: the commit itself is bounded (and IN DOUBT, see DatabaseResponseTimeoutException).
                        val failure = withTimeoutOrNull(2_000 + 5_000) { transaction.await() }
                        assertNotNull(failure, "the held commit must fail within the response deadline")
                        assertTrue(failure.isResponseTimeout(), "expected the response-deadline failure (08006), got $failure")
                        watchdog.cancel()
                    }
                    assertSlotFree(relay)
                } finally {
                    watchdog.cancel()
                    relay.frozen = false
                }
                withTimeout(20_000) { suspendTransaction(db) { touchDatabase() } }
                assertBackendEnds(oldPid)
            }
        }
    }

    @Test
    fun `a transaction cancelled while its commit waits on a frozen server ends within the response deadline and returns its slot`() {
        // An OUTCOME check of the release path: cancel a transaction whose commit is held by a frozen server. Exposed commits
        // (cancellable, cancelled at once), then rolls back and closes under NonCancellable; the rollback's own validation is the
        // exchange ResponseDeadline.kt times out, which poisons the connection, so the coroutine ends WHILE the server is still frozen
        // (without the deadline this join could only complete after the thaw). The join below is the pin; it asserts the bound, not
        // the mechanism.
        FreezableRelay.forTestDatabase().use { relay ->
            testApplication {
                configureFrozenApp(relay, "pool-cancel")
                startApplication()
                val db = application.attributes[R2dbcDatabaseKey]

                val inBody = CompletableDeferred<Unit>()
                val finish = CompletableDeferred<Unit>()
                val watchdog = thawWatchdog(relay)
                try {
                    coroutineScope {
                        val holder = launch(Dispatchers.IO) {
                            suspendTransaction(db) {
                                touchDatabase()
                                inBody.complete(Unit)
                                finish.await()
                            }
                        }
                        inBody.await()
                        relay.frozen = true
                        finish.complete(Unit)
                        // The commit is now ON THE WIRE, held by the frozen relay: cancel exactly there.
                        awaitOnIo("the commit to reach the frozen relay") { relay.held.get() > 0 }
                        holder.cancel()
                        // Joined while STILL FROZEN: responseTimeoutSeconds (2) plus a margin.
                        withContext(Dispatchers.IO) { withTimeout(2_000 + 5_000) { holder.join() } }
                        watchdog.cancel()
                        assertTrue(relay.frozen, "the holder must have ended WHILE THE SERVER IS STILL FROZEN")
                    }
                } finally {
                    // A failed assertion above must fail the test, not leave the relay silent for the pool's disposal.
                    watchdog.cancel()
                    relay.frozen = false
                }
                // maxSize is 1: only a released slot lets this acquire succeed (a leaked one times out after ~2 x 3 s).
                withTimeout(20_000) { suspendTransaction(db) { touchDatabase() } }
            }
        }
    }

    @Test
    fun `on a live server the statement timeout still wins over the response deadline and discards nothing`() = testApplication {
        val capture = LogCapture("ch.nokillswit.infra.db")
        try {
            configureApp(
                "postgres.pool.applicationName" to "pool-live-${UUID.randomUUID()}",
                "postgres.pool.maxSize" to "1",
                "postgres.pool.initialSize" to "1",
                "postgres.statementTimeoutSeconds" to "1",
                "postgres.responseTimeoutSeconds" to "3",
                "postgres.ownQueryTimeoutCapSeconds" to "1",
            )
            startApplication()
            val db = application.attributes[R2dbcDatabaseKey]
            val before = suspendTransaction(db) { backendPid() }
            val failure = runCatching {
                suspendTransaction(db) { exec("SELECT pg_sleep(2)") { row -> row.get(0) }?.toList() }
            }.exceptionOrNull()
            assertNotNull(failure, "a 2 s statement must not survive a 1 s statement_timeout")
            assertTrue(failure.isQueryCanceled(), "expected the server's query_canceled (57014), got $failure")
            assertTrue(!failure.isResponseTimeout(), "the server's cancel arrives before the client deadline")
            // maxSize is 1: the SAME backend answers, i.e. the connection was not poisoned and replaced.
            assertEquals(before, suspendTransaction(db) { backendPid() })
            assertTrue(capture.events.none { "did not answer" in it.formattedMessage }, "no connection may have been discarded")
        } finally {
            capture.detach()
        }
    }

    @Test
    fun `a response deadline not longer than the statement timeout, or with the statement timeout off, fails startup naming both keys`() {
        // 10 against 15; equal to it; 10 against a switched-off statement timeout (the own-query cap of 1 is below all of them).
        for ((statement, response) in listOf("15" to "10", "15" to "15", "0" to "10")) {
            testApplication {
                configureApp(
                    "postgres.statementTimeoutSeconds" to statement,
                    "postgres.responseTimeoutSeconds" to response,
                    "postgres.ownQueryTimeoutCapSeconds" to "1",
                )
                assertStartupFails(
                    "\"postgres.responseTimeoutSeconds\" ($response) must be 0 (off) or greater than a non-zero " +
                        "\"postgres.statementTimeoutSeconds\" ($statement)",
                ) { startApplication() }
            }
        }
    }

    @Test
    fun `a response deadline not longer than the own-query cap fails startup, because a healthy telemetry read would be discarded`() {
        // The telemetry reads assign themselves up to 60 s: 15 s statement default, a 40 s and an equal 60 s deadline all refuse.
        for ((cap, response) in listOf("60" to "40", "60" to "60", "30" to "30")) {
            testApplication {
                configureApp("postgres.ownQueryTimeoutCapSeconds" to cap, "postgres.responseTimeoutSeconds" to response)
                assertStartupFails("\"postgres.ownQueryTimeoutCapSeconds\" ($cap)") { startApplication() }
            }
        }
        // Deadline off: the cap is irrelevant. Out of range: refused naming the key.
        testApplication {
            configureApp(
                "postgres.pool.applicationName" to "pool-cap-off-${UUID.randomUUID()}",
                "postgres.ownQueryTimeoutCapSeconds" to "300",
                "postgres.responseTimeoutSeconds" to "0",
            )
            startApplication()
        }
        for (bad in listOf("0", "301", "abc")) {
            testApplication {
                configureApp("postgres.ownQueryTimeoutCapSeconds" to bad)
                assertStartupFails("postgres.ownQueryTimeoutCapSeconds") { startApplication() }
            }
        }
    }

    @Test
    fun `a zero response deadline turns the decorator off and boots, with the statement timeout on or off`() {
        for ((statement, response) in listOf("15" to "0", "0" to "0")) {
            testApplication {
                configureApp(
                    "postgres.pool.applicationName" to "pool-nodeadline-${UUID.randomUUID()}",
                    "postgres.statementTimeoutSeconds" to statement,
                    "postgres.responseTimeoutSeconds" to response,
                )
                startApplication()
                suspendTransaction(application.attributes[R2dbcDatabaseKey]) { touchDatabase() }
            }
        }
    }

    @Test
    fun `the new bounds out of range or malformed fail startup naming the key`() {
        val bad = mapOf(
            "postgres.connectTimeoutSeconds" to listOf("0", "601", "abc"),
            "postgres.responseTimeoutSeconds" to listOf("-1", "3601", "abc"),
            "postgres.pool.maxValidationTimeSeconds" to listOf("0", "61", "abc"),
            "postgres.pool.maxCreateConnectionTimeSeconds" to listOf("0", "601", "abc"),
        )
        for ((key, values) in bad) {
            for (value in values) {
                testApplication {
                    configureApp(key to value)
                    assertStartupFails(key) { startApplication() }
                }
            }
        }
    }

    @Test
    fun `the shipped defaults are 10 s to connect, 5 s to validate, 10 s to create, a 75 s response deadline and a 60 s own-query cap`() {
        // The yaml text itself, not the resolved config: the variables may be set in the test JVM.
        val yaml = checkNotNull(DatabaseFreezeTest::class.java.classLoader.getResource("application.yaml")).readText()
        val dollar = '$'
        for (default in listOf(
            "connectTimeoutSeconds: \"${dollar}POSTGRES_CONNECT_TIMEOUT_SECONDS:10\"",
            "responseTimeoutSeconds: \"${dollar}POSTGRES_RESPONSE_TIMEOUT_SECONDS:75\"",
            "ownQueryTimeoutCapSeconds: \"${dollar}POSTGRES_OWN_QUERY_TIMEOUT_CAP_SECONDS:60\"",
            "maxValidationTimeSeconds: \"${dollar}POSTGRES_POOL_MAX_VALIDATION_SECONDS:5\"",
            "maxCreateConnectionTimeSeconds: \"${dollar}POSTGRES_POOL_MAX_CREATE_SECONDS:10\"",
        )) {
            assertTrue(default in yaml, "the shipped default $default is missing")
        }
    }
}
