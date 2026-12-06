package ch.nokillswit.infra.db

import ch.nokillswit.infra.config.requireConfigInt
import ch.nokillswit.infra.config.requireConfigLong
import io.ktor.server.application.*
import io.ktor.server.config.ApplicationConfig
import io.ktor.util.AttributeKey
import io.r2dbc.pool.ConnectionPool
import io.r2dbc.pool.ConnectionPoolConfiguration
import io.r2dbc.postgresql.PostgresqlConnectionFactoryProvider
import io.r2dbc.spi.ConnectionFactories
import io.r2dbc.spi.ConnectionFactoryOptions
import io.r2dbc.spi.Option
import io.r2dbc.spi.ValidationDepth
import org.jetbrains.exposed.v1.r2dbc.R2dbcDatabase
import org.jetbrains.exposed.v1.r2dbc.R2dbcDatabaseConfig
import java.time.Duration

/** One reading of the pooled connections (r2dbc-pool's `PoolMetrics`); see [PoolStatsKey]. */
data class PoolSnapshot(val acquired: Int, val idle: Int, val pendingAcquire: Int, val allocated: Int, val maxAllocated: Int)

/**
 * The pool's live figures, for the telemetry sampler (`telemetry/`, which sits above `infra/` and so reads them through this
 * key): a function, because the numbers change per call. Null when the pool reports no metrics (pinned present for
 * r2dbc-pool 1.0.2 by `PoolStatsTest`) - the sampler then simply records none.
 */
val PoolStatsKey = AttributeKey<() -> PoolSnapshot?>("PoolStats")

/**
 * The bounded pool sizing read from `postgres.pool.*` (`.claude/docs/persistence.md`
 * "Connection pool") — boot-validated through the shared [requireConfigInt]/[requireConfigLong]
 * (`infra/config/`, ported from Lettuce), so a malformed or out-of-range bound refuses startup
 * with a config-error message naming the key, before any connection is attempted.
 */
/** The config key of the ceiling on every transaction-assigned `queryTimeout` (read by `readTelemetryConfig` too). */
const val OWN_QUERY_TIMEOUT_CAP_KEY = "postgres.ownQueryTimeoutCapSeconds"

private data class PoolBounds(
    val maxSize: Int,
    val initialSize: Int,
    val maxAcquireTimeSeconds: Long,
    val maxIdleTimeSeconds: Long,
    val idleInTransactionTimeoutSeconds: Long,
    val maxValidationTimeSeconds: Long,
    val maxCreateConnectionTimeSeconds: Long,
    val connectTimeoutSeconds: Long,
    val statementTimeoutSeconds: Int,
    val responseTimeoutSeconds: Long,
    val ownQueryTimeoutCapSeconds: Int,
    val applicationName: String,
)

