package ch.nokillswit.teams

import ch.nokillswit.authz.ConflictException
import ch.nokillswit.infra.db.SoftDeletable
import ch.nokillswit.infra.db.active
import ch.nokillswit.infra.db.nowMillis
import ch.nokillswit.planning.capacityPoolPlanUsage
import io.ktor.server.plugins.BadRequestException
import io.ktor.util.AttributeKey
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.toList
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.core.dao.id.UIntIdTable
import org.jetbrains.exposed.v1.core.vendors.ForUpdateOption
import org.jetbrains.exposed.v1.r2dbc.*
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction

val CapacityPoolServiceKey = AttributeKey<CapacityPoolService>("CapacityPoolService")

/** The most unknown pool ids a `400` lists in its `detail`. */
private const val MAX_LISTED_UNKNOWN_POOLS = 20

/** The statement runs again once when a concurrent move of the default dropped the row it locked. */
private const val DEFAULT_LOCK_ATTEMPTS = 2

/**
 * Names the pools [ids] in a write (a project's pool, a milestone's override, a capacity split) and, with [includeDefault], the DEFAULT
 * pool too: every one must be an ACTIVE pool (`400 "Unknown or deleted pool ids: N"` otherwise, never a 500 from a constraint: a split's
 * keys are not foreign keys at all). Answers the default pool's id when [includeDefault], else null.
 *
 * The rows are locked `FOR SHARE` in ONE statement, ascending id, which conflicts with the registry's `FOR NO KEY UPDATE`
 * ([CapacityPoolService]): a delete racing this write either commits first (the pool reads inactive here, 400) or waits for this
 * transaction and then counts what it wrote (409), never an active row left on a deleted pool. The `requireActiveTeam` idiom
 * (`planning/PlanNodeInserts.kt`). Runs INSIDE the caller's transaction, which holds the locks until it commits.
 *
 * **A write that needs the default takes it HERE, never from the SQL `DEFAULT`** (that only takes the foreign key's `KEY SHARE`, which
 * the registry's lock does not conflict with, and a split has no foreign key at all): it passes the answered id explicitly to its insert.
 * If a concurrent move of the default drops the row while this waits, the statement runs once more and locks the new default.
 *
 * **The deadlock rule** (`persistence.md` "Capacity pools"): a registry writer holds every active pool row ascending and waits on no
 * other lock, so the only cycle possible is among pool rows. A transaction therefore names ALL its pools in ONE call (the union of its
 * ids and the default), never one call per pool; if it must call twice, the second call's ids are all above the first's.
 */
suspend fun requireActivePools(ids: Collection<UInt>, includeDefault: Boolean = false): UInt? {
    val wanted = ids.toSortedSet()
    if (wanted.isEmpty() && !includeDefault) return null
    val pools = CapacityPoolService.CapacityPools
    var requested: Op<Boolean> = if (wanted.isEmpty()) Op.FALSE else pools.id inList wanted
    if (includeDefault) requested = requested or (pools.isDefault eq true)
    repeat(DEFAULT_LOCK_ATTEMPTS) {
        val rows = pools.select(pools.id, pools.isDefault)
            .where { pools.active() and requested }
            .orderBy(pools.id to SortOrder.ASC)
            .forUpdate(ForUpdateOption.PostgreSQL.ForShare)
            .toList()
        val missing = wanted.filter { id -> rows.none { it[pools.id].value == id } }
        if (missing.isNotEmpty()) {
            val listed = missing.take(MAX_LISTED_UNKNOWN_POOLS).joinToString(", ")
            throw BadRequestException("Unknown or deleted pool ids: $listed${if (missing.size > MAX_LISTED_UNKNOWN_POOLS) ", ..." else ""}")
        }
        if (!includeDefault) return null
        rows.firstOrNull { it[pools.isDefault] }?.let { return it[pools.id].value }
    }
    error("the registry holds no active default pool")
}

/** The default pool's id, locked `FOR SHARE` (`requireActivePools` with nothing else named): the pool of a project a write creates. */
suspend fun lockedDefaultPoolId(): UInt = checkNotNull(requireActivePools(emptyList(), includeDefault = true))

/** A split that gives the whole capacity to one pool: `{"<id>":100}`, what a period created without a split stores. */
fun singlePoolSplit(poolId: UInt): String = """{"$poolId":100}"""

/** What a PUT did: [affected] 0 = the pool is missing or deleted (404); [changed] false = the values were already stored (a no-op). */
data class CapacityPoolUpdateOutcome(val affected: Int, val changed: Boolean = false)

/**
 * What a move of the default flag did: [affected] 0 = the pool is missing or deleted (404); [changed] false = it already was the default
 * (a no-op); [from] the previous default.
 */
