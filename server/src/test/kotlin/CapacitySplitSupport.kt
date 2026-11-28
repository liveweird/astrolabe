package ch.nokillswit

import ch.nokillswit.teams.CapacityPoolSplitRequest
import ch.nokillswit.teams.PoolShare
import ch.nokillswit.teams.PoolSplit
import ch.nokillswit.teams.decodePoolSplit
import ch.nokillswit.teams.encodePoolSplit
import io.ktor.client.HttpClient
import io.ktor.client.statement.HttpResponse

/** Helpers of the capacity period split tests (`TeamCapacityTest`, `TeamCapacityPoolSplitTest`, `CapacityImportApplyTest`). */

/** The stored split of period [periodId], read straight from the table. */
fun storedSplit(periodId: UInt): PoolSplit =
    decodePoolSplit(jbScalar("SELECT pool_split::text FROM team_capacity_periods WHERE id = ?", periodId.toInt()) { it.getString(1) })

/** Writes [split] to period [periodId] past every guard (the raw column, for a fixture). */
fun seedSplit(periodId: UInt, split: PoolSplit) {
    jbSql("UPDATE team_capacity_periods SET pool_split = ?::jsonb WHERE id = ?", encodePoolSplit(split), periodId.toInt())
}

/** `updated_at` of period [periodId]: a write that changed it is visible here. */
fun periodUpdatedAt(periodId: UInt): Long =
    jbScalar("SELECT updated_at FROM team_capacity_periods WHERE id = ?", periodId.toInt()) { it.getLong(1) }

/** The request entries of a split: `shares(a to 75, b to 25)`. */
fun shares(vararg pairs: Pair<UInt, Int>): List<PoolShare> = pairs.map { PoolShare(it.first, it.second) }

/** `PUT /capacity-periods/{id}/pool-split`. */
suspend fun HttpClient.putSplit(periodId: UInt, pools: List<PoolShare>, applyToLater: Boolean = false): HttpResponse =
    putJson("/api/v1/capacity-periods/$periodId/pool-split", CapacityPoolSplitRequest(pools, applyToLater))

/**
 * Runs [block] with [count] fresh ACTIVE pools (ids ascending in the order given) and afterwards soft-deletes every capacity period still
 * naming one of them and the pools themselves, so the shared registry and the shared table are left as they were found.
 */
suspend fun <T> withPools(count: Int, block: suspend (List<UInt>) -> T): T {
    val ids = List(count) { TestPools.seed() }
    try {
        return block(ids)
    } finally {
        ids.forEach { jbSql("UPDATE team_capacity_periods SET marked_as_deleted = TRUE WHERE jsonb_exists(pool_split, ?)", it.toString()) }
        ids.forEach(TestPools::remove)
    }
}