private fun readPoolBounds(config: ApplicationConfig): PoolBounds {
    val maxSize = requireConfigInt(config, "postgres.pool.maxSize", min = 1, max = 1000)
    val initialSize = requireConfigInt(config, "postgres.pool.initialSize", min = 0, max = maxSize)
    val maxAcquireTimeSeconds = requireConfigLong(config, "postgres.pool.maxAcquireTimeSeconds", min = 1, max = 600)
    val maxIdleTimeSeconds = requireConfigLong(config, "postgres.pool.maxIdleTimeSeconds", min = 1, max = 86400)
    // 0 = off (PostgreSQL's own meaning); see DEFAULT_IDLE_IN_TRANSACTION_TIMEOUT for the default and why.
    val idleInTransactionTimeoutSeconds = requireConfigLong(config, "postgres.pool.idleInTransactionTimeoutSeconds", min = 0, max = 86400)
    // The hung-database bounds (application.yaml explains each; persistence.md "Connection pool", ported from Toadie).
    val maxValidationTimeSeconds = requireConfigLong(config, "postgres.pool.maxValidationTimeSeconds", min = 1, max = 60)
    val maxCreateConnectionTimeSeconds = requireConfigLong(config, "postgres.pool.maxCreateConnectionTimeSeconds", min = 1, max = 600)
    val connectTimeoutSeconds = requireConfigLong(config, "postgres.connectTimeoutSeconds", min = 1, max = 600)
    // The per-statement limit of EVERY pooled transaction (0 = off); see [connectPooledDatabase] for how and why it is set there.
    val statementTimeoutSeconds = requireConfigInt(config, "postgres.statementTimeoutSeconds", min = 0, max = 300)
    // The client-side response deadline (ResponseDeadline.kt); 0 = off. It must out-wait the server's own statement_timeout, or a
    // healthy long statement would be discarded as a hung one before the server cancels it; and with statement_timeout off a LIVE
    // lock wait longer than the deadline would be discarded while its backend keeps waiting, the freed slot opening another
    // backend (a lock convoy past maxSize), so a non-zero deadline requires a non-zero statement timeout.
    val responseTimeoutSeconds = requireConfigLong(config, "postgres.responseTimeoutSeconds", min = 0, max = 3600)
    // The ceiling of every `queryTimeout` a transaction assigns ITSELF (the telemetry reads and the sync reads under them): the
    // telemetry budgets are clamped to it (`readTelemetryConfig`), so the deadline needs to out-wait only this and the pool default.
    val ownQueryTimeoutCapSeconds = requireConfigInt(config, OWN_QUERY_TIMEOUT_CAP_KEY, min = 1, max = 300)
    check(
        responseTimeoutSeconds == 0L ||
            (statementTimeoutSeconds > 0 && responseTimeoutSeconds > maxOf(statementTimeoutSeconds, ownQueryTimeoutCapSeconds)),
    ) {
        "Config \"postgres.responseTimeoutSeconds\" ($responseTimeoutSeconds) must be 0 (off) or greater than a non-zero " +
            "\"postgres.statementTimeoutSeconds\" ($statementTimeoutSeconds) and than \"$OWN_QUERY_TIMEOUT_CAP_KEY\" " +
            "($ownQueryTimeoutCapSeconds)"
    }
    // application_name = astrolabe on every pooled connection by default (deliberate — ops can count
    // this instance's own connections in pg_stat_activity, and ConnectionPoolTest relies on it);
    // overridable per test application instance so overlapping test apps sharing the
    // Testcontainer never share one count.
    val applicationName = config.propertyOrNull("postgres.pool.applicationName")?.getString() ?: "astrolabe"
    return PoolBounds(
        maxSize, initialSize, maxAcquireTimeSeconds, maxIdleTimeSeconds, idleInTransactionTimeoutSeconds,
        maxValidationTimeSeconds, maxCreateConnectionTimeSeconds, connectTimeoutSeconds, statementTimeoutSeconds,
        responseTimeoutSeconds, ownQueryTimeoutCapSeconds, applicationName,
    )
}

/**
 * Connects Exposed to a bounded R2DBC [ConnectionPool] instead of a raw per-transaction
 * connection factory (`.claude/docs/persistence.md` "Connection pool"): a plain
 * `r2dbc:postgresql://` connect opens one PostgreSQL backend per `suspendTransaction` with
 * nothing capping how many run at once — measured in Lettuce, v3.16.1: a 120-parallel burst
 * against one endpoint took ALL 100 backends of PostgreSQL's default `max_connections` (6 × 500
 * "too many clients", 7 × 401 because the JWT validation's blocklist read failed too — fixed
 * there in v3.16.2 by the same 500-not-401 change ported into `plugins/Security.kt` alongside
 * this pool); pooled, the same burst peaks at `maxSize` = 20.
 *
 * [ConnectionFactoryOptions.parse] plus the user/password/application-name mutations produce
 * [options], from which [ConnectionFactories.get] resolves the PLAIN (unpooled) PostgreSQL
 * factory that [ConnectionPool] then wraps. Exposed's
 * `R2dbcDatabase.connect(connectionFactory, databaseConfig, ...)` overload derives its SQL
 * dialect and reported URL from `databaseConfig.connectionFactoryOptions` alone — it only calls
 * `ConnectionFactories.get(options)` itself when the `connectionFactory` argument is null, and
 * otherwise reads `getDialectName`/`getUrlString` straight off `options` — so [options] (still
 * carrying `driver=postgresql`) is threaded into `databaseConfig` unchanged even though actual
 * traffic goes through the pool. The pool is disposed on [ApplicationStopped] so the hundreds of
 * `testApplication`s the suite boots each release their connections.
 */