data class CapacityPoolDefaultOutcome(val affected: Int, val changed: Boolean = false, val from: UInt? = null)

/**
 * The capacity pool registry (V36, `capacity-pools.md` "The registry"): flat, ADMIN-curated, soft-deleting, one DEFAULT pool, at most
 * [MAX_ACTIVE_CAPACITY_POOLS] active. Registry data, not plan state: no plan lock, no revision.
 *
 * **The lock protocol.** Every registry write (create, update, default move, delete) first locks EVERY active pool row, ascending id,
 * `FOR NO KEY UPDATE` ([lockRegistry]): registry writers serialize with each other, and the lock conflicts with the `FOR SHARE` that
 * [requireActivePools] takes, so a delete counts the usage only after every write that named the pool has committed. The count itself is
 * plain reads (the plan's through `planning/`'s [capacityPoolPlanUsage], the periods' by decoding `pool_split` here). A registry writer
 * waits on nothing else, so no wait cycle; the pool rows come LAST in both the capacity-write order and the plan-write order.
 */
class CapacityPoolService(private val database: R2dbcDatabase) {
    object CapacityPools : UIntIdTable("capacity_pools"), SoftDeletable {
        // Case-folded name uniqueness rides uq_capacity_pools_name_active and "one default" uq_capacity_pools_default_active (V36).
        val name = varchar("name", length = MAX_CAPACITY_POOL_NAME_LENGTH)
        val description = varchar("description", length = MAX_CAPACITY_POOL_DESCRIPTION_LENGTH).nullable()
        val isDefault = bool("is_default").default(false)
        val createdAt = long("created_at")
        val updatedAt = long("updated_at")
        override val markedAsDeleted = bool("marked_as_deleted").default(false)
    }

    /** The ACTIVE pools by name (case-insensitively), then id: at most [MAX_ACTIVE_CAPACITY_POOLS], so no paging. */
    suspend fun list(): CapacityPoolList = suspendTransaction(database) {
        CapacityPoolList(
            CapacityPools.selectAll().where { CapacityPools.active() }
                .orderBy(CapacityPools.name.lowerCase() to SortOrder.ASC, CapacityPools.id to SortOrder.ASC)
                .map { it.toResponse() }
                .toList(),
        )
    }

    /** The pool, or null when it is missing or deleted. */
    suspend fun read(id: UInt): CapacityPoolResponse? = suspendTransaction(database) { responseInTransaction(id) }

    private suspend fun responseInTransaction(id: UInt): CapacityPoolResponse? =
        CapacityPools.selectAll().where { (CapacityPools.id eq id) and CapacityPools.active() }.toList().singleOrNull()?.toResponse()

    /**
     * Creates a pool, never the default. At the cap of [MAX_ACTIVE_CAPACITY_POOLS] ACTIVE pools it is a `409`
     * ([CAPACITY_POOL_LIMIT_PROBLEM]), counted after [lockRegistry] so two racing creates cannot both take the last place. A name clash
     * is the partial index's 23505, mapped centrally to its own 409 type.
     */
    suspend fun create(request: CapacityPoolCreateRequest): CapacityPoolResponse = suspendTransaction(database) {
        validateCapacityPool(request.name, request.description) // re-checked service-side so direct callers stay guarded
        lockRegistry()
        val active = CapacityPools.selectAll().where { CapacityPools.active() }.count()
        if (active >= MAX_ACTIVE_CAPACITY_POOLS) {
            throw ConflictException(
                "At most $MAX_ACTIVE_CAPACITY_POOLS capacity pools are allowed; delete one first",
                CAPACITY_POOL_LIMIT_PROBLEM,
            )
        }
        val stamp = nowMillis()
        val id = CapacityPools.insert {
            it[name] = request.name
            it[description] = request.description
            it[createdAt] = stamp
            it[updatedAt] = stamp
        }[CapacityPools.id].value
        checkNotNull(responseInTransaction(id)) { "the pool just inserted is readable" }
    }

    /**
     * A full replace of name and description; `affected` 0 = missing or deleted (404). The default flag is untouched. A replace that
     * changes nothing writes nothing (`changed` false: `updated_at` stays, the route audits nothing).
     */
    suspend fun update(id: UInt, request: CapacityPoolUpdateRequest): CapacityPoolUpdateOutcome = suspendTransaction(database) {
        validateCapacityPool(request.name, request.description)
        val before = lockRegistry().firstOrNull { it[CapacityPools.id].value == id }
            ?: return@suspendTransaction CapacityPoolUpdateOutcome(affected = 0)
        if (before[CapacityPools.name] == request.name && before[CapacityPools.description] == request.description) {
            return@suspendTransaction CapacityPoolUpdateOutcome(affected = 1)
        }
        val affected = CapacityPools.update({ (CapacityPools.id eq id) and CapacityPools.active() }) {
            it[name] = request.name
            it[description] = request.description
            it[updatedAt] = nowMillis()
        }
        CapacityPoolUpdateOutcome(affected, changed = true)
    }

