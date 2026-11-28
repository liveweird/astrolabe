package ch.nokillswit.planning

import java.math.BigDecimal

/*
 * One capacity pool's lane of the scheduling ledger (2.0.0; `scheduling.md` "Placement", `capacity-pools.md` "Placement"). The ledger
 * has ONE day axis, ONE WIP count and ONE WIP limit per day for the whole team (the limit is team-total); a lane holds what is the
 * POOL's: the daily capacity of its share, the exact load booked against it day by day and week by week, and the search for a slot.
 * A milestone is tested against its own effective pool's lane only: there is no borrowing between pools. Pure, exact [Fraction]s.
 */

internal const val NO_LIMIT = Int.MAX_VALUE

/**
 * What every lane of one ledger shares: the working-day axis (`position i` is the working-day index [lo]` + i`), each position's ISO
 * week ordinal, the WIP limit in force that day ([NO_LIMIT] without one, or on a day no period takes work) and the milestones in
 * progress ([wip]; a milestone counts once whatever its pool).
 */
internal class LedgerAxis(val lo: Long, val size: Int, val weekOf: IntArray, val limit: IntArray, val wip: IntArray)

/**
 * The lane of one pool. [dailyCapOf] gives each position's daily capacity of this pool (`mdPerWeek x percent / 100 / 5`) or null when
 * the pool cannot take work there (no period, no capacity or WIP, or a share of 0 %); [weekCap] is the exact capacity of the pool in
 * each ledger week over ALL the week's working days (the view's per-pool week capacity, unrounded). A candidate must fit TWO levels in
 * this lane: every day (`used + rate <= dailyCap`, WIP place) and every ISO week it touches (`weekUsed + rate x its days <= weekCap`).
 */
internal class LedgerLane(private val axis: LedgerAxis, dailyCapOf: (Int) -> Fraction?, private val weekCap: Array<Fraction>) {
    private val size = axis.size
    private val usable = BooleanArray(size)
    private val dailyCap = Array(size) { Fraction.ZERO }
    private val share = Array(size) { Fraction.ZERO }
    private val used = Array(size) { Fraction.ZERO }
    private val weekUsed = Array(weekCap.size) { Fraction.ZERO }

    /** `nextUsable[i]` = the first usable position at or after `i` (`size` = none); `stretchEnd[i]` the end of `i`'s usable run. */
    private val nextUsable = IntArray(size + 1) { size }
    private val stretchEnd = IntArray(size)

    /** The greatest share from `i` to the end of its usable run: the exact pruning bound of [hopelessFrom]. */
    private val sufMaxShare = Array(size) { Fraction.ZERO }

    init {
        for (i in 0 until size) {
            val cap = dailyCapOf(i) ?: continue
            usable[i] = true
            dailyCap[i] = cap
            share[i] = axis.limit[i].takeIf { it != NO_LIMIT }?.let { cap.over(it) } ?: cap
        }
        for (i in size - 1 downTo 0) {
            nextUsable[i] = if (usable[i]) i else nextUsable[i + 1]
            if (!usable[i]) continue
            val continues = i + 1 < size && usable[i + 1]
            stretchEnd[i] = if (continues) stretchEnd[i + 1] else i
            sufMaxShare[i] = if (continues && sufMaxShare[i + 1] > share[i]) sufMaxShare[i + 1] else share[i]
        }
    }

    /** Books [rate] more load on ledger position [position] of this lane. */
    fun bookDay(position: Int, rate: Fraction) {
        used[position] = used[position] + rate
    }

    /** Books [rate] more load on the ISO week [week], for EVERY day of a booking, also those before the first candidate day. */
    fun bookWeek(week: Int, rate: Fraction) {
        if (week in weekUsed.indices) weekUsed[week] = weekUsed[week] + rate
    }

    /**
     * The earliest fit in this lane for an estimate of [estimate] man-days starting at working-day index [from] or later: the first
     * start whose span has [n][Slot] usable days (the smallest `n` with `E <= n * min share`, 1 for a 0 MD estimate), whose every day
     * has a WIP place and room for the even rate `E / n`, and (when [endAtLeast] is set) whose last day reaches that index. Null =
     * nothing fits before the horizon. A start that cannot hold any span of its stretch is skipped with its whole run (exact: a later
     * start has fewer days and a no greater share); every other conflict moves the start by ONE working day, because the span length
     * (and so the rate) depends on the start.
     */
    fun findSlot(from: Long, estimate: BigDecimal, endAtLeast: Long?): Slot? {
        if (endAtLeast != null && endAtLeast > axis.lo + size - 1) return null
        val e = exactOf(estimate)
        var i = (maxOf(from, axis.lo) - axis.lo).coerceAtMost(size.toLong()).toInt()
        while (i < size) {
            i = nextUsable[i]
            if (i >= size) return null
            if (hopelessFrom(i, e)) {
                i = stretchEnd[i] + 1
                continue
            }
            slotAt(i, e, endAtLeast)?.let { return it }
            i++
        }
        return null
    }

    private fun isZero(e: Fraction) = e.num.signum() == 0

    /** No span starting at or after [i] in its run can carry [e]: even every remaining day at the run's best share is too little. */
    private fun hopelessFrom(i: Int, e: Fraction): Boolean = !isZero(e) && e > sufMaxShare[i].scaledBy(stretchEnd[i] - i + 1)

    /** The cheap exact tests on the first day, which every span starting at [i] covers. */
    private fun blockedAt(i: Int, e: Fraction): Boolean {
        val week = axis.weekOf[i]
        return axis.wip[i] >= axis.limit[i] || (!isZero(e) && (used[i] >= dailyCap[i] || weekUsed[week] >= weekCap[week]))
    }

    private fun slotAt(i: Int, e: Fraction, endAtLeast: Long?): Slot? {
        if (blockedAt(i, e)) return null
        val n = daysFor(i, e) ?: return null
        val last = i + n - 1
        if (endAtLeast != null && axis.lo + last < endAtLeast) return null
        val rate = e.over(n)
        val fits = (i..last).all { axis.wip[it] < axis.limit[it] && (isZero(e) || rate <= dailyCap[it] - used[it]) }
        return if (fits && (isZero(e) || weeksFit(i, last, rate))) Slot(axis.lo + i, axis.lo + last, rate) else null
    }

    /** Whether the rate fits every ISO week the span [i]..[last] touches: `weekUsed + rate * (its days in the week) <= weekCap`. */
    private fun weeksFit(i: Int, last: Int, rate: Fraction): Boolean {
        var day = i
        while (day <= last) {
            val week = axis.weekOf[day]
            var days = 0
            while (day <= last && axis.weekOf[day] == week) {
                days++
                day++
            }
            if (rate.scaledBy(days) > weekCap[week] - weekUsed[week]) return false
        }
        return true
    }

    /** The smallest `n` such that `e <= n * min(share[i..i+n-1])` over consecutive usable days; null if the run ends first. */
    private fun daysFor(i: Int, e: Fraction): Int? {
        if (isZero(e)) return 1
        var minShare = share[i]
        var day = i
        while (true) {
            val n = day - i + 1
            if (e <= minShare.scaledBy(n)) return n
            day++
            if (day >= size || !usable[day]) return null
            if (share[day] < minShare) minShare = share[day]
        }
    }
}