internal fun Application.connectPooled(): R2dbcDatabase {
    val config = environment.config
    val bounds = readPoolBounds(config)
    val options = ConnectionFactoryOptions.parse(config.property("postgres.r2dbcUrl").getString())
        .mutate()
        .option(ConnectionFactoryOptions.USER, config.property("postgres.user").getString())
        .option(ConnectionFactoryOptions.PASSWORD, config.property("postgres.password").getString())
        .option(PostgresqlConnectionFactoryProvider.APPLICATION_NAME, bounds.applicationName)
        // The driver bounds it CAN offer: the TCP connect (Netty's default is 30 s) and TCP keepalive. Keepalive uses the OS defaults
        // (about 2 h before the first probe), a slow fuse; the acquire-time REMOTE validation and ResponseDeadline.kt are what detect
        // a database that does not answer. The driver has no socket READ timeout.
        .option(ConnectionFactoryOptions.CONNECT_TIMEOUT, Duration.ofSeconds(bounds.connectTimeoutSeconds))
        .option(PostgresqlConnectionFactoryProvider.TCP_KEEPALIVE, true)
        .build()
    val (database, pool) = connectPooledDatabase(options, bounds)
    monitor.subscribe(ApplicationStopped) { pool.dispose() }
    attributes.put(PoolStatsKey) { pool.snapshot() }
    return database
}

internal fun ConnectionPool.snapshot(): PoolSnapshot? =
    metrics.orElse(null)?.let {
        PoolSnapshot(it.acquiredSize(), it.idleSize(), it.pendingAcquireSize(), it.allocatedSize(), it.maxAllocatedSize)
    }

/**
 * Distinct SQL texts each pooled connection keeps as a cached, named server-side prepared statement
 * (r2dbc-postgresql's `preparedStatementCacheQueries`; the driver's default, -1, is unbounded and never
 * closes one). Astrolabe's statements are a few hundred fixed texts (Exposed's own plus the quantized multi-row
 * inserts of `MultiRowInsert.kt`); 256 keeps the hot ones and lets an LRU eviction close the rest, so a
 * long-lived connection's backend memory stays bounded.
 */
internal const val PREPARED_STATEMENT_CACHE_QUERIES = 256

/**
 * PostgreSQL's `idle_in_transaction_session_timeout` for every pooled connection (`postgres.pool.idleInTransactionTimeoutSeconds`,
 * sent as a startup parameter, so it is the session default — it also overrides an `ALTER ROLE/DATABASE … SET` of the same
 * setting — and no `SET` ever touches it): the server ends a session that sits idle INSIDE a transaction for longer, rolling the
 * transaction back and releasing its locks. It is the backstop for a session whose client stopped talking to it with a
 * transaction open — the r2dbc-postgresql socket leak `LeakedSocketGuard.kt` closes is the one seen, a
 * coroutine stuck mid-transaction is the other. An idle gap inside a transaction can never be longer than
 * the transaction, and no transaction spans an outbound call or a mail send, so
 * 5 minutes is a wide margin over any legitimate gap. It ends only an IDLE session — one stuck `active` (in `ClientWrite`) is the
 * guard's job.
 */
internal val DEFAULT_IDLE_IN_TRANSACTION_TIMEOUT: Duration = Duration.ofMinutes(5)

private const val DEFAULT_MAX_VALIDATION_SECONDS = 5L
private const val DEFAULT_MAX_CREATE_SECONDS = 10L

private const val IDLE_IN_TRANSACTION_TIMEOUT = "idle_in_transaction_session_timeout"

/**
 * [options] plus the `idle_in_transaction_session_timeout` startup parameter, unless the URL already set one (an operator's
 * `options=` wins). The driver takes `options` as a map or as its `key=value;key=value` string form.
 */
