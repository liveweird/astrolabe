package ch.nokillswit.teams

import ch.nokillswit.infra.json.canonicalJson
import ch.nokillswit.infra.time.MAN_DAY_SCALE
import io.ktor.server.plugins.BadRequestException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import java.math.BigDecimal
import java.math.RoundingMode

/**
 * A capacity period's split between the capacity pools (V36, `capacity-pools.md` "The split"): the wire types, the validator and the
 * stored form. In memory a split is a [PoolSplit] (pool id to whole percent, only positive shares, totalling [SPLIT_TOTAL]); stored it is
 * the canonical JSON `{"<pool id>": <percent>}` (`team_capacity_periods.pool_split`).
 */
typealias PoolSplit = Map<UInt, Int>

/** What a split totals: the capacity is divided whole. */
const val SPLIT_TOTAL = 100

/** One pool's share in a request: a whole percent `1..100`; a pool left out has no share (0 %). */
@Serializable
data class PoolShare(val poolId: UInt, val percent: Int)

/** The body of `PUT /capacity-periods/{id}/pool-split`: the new split, for this period or for it and every later one of its team. */
@Serializable
data class CapacityPoolSplitRequest(val pools: List<PoolShare>, val applyToLater: Boolean = false)

/** One pool's share of a period as the server answers it: [mdPerWeek] is the period's figure at [percent], rounded to two decimals. */
@Serializable
data class CapacityPeriodPool(val poolId: UInt, val percent: Int, val mdPerWeek: Double)

/**
 * The split rules for a request, enforced by the route AND re-checked by the service ([requireValidPoolSplit]): at most one entry per
 * pool, each a whole percent `1..100`, the sum exactly [SPLIT_TOTAL] (so never empty). That the pools are ACTIVE is the service's, under
 * the pool row locks (`requireActivePools`); the CHECK of V36 is the backstop. Answers the split.
 */
fun validatePoolSplit(pools: List<PoolShare>): PoolSplit {
    if (pools.size > MAX_ACTIVE_CAPACITY_POOLS) throw BadRequestException("pools lists at most $MAX_ACTIVE_CAPACITY_POOLS pools")
    val split = pools.associate { it.poolId to it.percent }
    if (split.size != pools.size) throw BadRequestException("pools names a pool twice")
    requireValidPoolSplit(split)
    return split.toSortedMap()
}

/** The typed half of [validatePoolSplit], for a service caller: a `400`, never a CHECK violation's `500`. */
fun requireValidPoolSplit(split: PoolSplit) {
    if (split.size > MAX_ACTIVE_CAPACITY_POOLS) throw BadRequestException("pools lists at most $MAX_ACTIVE_CAPACITY_POOLS pools")
    if (split.values.any { it !in 1..SPLIT_TOTAL }) {
        throw BadRequestException("Each pool's percent must be a whole number from 1 to $SPLIT_TOTAL")
    }
    if (split.values.sum() != SPLIT_TOTAL) throw BadRequestException("The pool percents must add up to $SPLIT_TOTAL")
}

/** The stored form: canonical JSON, keys sorted (`{"<pool id>":<percent>}`). */
fun encodePoolSplit(split: PoolSplit): String =
    canonicalJson(JsonObject(split.entries.associate { it.key.toString() to JsonPrimitive(it.value) }))

/** The split a stored `pool_split` holds, by pool id ascending (the column's CHECK guarantees the shape). */
fun decodePoolSplit(json: String): PoolSplit =
    (Json.parseToJsonElement(json) as JsonObject).entries.associate { it.key.toUInt() to (it.value as JsonPrimitive).int }.toSortedMap()

/** The wire form of a period's split: every share with its man-days, `round2(mdPerWeek x percent / 100)` (HALF_UP), by pool id. */
fun poolFigures(mdPerWeek: BigDecimal, split: PoolSplit): List<CapacityPeriodPool> =
    split.entries.sortedBy { it.key }.map { (poolId, percent) ->
        val figure = mdPerWeek.multiply(BigDecimal(percent)).divide(BigDecimal(SPLIT_TOTAL), MAN_DAY_SCALE, RoundingMode.HALF_UP)
        CapacityPeriodPool(poolId, percent, figure.toDouble())
    }

/** The audit text of a split: `id:percent` pairs by pool id, comma-joined (`1:75,2:25`). */
fun poolSplitText(split: PoolSplit): String = split.entries.sortedBy { it.key }.joinToString(",") { "${it.key}:${it.value}" }
