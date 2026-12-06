package ch.nokillswit.flow

import ch.nokillswit.authz.ConflictException
import ch.nokillswit.infra.crypto.EncryptedAtRest
import ch.nokillswit.infra.crypto.FieldCipher
import ch.nokillswit.infra.crypto.decryptOrNull
import ch.nokillswit.infra.crypto.reencryptRows
import ch.nokillswit.infra.db.active
import ch.nokillswit.infra.db.nowMillis
import ch.nokillswit.infra.outbound.FlowBaseUrlVerdict
import ch.nokillswit.infra.paging.PageRequest
import ch.nokillswit.infra.paging.applyPaging
import ch.nokillswit.infra.paging.pagedRead
import ch.nokillswit.sync.ConnectionColumns
import ch.nokillswit.sync.ConnectorConnection
import ch.nokillswit.sync.RunnableState
import ch.nokillswit.sync.SyncKind
import ch.nokillswit.sync.SyncRunService
import ch.nokillswit.sync.SyncStatus
import ch.nokillswit.sync.isRunnable
import ch.nokillswit.sync.lockActiveConnection
import ch.nokillswit.sync.runnableStateOf
import ch.nokillswit.sync.statusesInTransaction
import io.ktor.util.AttributeKey
import kotlinx.coroutines.flow.toList
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.core.dao.id.UIntIdTable
import org.jetbrains.exposed.v1.core.vendors.ForUpdateOption
import org.jetbrains.exposed.v1.r2dbc.*
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction
import org.slf4j.LoggerFactory

val FlowConnectionServiceKey = AttributeKey<FlowConnectionService>("FlowConnectionService")

private val SORTABLE_COLUMNS: Map<String, Column<*>> = mapOf(
    "id" to FlowConnectionService.Connections.id,
    "name" to FlowConnectionService.Connections.name,
    "createdAt" to FlowConnectionService.Connections.createdAt,
)

/** The ONE sortable whitelist - derived from the column map so the two can never drift. */
val FLOW_CONNECTION_SORT_FIELDS: Set<String> = SORTABLE_COLUMNS.keys

private val log = LoggerFactory.getLogger(FlowConnectionService::class.java)

/**
 * The Flow connection registry (V24), the Jira registry's template with Flow's own parts: `api_token` holds a [FieldCipher] envelope of
 * Flow's read-only service token, written here and decrypted by exactly two readers - [readForTest] and [readForRun] - never on a read
 * path (no response, audit line or log ever carries it). The service owns the encrypted column, so it registers with the boot backfill
 * ([EncryptedAtRest], `infra/db/Bootstrap.kt`).
 */