    /**
     * Makes [id] the default pool, moving the flag in ONE transaction: clear the old, set the new (two statements, because the partial
     * unique index is checked per row). Idempotent: the pool that already is the default changes nothing (`changed` false).
     */
    suspend fun makeDefault(id: UInt): CapacityPoolDefaultOutcome = suspendTransaction(database) {
        val locked = lockRegistry()
        val target = locked.firstOrNull { it[CapacityPools.id].value == id }
            ?: return@suspendTransaction CapacityPoolDefaultOutcome(affected = 0)
        if (target[CapacityPools.isDefault]) return@suspendTransaction CapacityPoolDefaultOutcome(affected = 1)
        val previous = locked.firstOrNull { it[CapacityPools.isDefault] }?.get(CapacityPools.id)?.value
        val stamp = nowMillis()
        CapacityPools.update({ (CapacityPools.isDefault eq true) and CapacityPools.active() }) {
            it[isDefault] = false
            it[updatedAt] = stamp
        }
        CapacityPools.update({ (CapacityPools.id eq id) and CapacityPools.active() }) {
            it[isDefault] = true
            it[updatedAt] = stamp
        }
        CapacityPoolDefaultOutcome(affected = 1, changed = true, from = previous)
    }

    /**
     * Soft delete: the pool stops reading as active and frees its name. `0` = missing or deleted (404). The DEFAULT pool is a `409`
     * ([CAPACITY_POOL_DEFAULT_PROBLEM]; that also keeps the last pool); a pool an ACTIVE project, an ACTIVE milestone override or a
     * positive share of an ACTIVE capacity period (past periods included) still names is a `409` ([CAPACITY_POOL_IN_USE_PROBLEM], the
     * counts in the detail). Both are decided under [lockRegistry], after which no write that names the pool is in flight.
     */
    suspend fun delete(id: UInt): Int = suspendTransaction(database) {
        val target = lockRegistry().firstOrNull { it[CapacityPools.id].value == id } ?: return@suspendTransaction 0
        if (target[CapacityPools.isDefault]) {
            throw ConflictException(
                "The default capacity pool cannot be deleted; make another pool the default first",
                CAPACITY_POOL_DEFAULT_PROBLEM,
            )
        }
        val usage = usageOf(id)
        if (usage.total > 0) {
            throw ConflictException(
                "Capacity pool is still in use by ${usage.projects} project(s), ${usage.milestones} milestone override(s) " +
                    "and ${usage.periods} capacity period(s)",
                CAPACITY_POOL_IN_USE_PROBLEM,
            )
        }
        CapacityPools.update({ (CapacityPools.id eq id) and CapacityPools.active() }) {
            it[markedAsDeleted] = true
            it[updatedAt] = nowMillis()
        }
    }

    /** The ACTIVE rows naming [poolId]: projects and milestone overrides from `planning/`, periods from the stored splits. */
    private suspend fun usageOf(poolId: UInt): CapacityPoolUsage {
        val plan = capacityPoolPlanUsage(poolId)
        val periods = TeamCapacityService.CapacityPeriods
        val key = poolId.toString()
        val sharing = periods.select(periods.poolSplit).where { periods.active() }
            .map { it[periods.poolSplit] }
            .toList()
            .count { positiveShare(it, key) }
        return CapacityPoolUsage(plan.projects, plan.milestones, sharing)
    }

    /**
     * Locks every ACTIVE pool row, ascending id, `FOR NO KEY UPDATE` (the registry's one entry; no write changes a key), and answers the
     * rows as locked. A pool another transaction deleted meanwhile is simply absent: the caller's 404.
     */
    private suspend fun lockRegistry(): List<ResultRow> =
        CapacityPools.selectAll().where { CapacityPools.active() }
            .orderBy(CapacityPools.id to SortOrder.ASC)
            .forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate)
            .toList()

    private fun ResultRow.toResponse() = CapacityPoolResponse(
        id = this[CapacityPools.id].value,
        name = this[CapacityPools.name],
        description = this[CapacityPools.description],
        isDefault = this[CapacityPools.isDefault],
        createdAt = this[CapacityPools.createdAt],
        updatedAt = this[CapacityPools.updatedAt],
    )
}

/** Whether the stored split [json] gives the pool [key] a share above zero (an absent key is 0 %). */
internal fun positiveShare(json: String, key: String): Boolean {
    val share = (Json.parseToJsonElement(json) as? JsonObject)?.get(key) as? JsonPrimitive ?: return false
    return (share.intOrNull ?: 0) > 0
}