internal fun withIdleInTransactionTimeout(options: ConnectionFactoryOptions, timeout: Duration): ConnectionFactoryOptions {
    val millis = timeout.toMillis().toString()
    val existing = if (options.hasOption(STARTUP_OPTIONS)) options.getValue(STARTUP_OPTIONS) else null
    val alreadySet = when (existing) {
        null -> false
        is Map<*, *> -> existing.containsKey(IDLE_IN_TRANSACTION_TIMEOUT)
        else -> IDLE_IN_TRANSACTION_TIMEOUT in existing.toString()
    }
    if (alreadySet) return options
    val merged: Any = when (existing) {
        null -> mapOf(IDLE_IN_TRANSACTION_TIMEOUT to millis)
        is Map<*, *> -> existing + (IDLE_IN_TRANSACTION_TIMEOUT to millis)
        else -> "$existing;$IDLE_IN_TRANSACTION_TIMEOUT=$millis"
    }
    return options.mutate().option(STARTUP_OPTIONS, merged).build()
}

// The driver's `options` option is typed Map<String, String>, but a URL's `?options=` arrives as its string form.
@Suppress("UNCHECKED_CAST") // reading and writing the one option whose declared type the URL form does not honour
private val STARTUP_OPTIONS = PostgresqlConnectionFactoryProvider.OPTIONS as Option<Any>

/**
 * The pool construction itself, shared by [connectPooled] (production and every `testApplication`)
 * and the test harness's own direct-access database (`sharedDatabaseForTests()`, which had been an
 * UNPOOLED connect paying a fresh PostgreSQL backend, ~4 ms, per transaction). The caller owns
 * disposing the returned [ConnectionPool].
 *
 * [statementTimeoutSeconds] (whole seconds, 0 = none, the default so the harness's own pools keep today's behaviour) is the pool's
 * default `queryTimeout`: the limit of every statement of every transaction that does not set its own (`persistence.md` "Connection
 * pool").
 */
