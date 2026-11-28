package ch.nokillswit.planning

import ch.nokillswit.infra.time.WORKING_DAYS_PER_WEEK
import ch.nokillswit.infra.time.WorkingCalendar
import ch.nokillswit.teams.SPLIT_TOTAL
import java.math.BigDecimal
import java.math.BigInteger
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.IdentityHashMap

/*
 * The scheduling kernel's per-day ledger (v0.8.0; `scheduling.md` "The auto-proposal"): for every working day from the team's first
 * USABLE day to the horizon, the daily capacity, the WIP limit, the exact share, and what the milestones placed so far already use;
 * and, per ISO week, the exact capacity of ALL its working days against the exact load booked on all of them (days before the first
 * candidate day included), so a proposal never adds load to a week the team view would show overloaded.
 * Since 2.0.0 the capacity side is one LANE per capacity pool ([LedgerLane], `ScheduleLedgerLane.kt`) over one shared axis and one
 * shared WIP count: a milestone is tested and booked against its effective pool's lane only (no borrowing), while the WIP limit stays
 * one count across the team's pools.
 * Pure (the calendar and the periods are parameters). All arithmetic is exact [Fraction]s; days are working-day INDEXES of the
 * [WorkingCalendar], so a holiday simply is not a day and consecutive indexes are consecutive working days.
 */

private const val DAYS_PER_WEEK = 7L

/** A placed span: the first and last working-day INDEX and the even daily rate (`E / n`) it adds. */
internal class Slot(val first: Long, val last: Long, val rate: Fraction)

/** [estimate] as an exact fraction (a negative scale is normalised first, as the load kernel's share does). */
internal fun exactOf(estimate: BigDecimal): Fraction {
    val value = if (estimate.scale() < 0) estimate.setScale(0) else estimate
    return Fraction.reduced(value.unscaledValue(), BigInteger.TEN.pow(value.scale()))
}

/** This fraction spread over [days] days (`this / days`). */
internal fun Fraction.over(days: Int): Fraction = Fraction.reduced(num, den * BigInteger.valueOf(days.toLong()))

/** This fraction times [days], unreduced: only ever compared. */
internal fun Fraction.scaledBy(days: Int): Fraction = Fraction(num * BigInteger.valueOf(days.toLong()), den)

/** This fraction times [percent] over 100: a pool's share of it (`this` itself at 100, the single-pool case, with no arithmetic). */
internal fun Fraction.percentOf(percent: Int): Fraction =
    if (percent == SPLIT_TOTAL) {
        this
    } else {
        Fraction.reduced(num * BigInteger.valueOf(percent.toLong()), den * BigInteger.valueOf(SPLIT_TOTAL.toLong()))
    }

/**
 * Whether a day under this period can take proposed work: some capacity, and a WIP limit that admits at least one milestone; with a
 * [poolId], also a share of that pool above 0 %.
 */
private fun CapacityPeriod.takesWork(poolId: UInt?): Boolean =
    mdPerWeek.signum() > 0 && (wipLimit ?: 1) > 0 && (poolId == null || (split[poolId] ?: 0) > 0)

/**
 * The first USABLE working day on or after [from] (a working day in a period with capacity above zero, and, with a [poolId], a share of
 * that pool above 0 %), or null when there is none at all (no period, or on hold, or the pool without a share, from [from] on).
 * O(periods): it jumps across a stretch without capacity to the next period's start, never day by day. [periods] must be ordered by
 * `effectiveFrom`.
 */
internal fun usableDayOnOrAfter(
    from: LocalDate,
    periods: List<CapacityPeriod>,
    calendar: WorkingCalendar,
    poolId: UInt? = null,
): LocalDate? {
    var day = calendar.nextWorkingDayOnOrAfter(from)
    while (true) {
        if (periodOn(day, periods)?.takesWork(poolId) == true) return day
        val next = periods.firstOrNull { it.effectiveFrom.isAfter(day) && it.takesWork(poolId) } ?: return null
        day = calendar.nextWorkingDayOnOrAfter(next.effectiveFrom)
    }
}

/**
 * The ledger of the working days `[firstUsable, firstUsable + horizonWeeks weeks)` for the pools [poolIds] (every pool a milestone of
 * the team names). On a day a period takes work (capacity and WIP above zero) the axis carries the WIP limit in force; each lane
 * carries its pool's `dailyCap(d) = mdPerWeek x percent / 100 / 5` (`/ 5` is the fixed divisor of [weekCapacity]) and
 * `share(d)` = that over the WIP limit (the whole capacity when there is none); a pool with no share on a day cannot take work there.
 * The shared `wip` and each lane's `used` (exact [Fraction]s) start at zero; [add] books a milestone's days. A day is unusable for a
 * lane (no capacity, on hold, no share) and ends every span of that lane that would run into it. A candidate must fit TWO levels in
 * its own lane: every day (`used + rate <= dailyCap`, WIP place) and every ISO week it touches (`weekUsed + rate * its days there <=
 * weekCap`, the sums of the view's own per-pool week figures, exact). The per-week level matters when fixed load overbooks a day or
 * sits on a day without capacity: the daily test alone would let the week overflow. There is NO team-total check on purpose: a pool's
 * fixed excess is that pool's own overload and must not eat another pool's room. So the proposal is never over for a pool; the total
 * can read over only in a week where some pool's fixed or held load already breaks its own lane, which that pool's overload flags.
 */