class FlowConnectionService(
    private val database: R2dbcDatabase,
    private val cipher: FieldCipher,
    /** Its delete removes the connection's runs; `sync/` knows nothing of `flow/` (the allowed direction). */
    private val runs: SyncRunService,
    /** The operator's origin rule (`FlowOrigins.baseUrlVerdict`): a registry write can never widen it. */
    private val baseUrlVerdict: (String) -> FlowBaseUrlVerdict,
) : EncryptedAtRest {
    /**
     * Prunes the capacity acknowledgements a zone edit brought in line ([CapacityAcknowledgeService.pruneAfterComparisonChange], one
     * connection), INSIDE [update]'s transaction. Set once by the composition root: the acknowledgement service is built after this one.
     * Unwired, a zone edit FAILS (never a silent skip that would leave a stale acknowledgement); a registry-only test wires an empty one.
     */
    @Volatile
    internal var pruneAfterZoneChange: (suspend (connectionId: UInt) -> List<CapacityWritePruneOutcome>)? = null

    object Connections : UIntIdTable("flow_connections"), ConnectionColumns {
        // Case-folded name uniqueness rides the partial unique index uq_flow_connections_name_active (V24, active rows only).
        override val name = varchar("name", length = MAX_FLOW_CONNECTION_NAME_LENGTH)

        /** An exact origin the operator listed: the connection's identity, never changed by a PUT. */
        val baseUrl = varchar("base_url", length = MAX_FLOW_BASE_URL_LENGTH)
        val timeZone = varchar("time_zone", length = MAX_FLOW_TIME_ZONE_LENGTH)

        /** A `FieldCipher` envelope (`enc:v1:...`); write-only end to end. NULL only on a deleted row (V24 CHECKs). */
        val apiToken = text("api_token").nullable()
        override val enabled = bool("enabled")

        /** Minutes between scheduled runs (V24, CHECK 5..1440); null = manual only. */
        override val pollIntervalMinutes = integer("poll_interval_minutes").nullable()
        val lastTestedAt = long("last_tested_at").nullable()
        val lastTestOk = bool("last_test_ok").nullable()

        /** When a run last replaced the mirror (null = never); [FlowMirrorStore] writes it. */
        val teamsAt = long("teams_at").nullable()
        val createdAt = long("created_at")
        override val updatedAt = long("updated_at")
        override val markedAsDeleted = bool("marked_as_deleted").default(false)
    }

    override val encryptedRowLabel = "Flow service token"

    /** The boot backfill: wraps legacy plaintext tokens once; with a rotation key, re-wraps EVERY row (soft-deleted included). */
    override suspend fun encryptLegacyRows(reencryptAll: Boolean): Int = suspendTransaction(database) {
        cipher.reencryptRows(Connections, listOf(Connections.apiToken), reencryptAll)
    }

    suspend fun list(paging: PageRequest): FlowConnectionListResult = pagedRead(database) {
        val predicate = Connections.active()
        val total = Connections.selectAll().where { predicate }.count()
        val rows = Connections.selectAll().where { predicate }.applyPaging(paging, SORTABLE_COLUMNS).toList()
        // One indexed LIMIT query per listed connection (a page holds at most 100), inside this transaction.
        val statuses = runs.statusesInTransaction(SyncKind.FLOW, rows.map { it.toConnectorConnection() })
        FlowConnectionListResult(rows.zip(statuses) { row, status -> row.toResponse(status) }, total)
    }

    /** The connection, or null when missing/deleted. */
    suspend fun read(id: UInt): FlowConnectionResponse? = suspendTransaction(database) {
        responseInTransaction(id)
    }

    private suspend fun responseInTransaction(id: UInt): FlowConnectionResponse? =
        Connections.selectAll().where { (Connections.id eq id) and Connections.active() }.toList().singleOrNull()
            ?.let { row -> row.toResponse(runs.statusesInTransaction(SyncKind.FLOW, listOf(row.toConnectorConnection())).single()) }

    /** Creates the connection; the token is encrypted before it is bound. A name clash rides the V24 partial index into the central 409. */
    suspend fun create(request: FlowConnectionRequest): UInt = createResult(request) { it }

    /** The just-inserted row as committed, projected before a concurrent registry mutation can change the 201 body. */
    internal suspend fun createResponse(request: FlowConnectionRequest): FlowConnectionResponse =
        createResult(request) { id -> checkNotNull(responseInTransaction(id)) { "the Flow connection just inserted is readable" } }

    private suspend fun <T> createResult(request: FlowConnectionRequest, result: suspend (UInt) -> T): T = suspendTransaction(database) {
        validateFlowConnection(request, apiTokenRequired = true, baseUrlVerdict) // re-checked service-side so direct callers stay guarded
        val token = checkNotNull(request.apiToken) { "apiToken is validated as required on create" }
        val stamp = nowMillis()
        val id = Connections.insert {
            it[name] = request.name
            it[baseUrl] = request.baseUrl
            it[timeZone] = request.timeZone
            it[apiToken] = cipher.encrypt(token)
            it[enabled] = request.enabled
            it[pollIntervalMinutes] = request.pollIntervalMinutes
            it[createdAt] = stamp
            it[updatedAt] = stamp
        }[Connections.id].value
        result(id)
    }

    /**
     * Full replace of everything but the origin and the token's presence: an omitted/blank token keeps the stored one, a present one
     * rotates it. The origin is the connection's identity (its mirror and bindings all describe THAT Flow), so a different `baseUrl` is
     * a 409 - create a new connection instead. `affected` 0 -> 404. The interval is part of the replace (an omitted member arrives as
     * the default, 60); every PUT bumps `updated_at`, which makes the connection due at once (the poll rule's `changedAt`).
     */
    suspend fun update(id: UInt, request: FlowConnectionRequest): FlowConnectionUpdateOutcome = suspendTransaction(database) {
        // The origin allow-list is NOT asked here: the origin is the identity and cannot change (a different one is the 409 below), so an
        // unchanged origin an operator has since delisted must not stop an admin from disabling, renaming or re-tokening the connection.
        validateFlowConnection(request, apiTokenRequired = false) { FlowBaseUrlVerdict.ALLOWED }
        // NO KEY UPDATE: serializes with other registry writers but not with FK-checking inserts that reference the row (persistence.md
        // "Row locks vs. FK locks").
        val before = Connections.selectAll().where { (Connections.id eq id) and Connections.active() }
            .forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate).toList().singleOrNull()
            ?: return@suspendTransaction FlowConnectionUpdateOutcome(0, false, flowHostOf(request.baseUrl))
        if (before[Connections.baseUrl] != request.baseUrl) {
            throw ConflictException("The origin of a Flow connection cannot be changed - create a new connection")
        }
        // The last test judged the old credential and zone: a changed token or zone says nothing about the new ones until the admin tests
        // again (the name, `enabled` and the interval do not change what a test probes).
        val testInvalidated = request.apiToken != null || before[Connections.timeZone] != request.timeZone
        val affected = Connections.update({ (Connections.id eq id) and Connections.active() }) {
            it[name] = request.name
            it[timeZone] = request.timeZone
            request.apiToken?.let { token -> it[apiToken] = cipher.encrypt(token) }
            if (testInvalidated) {
                it[lastTestedAt] = null
                it[lastTestOk] = null
            }
            it[enabled] = request.enabled
            it[pollIntervalMinutes] = request.pollIntervalMinutes // a full replace: a PUT without the member resets it to the default
            it[updatedAt] = nowMillis()
        }
        // The comparison reads the zone (the sprints' dates, "today"): a zone edit can bring a row in line, so what it clears goes with
        // the write (the connection row is held; the bindings follow in id order).
        val cleared = if (affected > 0 && before[Connections.timeZone] != request.timeZone) {
            checkNotNull(pruneAfterZoneChange) { "pruneAfterZoneChange is not wired (infra/db/Database.kt sets it)" }(id)
        } else {
            emptyList()
        }
        FlowConnectionUpdateOutcome(
            affected, tokenRotated = request.apiToken != null, host = flowHostOf(request.baseUrl), cleared = cleared,
        )
    }

    /**
     * Test connection's reader of the stored token (the first of the TWO that decrypt it, with [readForRun]): decrypts it here, in
     * memory, for the caller. A token that cannot be decrypted (`AEADBadTagException` from a wrong or rotated `DATA_ENCRYPTION_KEY`, a
     * corrupt envelope) reads as `apiToken = null` - the caller answers a typed row, never a 500 - and the failure is logged without the
     * envelope or the exception text. Null when the connection is missing or deleted. Its own short transaction: nothing here spans the
     * HTTP call that follows.
     */
    suspend fun readForTest(id: UInt): FlowConnectionTarget? = readDecrypted(id)

    /**
     * The run's reader of the stored token (the second and last decrypting reader): the same target, one short transaction before the
     * Flow call, none across it. The mirror write re-checks the connection under its row lock ([FlowMirrorStore.replace]). Null when the
     * connection is missing or deleted.
     */
    suspend fun readForRun(id: UInt): FlowConnectionTarget? = readDecrypted(id)

    /** The ONE private decrypting reader behind the two named ones (it hands the plaintext to no caller but theirs). */
    private suspend fun readDecrypted(id: UInt): FlowConnectionTarget? = suspendTransaction(database) {
        Connections.selectAll().where { (Connections.id eq id) and Connections.active() }.toList().singleOrNull()?.let(::targetOf)
    }

    /**
     * Records a stored-token Test connection: `last_tested_at`/`last_test_ok`. Skipped (false) if the row vanished or was edited since
     * [expectedUpdatedAt] was read (a rotated token, say: the result judged the old one). Does not bump `updated_at`.
     */
    suspend fun recordTest(id: UInt, expectedUpdatedAt: Long, ok: Boolean, at: Long): Boolean = suspendTransaction(database) {
        val row = Connections.select(Connections.id, Connections.updatedAt).where { (Connections.id eq id) and Connections.active() }
            .forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate).toList().singleOrNull()
        if (row == null || row[Connections.updatedAt] != expectedUpdatedAt) return@suspendTransaction false
        Connections.update({ (Connections.id eq id) and Connections.active() }) {
            it[lastTestedAt] = at
            it[lastTestOk] = ok
        }
        true
    }

    /** The scheduler's rows (no token): `flowPollRows` in `FlowConnectionPolling.kt`; [queryTimeoutSeconds] 0 = the pool's own limit. */
    suspend fun pollRows(queryTimeoutSeconds: Int = 0): List<ConnectorConnection> = flowPollRows(database, queryTimeoutSeconds)

    /** Whether the connection is active and enabled: what a manual run needs before it claims (no token is read). */
    suspend fun isRunnable(id: UInt): Boolean = isRunnable(database, Connections, id)

    /** The claim's guard, INSIDE its open transaction: the ACTIVE row locked `FOR SHARE` against [delete]. */
    suspend fun lockActiveInTransaction(id: UInt): Boolean = lockActiveConnection(Connections, id)

    /** What a run in flight may still do with its connection (`sync/ConnectionRegistry.kt`). */
    suspend fun runnableState(id: UInt): RunnableState = runnableStateOf(database, Connections, id)

    /**
     * Soft delete: frees the name, sets the token NULL, and - in the SAME transaction - soft-deletes the connection's ACTIVE team
     * bindings, hard-deletes its runs, its mirror and (1.10) its bindings' capacity acknowledgements. `affected` 0 = missing/deleted
     * (404). The mirror rows removed are logged after the commit, never as an audit field.
     */
    suspend fun delete(id: UInt): FlowConnectionDeleteOutcome = deleteInTransaction(id).also {
        if (it.mirrorDeleted > 0) log.info("Flow connection {} deleted: {} mirror rows removed", id, it.mirrorDeleted)
    }

    private suspend fun deleteInTransaction(id: UInt): FlowConnectionDeleteOutcome = suspendTransaction(database) {
        val row = Connections.selectAll().where { (Connections.id eq id) and Connections.active() }
            .forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate).toList().singleOrNull()
            ?: return@suspendTransaction FlowConnectionDeleteOutcome(0, "", "", 0)
        val stamp = nowMillis()
        val affected = Connections.update({ (Connections.id eq id) and Connections.active() }) {
            it[markedAsDeleted] = true
            it[updatedAt] = stamp
            // A deleted connection has no use for its credential: the column goes NULL (V24 allows it on a deleted row only), so no secret
            // stays at rest and no envelope is left under a key that a later rotation would have to open (the rotation skips NULLs).
            it[apiToken] = null
        }
        // The runs are operational history of a registry row that no longer shows; a run still in flight ends as a no-op finish.
        val runsDeleted = runs.deleteForConnectionInTransaction(SyncKind.FLOW, id)
        // The mirror too; a run's write re-checks the connection is ACTIVE under a row lock (FlowMirrorStore.replace).
        val mirrorDeleted = FlowMirrorStore.deleteForConnectionInTransaction(id)
        // The connection's bindings go with it: an active binding on a deleted connection would block its team (the team has at most one
        // Flow team across connections) for good. The row lock above makes a racing link wait (it locks the connection FOR SHARE).
        val bindings = FlowTeamBindingService.Bindings
        val unbound = bindings.update({ (bindings.connectionId eq id) and bindings.active() }) {
            it[markedAsDeleted] = true
            it[updatedAt] = stamp
        }
        // The capacity acknowledgements of those bindings (1.10): a HARD delete, AFTER the soft delete above, so the bindings' rows are
        // locked by this transaction first (the run's prune takes the connection row, then the binding rows, then these rows).
        val acknowledgementsDeleted = CapacityAcknowledgeService.Acknowledgements.deleteForConnectionInTransaction(id)
        FlowConnectionDeleteOutcome(
            affected, row[Connections.name], flowHostOf(row[Connections.baseUrl]), unbound, runsDeleted, mirrorDeleted,
            acknowledgementsDeleted,
        )
    }

    private fun targetOf(row: ResultRow): FlowConnectionTarget {
        val id = row[Connections.id].value
        val token = cipher.decryptOrNull(row[Connections.apiToken], log, "service token of Flow", id)
        return FlowConnectionTarget(
            id = id,
            name = row[Connections.name],
            baseUrl = row[Connections.baseUrl],
            timeZone = row[Connections.timeZone],
            apiToken = token,
            enabled = row[Connections.enabled],
            expectedUpdatedAt = row[Connections.updatedAt],
        )
    }

    private fun ResultRow.toResponse(status: SyncStatus): FlowConnectionResponse = FlowConnectionResponse(
        id = this[Connections.id].value,
        name = this[Connections.name],
        baseUrl = this[Connections.baseUrl],
        timeZone = this[Connections.timeZone],
        hasApiToken = this[Connections.apiToken]?.isNotEmpty() == true, // the envelope itself is never read past this
        enabled = this[Connections.enabled],
        pollIntervalMinutes = this[Connections.pollIntervalMinutes],
        lastTestedAt = this[Connections.lastTestedAt],
        lastTestOk = this[Connections.lastTestOk],
        teamsAt = this[Connections.teamsAt],
        lastRun = status.lastRun,
        status = status,
        createdAt = this[Connections.createdAt],
        updatedAt = this[Connections.updatedAt],
    )
}