internal fun connectPooledDatabase(
    options: ConnectionFactoryOptions,
    maxSize: Int,
    initialSize: Int,
    maxAcquireTime: Duration,
    maxIdleTime: Duration,
    idleInTransactionTimeout: Duration = DEFAULT_IDLE_IN_TRANSACTION_TIMEOUT,
    statementTimeoutSeconds: Int = 0,
    maxValidationTime: Duration = Duration.ofSeconds(DEFAULT_MAX_VALIDATION_SECONDS),
    maxCreateConnectionTime: Duration = Duration.ofSeconds(DEFAULT_MAX_CREATE_SECONDS),
    responseTimeout: Duration = Duration.ZERO,
): Pair<R2dbcDatabase, ConnectionPool> {
    // Bound the driver's prepared-statement cache (its default is unbounded, and every cached text stays a
    // named server-side statement for the connection's life): see PREPARED_STATEMENT_CACHE_QUERIES.
    val cached = if (options.hasOption(PostgresqlConnectionFactoryProvider.PREPARED_STATEMENT_CACHE_QUERIES)) {
        options
    } else {
        options.mutate()
            .option(PostgresqlConnectionFactoryProvider.PREPARED_STATEMENT_CACHE_QUERIES, PREPARED_STATEMENT_CACHE_QUERIES)
            .build()
    }
    LeakedSockets.checkSupported()
    // The decorators sit below the pool: the remembered statement timeout belongs to one physical connection
    // (StatementTimeoutCache.kt), and the pool's destroy of a broken connection must reach the socket guard (LeakedSocketGuard.kt).
    // The detaching one ends the subscriber chain reactor-netty keeps on each channel at its bridge, so it never reaches the pool's
    // borrower and the creating caller's frame (DetachingConnectionFactory.kt); it is OUTERMOST so an
    // orphan it closes is the decorated connection, whose close reaches the socket guard.
    // The response deadline sits between them: it poisons one physical connection (ResponseDeadline.kt) and is outside the statement
    // cache so it also bounds the cache's own SET; a zero deadline returns the inner connection unwrapped.
    val rawFactory = DetachingConnectionFactory(
        ResponseDeadlineConnectionFactory(
            StatementTimeoutCachingConnectionFactory(
                LeakedSocketClosingConnectionFactory(
                    ConnectionFactories.get(withIdleInTransactionTimeout(cached, idleInTransactionTimeout)),
                ),
            ),
            responseTimeout,
        ),
    )
    val pool = ConnectionPool(
        ConnectionPoolConfiguration.builder(rawFactory)
            .maxSize(maxSize)
            .initialSize(initialSize)
            // r2dbc-pool 1.0.2 builds create() as `Mono.defer { acquire.timeout(maxAcquireTime) }.retry(acquireRetry)`
            // with acquireRetry defaulting to 1, so the effective acquire deadline is ~2x maxAcquireTime (the
            // retried waiter re-queues). Kept deliberately: the same retry transparently replaces a connection that
            // fails LOCAL validation (closed by a Postgres/pod restart). `.claude/docs/persistence.md`.
            .maxAcquireTime(maxAcquireTime)
            .maxIdleTime(maxIdleTime)
            // Every acquire validates with a bounded round trip (SELECT 1): a frozen or server-killed connection fails validation and
            // is discarded (the pool returns its slot before the driver's close(), which is local, so the slot is free while the frozen
            // socket lingers until the thaw) and a new one is created, itself bounded by maxCreateConnectionTime. A statement ALREADY in
            // flight when the network black-holes is bounded by ResponseDeadline.kt, whose poison makes validate(LOCAL) answer false, so
            // the release invalidates the connection. `.claude/docs/persistence.md` "Connection pool".
            .validationDepth(ValidationDepth.REMOTE)
            .maxValidationTime(maxValidationTime)
            .maxCreateConnectionTime(maxCreateConnectionTime)
            .build(),
    )
    val databaseConfig = R2dbcDatabaseConfig.Builder().apply {
        connectionFactoryOptions = options
        // ONE attempt per suspendTransaction: Exposed's default of three retries any
        // R2dbcException, and the pool's acquire timeout is one — retrying a saturated pool
        // three times would turn the acquire budget into 3x the queueing per request exactly
        // when the pool is already full. Astrolabe has no path relying on Exposed's retry.
        defaultMaxAttempts = 1
        // PostgreSQL's server-side statement_timeout, for every statement: one that a LIVE but stuck server runs longer (a lock wait,
        // a runaway query) is cancelled (SQLSTATE 57014; the transaction rolls back, the connection stays valid). It MUST be set
        // here: Exposed's statement executor asks the driver for the transaction's `queryTimeout` before EVERY statement (default
        // 0 = no limit), so a driver startup option or a post-allocate SET would be silently overwritten with 0 - nothing else may
        // SET statement_timeout. A transaction that assigns its own `queryTimeout` (the telemetry reads) keeps that value. Seconds,
        // as Exposed takes them. The driver sends the SET only when the connection's value differs: StatementTimeoutCache.kt.
        defaultQueryTimeout = statementTimeoutSeconds
    }
    return R2dbcDatabase.connect(connectionFactory = pool, databaseConfig = databaseConfig) to pool
}

private fun connectPooledDatabase(options: ConnectionFactoryOptions, bounds: PoolBounds) = connectPooledDatabase(
    options,
    maxSize = bounds.maxSize,
    initialSize = bounds.initialSize,
    maxAcquireTime = Duration.ofSeconds(bounds.maxAcquireTimeSeconds),
    maxIdleTime = Duration.ofSeconds(bounds.maxIdleTimeSeconds),
    idleInTransactionTimeout = Duration.ofSeconds(bounds.idleInTransactionTimeoutSeconds),
    statementTimeoutSeconds = bounds.statementTimeoutSeconds,
    maxValidationTime = Duration.ofSeconds(bounds.maxValidationTimeSeconds),
    maxCreateConnectionTime = Duration.ofSeconds(bounds.maxCreateConnectionTimeSeconds),
    responseTimeout = Duration.ofSeconds(bounds.responseTimeoutSeconds),
)
