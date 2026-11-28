package ch.nokillswit.teams

import ch.nokillswit.authz.NotFoundException
import ch.nokillswit.authz.orNotFound
import ch.nokillswit.infra.db.active
import ch.nokillswit.infra.db.lockActiveForWrite
import ch.nokillswit.infra.db.nowMillis
import ch.nokillswit.teams.TeamCapacityService.CapacityPeriods
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.toList
import org.jetbrains.exposed.v1.core.and
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.core.inList
import org.jetbrains.exposed.v1.r2dbc.R2dbcDatabase
import org.jetbrains.exposed.v1.r2dbc.select
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction
import org.jetbrains.exposed.v1.r2dbc.update
import java.time.LocalDate

/*
 * The split's side of the capacity periods (`capacity-pools.md` "The split"): the pure inherit rule, its readers, and the split-only
 * write (`PUT /capacity-periods/{id}/pool-split`), which is its own transaction because it must NEVER change a period's `source`.
 */

/** A period's start and its split: the input of the inherit rule ([periodId] when it is a stored period, null for a new one). */
internal data class DatedSplit(val effectiveFrom: LocalDate, val split: PoolSplit, val periodId: UInt? = null)

/** A stored period's Flow sprint with its start and split: what a moved sprint's new period carries ([carriedSplits]). */
internal data class SprintSplit(val flowSprintId: Long, val effectiveFrom: LocalDate, val split: PoolSplit)

/** The split in force just before [from]: that of the latest period starting strictly before it; null when none does. */
internal fun splitBefore(periods: Collection<DatedSplit>, from: LocalDate): PoolSplit? =
    periods.filter { it.effectiveFrom < from }.maxByOrNull { it.effectiveFrom }?.split

/**
 * The split each new period carries over from the period it REPLACES: a create for Flow sprint `s` takes the split of the latest period of
 * [replaced] with sprint `s` (a sprint that moved is a remove plus a create, and the manager's split must survive it). [creates] are the
 * (date, sprint id) of the new periods; a create without a match is absent from the answer and inherits ([chainedSplits]).
 */
internal fun carriedSplits(creates: List<Pair<LocalDate, Long>>, replaced: List<SprintSplit>): Map<LocalDate, PoolSplit> {
    val bySprint = replaced.sortedBy { it.effectiveFrom }.associate { it.flowSprintId to it.split }
    return creates.mapNotNull { (date, sprint) -> bySprint[sprint]?.let { date to it } }.toMap()
}

/**
 * The split each new period starting on [dates] gets, chained in date order: the one in [carried] for its date, else the split in force
 * just before it among [existing] and the new periods before it, else [default]. A batch of creates therefore carries one split forward.
 */
internal fun chainedSplits(
    existing: List<DatedSplit>,
    dates: List<LocalDate>,
    default: PoolSplit,
    carried: Map<LocalDate, PoolSplit> = emptyMap(),
): Map<LocalDate, PoolSplit> {
    val known = existing.toMutableList()
    val chained = LinkedHashMap<LocalDate, PoolSplit>()
    for (date in dates.sorted()) {
        val split = carried[date] ?: splitBefore(known, date) ?: default
        chained[date] = split
        known += DatedSplit(date, split)
    }
    return chained
}

/** The team's ACTIVE periods with their splits; the caller's transaction, under the team row lock. */
internal suspend fun datedSplitsOf(teamId: UInt): List<DatedSplit> = activeCapacityPeriods(teamId)
    .map { DatedSplit(it[CapacityPeriods.effectiveFrom], decodePoolSplit(it[CapacityPeriods.poolSplit]), it[CapacityPeriods.id].value) }
    .toList()

/**
 * The split a NEW period of [teamId] starting on [from] stores, in the caller's transaction after the team row is locked: the one
 * [sent], else the one in force just before [from], else 100 % to the DEFAULT pool. Names every pool it answers in ONE
 * `requireActivePools` call (the default too when it is the answer), so the pool rows are locked before the insert.
 */
internal suspend fun splitForNewPeriod(teamId: UInt, from: LocalDate, sent: PoolSplit?): PoolSplit {
    val chosen = sent ?: splitBefore(datedSplitsOf(teamId), from)
    val default = requireActivePools(chosen?.keys.orEmpty(), includeDefault = chosen == null)
    return chosen ?: mapOf(checkNotNull(default) to SPLIT_TOTAL)
}

/** One period whose split a write changed: what it held and what it holds now. */
data class CapacitySplitChange(val periodId: UInt, val from: PoolSplit, val to: PoolSplit)

/** What a split write changed: the team and the periods it actually wrote (empty = a no-op, nothing written). */
data class CapacitySplitOutcome(val teamId: UInt, val changes: List<CapacitySplitChange>)

/**
 * `PUT /capacity-periods/{id}/pool-split` ([TeamCapacityService.changePoolSplit] delegates here): ONE transaction that locks the team row
 * (gone = 404), re-reads the period under it (gone = 404), re-runs the guard (403), names the new pools (`requireActivePools`, `400` for
 * an unknown or deleted one), then writes `pool_split` and `updated_at` of the period - and, with `applyToLater`, of every later ACTIVE
 * period of the team. **`source` and the sprint are never touched**, so a Flow period stays Flow's. A period that already holds the split
 * is not written; if none changes the write is a no-op. The connector listeners are not involved: no figure they compare moves.
 */
internal class TeamCapacitySplitStore(private val database: R2dbcDatabase) {
    suspend fun change(id: UInt, split: PoolSplit, applyToLater: Boolean, guard: TeamGuard): CapacitySplitOutcome =
        suspendTransaction(database) {
            requireValidPoolSplit(split)
            val teamId = CapacityPeriods.select(CapacityPeriods.teamId)
                .where { (CapacityPeriods.id eq id) and CapacityPeriods.active() }
                .toList().singleOrNull()?.get(CapacityPeriods.teamId)?.value
                .orNotFound(PERIOD_NOT_FOUND)
            if (!TeamService.Teams.lockActiveForWrite(teamId)) throw NotFoundException("$PERIOD_NOT_FOUND not found")
            val periods = activeCapacityPeriods(teamId).toList()
            val target = periods.firstOrNull { it[CapacityPeriods.id].value == id }.orNotFound(PERIOD_NOT_FOUND)
            guard(teamId)
            requireActivePools(split.keys)
            val from = target[CapacityPeriods.effectiveFrom]
            val changes = periods
                .filter { if (applyToLater) it[CapacityPeriods.effectiveFrom] >= from else it[CapacityPeriods.id].value == id }
                .map { it[CapacityPeriods.id].value to decodePoolSplit(it[CapacityPeriods.poolSplit]) }
                .filter { it.second != split }
                .map { CapacitySplitChange(it.first, it.second, split) }
            if (changes.isNotEmpty()) {
                CapacityPeriods.update({ CapacityPeriods.id inList changes.map { it.periodId } }) {
                    it[poolSplit] = encodePoolSplit(split)
                    it[updatedAt] = nowMillis()
                }
            }
            CapacitySplitOutcome(teamId, changes)
        }
}

private const val PERIOD_NOT_FOUND = "Capacity period"