internal class ScheduleLedger(
    firstUsable: LocalDate,
    private val periods: List<CapacityPeriod>,
    private val calendar: WorkingCalendar,
    horizonWeeks: Int,
    poolIds: Set<UInt>,
) {
    /** The working-day index of the first usable day: ledger position `i` is the index `lo + i`. */
    val lo: Long = calendar.workingDayIndex(firstUsable)
    private val axis: LedgerAxis
    private val lanes: Map<UInt, LedgerLane>

    /** The ISO weeks: [weekOf] is the ordinal of a position's week; the lanes' `weekCap`/`weekUsed` cover ALL the week's working days. */
    private val firstMonday: LocalDate = mondayOf(firstUsable)

    /** The last working-day index of the last ledger week (a fixed booking after the horizon, inside that week, still loads it). */
    private val lastWeekIndex: Long

    init {
        require(horizonWeeks >= 1) { "horizonWeeks must be at least 1" }
        // A stored split totals 100 (V36's CHECK); an empty one would read every pool as having no share and silently place nothing.
        require(periods.all { it.split.isNotEmpty() }) { "a capacity period read by the scheduler carries its pool split" }
        val horizonEnd = firstUsable.plusWeeks(horizonWeeks.toLong()).minusDays(1)
        val size = (calendar.workingDayIndex(horizonEnd) - lo + 1).toInt()
        val weekOf = IntArray(size)
        val limit = IntArray(size) { NO_LIMIT }
        val takingWork = arrayOfNulls<CapacityPeriod>(size)
        for (i in 0 until size) {
            val day = calendar.workingDayOfIndex(lo + i)
            weekOf[i] = ChronoUnit.WEEKS.between(firstMonday, mondayOf(day)).toInt()
            val period = periodOn(day, periods)?.takeIf { it.takesWork(null) } ?: continue
            takingWork[i] = period
            limit[i] = period.wipLimit ?: NO_LIMIT
        }
        axis = LedgerAxis(lo, size, weekOf, limit, IntArray(size))
        val weeks = weekOf[size - 1] + 1
        lastWeekIndex = calendar.workingDayIndex(firstMonday.plusWeeks(weeks.toLong()).minusDays(1))
        val perDay = IdentityHashMap<CapacityPeriod, Fraction>()
        fun perDayOf(period: CapacityPeriod) = perDay.getOrPut(period) { exactOf(period.mdPerWeek).over(WORKING_DAYS_PER_WEEK.toInt()) }
        val inForce = (0 until weeks).map { weeksInForce(firstMonday.plusWeeks(it.toLong())) }
        lanes = poolIds.associateWith { poolId ->
            val dailyCapOf = { i: Int -> takingWork[i]?.let { p -> p.split[poolId]?.takeIf { it > 0 }?.let { perDayOf(p).percentOf(it) } } }
            val weekCap = Array(weeks) { week ->
                inForce[week].fold(Fraction.ZERO) { sum, p -> p.split[poolId]?.let { sum + perDayOf(p).percentOf(it) } ?: sum }
            }
            LedgerLane(axis, dailyCapOf, weekCap)
        }
    }

    /** The period in force on each working day of the week at [monday] that has one: the days the view's week capacity sums over. */
    private fun weeksInForce(monday: LocalDate): List<CapacityPeriod> =
        (0L until DAYS_PER_WEEK).map(monday::plusDays).filter(calendar::isWorkingDay).mapNotNull { periodOn(it, periods) }

    /**
     * Books the working-day indexes [first]..[last] against the lane of [poolId]: one more milestone in progress (the team's one WIP
     * count) and [rate] more load on each day inside the ledger, and [rate] more load on its ISO week for EVERY day, also those before
     * the first candidate day (the view counts them).
     */
    fun add(poolId: UInt, first: Long, last: Long, rate: Fraction) {
        val lane = lanes.getValue(poolId)
        val firstWeekIndex = calendar.workingDayIndex(firstMonday)
        for (index in maxOf(first, firstWeekIndex)..minOf(last, lastWeekIndex)) {
            lane.bookWeek(ChronoUnit.WEEKS.between(firstMonday, mondayOf(calendar.workingDayOfIndex(index))).toInt(), rate)
            if (index < lo || index >= lo + axis.size) continue
            val i = (index - lo).toInt()
            axis.wip[i] += 1
            lane.bookDay(i, rate)
        }
    }

    /** The earliest fit for [estimate] man-days from working-day index [from] in the lane of [poolId] ([LedgerLane.findSlot]). */
    fun findSlot(poolId: UInt, from: Long, estimate: BigDecimal, endAtLeast: Long?): Slot? =
        lanes.getValue(poolId).findSlot(from, estimate, endAtLeast)

    /** The date of working-day [index]. */
    fun dateOf(index: Long): LocalDate = calendar.workingDayOfIndex(index)
}
