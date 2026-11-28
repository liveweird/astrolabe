package ch.nokillswit.planning

import ch.nokillswit.infra.time.MAN_DAY_SCALE
import ch.nokillswit.infra.time.WORKING_DAYS_PER_WEEK
import ch.nokillswit.teams.SPLIT_TOTAL
import java.math.BigDecimal
import java.math.RoundingMode

/*
 * The per-pool half of the weekly load (`capacity-pools.md` "Load"): pure like `LoadKernels.kt`, ids only. Overload is per pool with no
 * borrowing, and the team's total stays beside it. The total's verdict and each pool's are computed INDEPENDENTLY from their own
 * capacities, each rounded once to two decimals, so at a rounding edge the pools may add up to more than the total (10.01 at 50/50:
 * 5.01 + 5.01), a total may read over by 0.01 while no pool is, and the reverse. Pool capacity is NEVER derived from a period
 * response's per-pool `mdPerWeek` (itself rounded): it is this kernel's own sum.
 */

/**
 * One pool's week: [load] and [capacity] rounded `HALF_UP` to two decimals, [overloaded] the comparison of the two ROUNDED figures,
 * [overloadMd] `load - capacity` only when overloaded. [capacity] is null exactly when the week's total capacity is (no period in force
 * on any working day: never flagged); a pool with load and no share in force reads 0.00 and flags ("on hold").
 */
data class PoolWeekLoad(
    val poolId: UInt,
    val load: BigDecimal,
    val capacity: BigDecimal?,
    val overloaded: Boolean,
    val overloadMd: BigDecimal?,
)

private val SHARE_DIVISOR = BigDecimal(SPLIT_TOTAL * WORKING_DAYS_PER_WEEK)

/**
 * The pools in play in a week, by id: every pool with a positive share in the period in force on some working day ([inForce], one
 * entry per such day) and every pool with load ([loads], the rounded week figure of each pool that has any exact load).
 * A pool's capacity is the sum over the working days of `mdPerWeek x percent / 100 / 5` (each term exact at scale 6 for a two-decimal
 * figure), rounded once.
 */
internal fun poolWeeks(loads: Map<UInt, BigDecimal>, inForce: List<CapacityPeriod>): List<PoolWeekLoad> {
    val inPlay = (loads.keys + inForce.flatMap { period -> period.split.filterValues { it > 0 }.keys }).sorted()
    return inPlay.map { poolId ->
        val load = loads[poolId] ?: BigDecimal.ZERO.setScale(MAN_DAY_SCALE)
        val capacity = poolCapacity(poolId, inForce)
        val overloaded = capacity != null && load > capacity
        PoolWeekLoad(poolId, load, capacity, overloaded, capacity?.takeIf { overloaded }?.let { load - it })
    }
}

private fun poolCapacity(poolId: UInt, inForce: List<CapacityPeriod>): BigDecimal? {
    if (inForce.isEmpty()) return null
    return inForce.fold(BigDecimal.ZERO) { sum, period ->
        sum + period.mdPerWeek.multiply(BigDecimal(period.split[poolId] ?: 0)).divide(SHARE_DIVISOR, SHARE_SCALE, RoundingMode.HALF_UP)
    }.setScale(MAN_DAY_SCALE, RoundingMode.HALF_UP)
}
