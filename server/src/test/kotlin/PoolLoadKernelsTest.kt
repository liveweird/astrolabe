package ch.nokillswit

import ch.nokillswit.infra.time.WorkingCalendar
import ch.nokillswit.planning.CapacityPeriod
import ch.nokillswit.planning.DaySpan
import ch.nokillswit.planning.LoadItem
import ch.nokillswit.planning.PoolWeekLoad
import ch.nokillswit.planning.WeekLoad
import ch.nokillswit.planning.toView
import ch.nokillswit.teams.poolFigures
import java.math.BigDecimal
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The per-pool weekly load (`capacity-pools.md` "Load"), hand-counted. 2027-02-01 is a Monday; pools A (1) and B (2) (and C (3)), the
 * Monday-Friday calendar unless a case names a holiday. A pool's capacity is the sum over the working days of
 * `mdPerWeek x percent / 100 / 5`, rounded once; the total's and each pool's verdicts are independent (the rounding-edge cases).
 */
class PoolLoadKernelsTest {
    private val a = 1u
    private val b = 2u
    private val c = 3u

    private fun d(date: String) = LocalDate.parse(date)

    private fun md(value: String) = BigDecimal(value)

    private fun item(start: String, end: String, estimate: String, pool: UInt) =
        LoadItem(DaySpan(d(start), d(end)), md(estimate), pool)

    private fun period(from: String, mdPerWeek: String, vararg split: Pair<UInt, Int>) =
        CapacityPeriod(d(from), md(mdPerWeek), null, mapOf(*split))

    private val week = DaySpan(d("2027-02-01"), d("2027-02-07"))

    private fun oneWeek(
        items: List<LoadItem>,
        periods: List<CapacityPeriod>,
        window: DaySpan = week,
        calendar: WorkingCalendar = WorkingCalendar.MON_FRI,
    ) =
        ch.nokillswit.planning.weeklyLoad(items, periods, window, calendar).single()

    private fun WeekLoad.pool(id: UInt): PoolWeekLoad = pools.single { it.poolId == id }

    @Test
    fun `10 a week at 75-25 - the total is exactly full, pool A is over its 7_50 by 0_50 and B has room`() {
        val row = oneWeek(
            listOf(item("2027-02-01", "2027-02-05", "8", a), item("2027-02-01", "2027-02-05", "2", b)),
            listOf(period("2027-02-01", "10", a to 75, b to 25)),
        )
        assertEquals(md("10.00"), row.load)
        assertEquals(md("10.00"), row.capacity)
        assertFalse(row.overloaded)
        assertNull(row.overloadMd)
        assertEquals(listOf(a, b), row.pools.map { it.poolId })
        assertEquals(PoolWeekLoad(a, md("8.00"), md("7.50"), true, md("0.50")), row.pool(a))
        assertEquals(PoolWeekLoad(b, md("2.00"), md("2.50"), false, null), row.pool(b))
        assertTrue(row.warnsOverload, "a pool over is a week over, whatever the total says")
        val wire = row.toView()
        assertNull(wire.poolId)
        assertEquals(listOf(a, b), wire.pools?.map { it.poolId })
        assertEquals(true, wire.poolOverloaded)
        assertEquals(0.5, wire.pools?.first()?.overloadMd)
        assertNull(wire.pools?.last()?.overloadMd, "overloadMd is absent unless the pool is over")
    }

    @Test
    fun `a split that changes on Thursday prorates each pool by working days - A 8_00, B 2_00, the total 10_00`() {
        val row = oneWeek(
            emptyList(),
            listOf(period("2027-02-01", "10", a to 100), period("2027-02-04", "10", a to 50, b to 50)),
        )
        // Monday to Wednesday 3 x 10 / 5 = 2 a day all A; Thursday and Friday 2 x (10 x 50 / 500 = 1) each.
        assertEquals(md("10.00"), row.capacity)
        assertEquals(md("8.00"), row.pool(a).capacity)
        assertEquals(md("2.00"), row.pool(b).capacity)
        assertEquals(listOf(md("0.00"), md("0.00")), row.pools.map { it.load })
        assertFalse(row.warnsOverload)
    }

    @Test
    fun `load in a pool that has no share is over a capacity of 0_00 while the total is fine`() {
        val row = oneWeek(listOf(item("2027-02-02", "2027-02-02", "1", b)), listOf(period("2027-02-01", "10", a to 100)))
        assertEquals(md("1.00"), row.load)
        assertEquals(md("10.00"), row.capacity)
        assertFalse(row.overloaded)
        assertEquals(PoolWeekLoad(b, md("1.00"), md("0.00"), true, md("1.00")), row.pool(b))
        assertEquals(PoolWeekLoad(a, md("0.00"), md("10.00"), false, null), row.pool(a))
        assertTrue(row.warnsOverload)
    }

    @Test
    fun `without a period one pool is in play on the wire as poolId, its capacity null and never flagged`() {
        val row = oneWeek(listOf(item("2027-02-01", "2027-02-05", "3", b)), emptyList())
        assertNull(row.capacity)
        assertEquals(listOf(PoolWeekLoad(b, md("3.00"), null, false, null)), row.pools)
        assertFalse(row.warnsOverload)
        val wire = row.toView()
        assertEquals(b, wire.poolId)
        assertNull(wire.pools)
        assertNull(wire.poolOverloaded)
    }

    @Test
    fun `one pool at 100 percent is one pool whose figures are the week's own`() {
        val row = oneWeek(listOf(item("2027-02-01", "2027-02-05", "12", a)), listOf(period("2027-02-01", "10", a to 100)))
        assertTrue(row.overloaded)
        assertEquals(listOf(PoolWeekLoad(a, row.load, row.capacity, true, row.overloadMd)), row.pools)
        val wire = row.toView()
        assertEquals(a, wire.poolId)
        assertNull(wire.pools)
        assertNull(wire.poolOverloaded, "a single-pool week says nothing more than overloaded")
    }

    @Test
    fun `a week with neither load nor a period has no pool in play`() {
        val row = oneWeek(emptyList(), emptyList())
        assertTrue(row.pools.isEmpty())
        assertNull(row.toView().poolId)
    }

    @Test
    fun `7_25 a week at 33-33-34 is 2_39, 2_39 and 2_47, the figures the period response states`() {
        val split = mapOf(a to 33, b to 33, c to 34)
        val row = oneWeek(emptyList(), listOf(period("2027-02-01", "7.25", a to 33, b to 33, c to 34)))
        assertEquals(listOf(md("2.39"), md("2.39"), md("2.47")), row.pools.map { it.capacity })
        assertEquals(md("7.25"), row.capacity)
        // The same figures as the period response's per-pool mdPerWeek (a week with no holiday).
        assertEquals(listOf(2.39, 2.39, 2.47), poolFigures(md("7.25"), split).map { it.mdPerWeek })
    }

    @Test
    fun `the pool capacity is the kernel's own sum, never the rounded period figure - 10_01 at 50-50 in a holiday week`() {
        // Wednesday 2027-01-06 is a holiday: 4 covered working days. Total 4 x 10.01 / 5 = 8.008 -> 8.01. A pool 4 x 1.001 = 4.004 -> 4.00,
        // whereas the period response's rounded 5.01 x 4 / 5 would read 4.008 -> 4.01.
        val calendar = WorkingCalendar(mapOf(d("2027-01-06") to "Epiphany"))
        val row = oneWeek(
            emptyList(),
            listOf(period("2027-01-04", "10.01", a to 50, b to 50)),
            window = DaySpan(d("2027-01-04"), d("2027-01-10")),
            calendar = calendar,
        )
        assertEquals(md("8.01"), row.capacity)
        assertEquals(listOf(md("4.00"), md("4.00")), row.pools.map { it.capacity })
        assertEquals(listOf(5.01, 5.01), poolFigures(md("10.01"), mapOf(a to 50, b to 50)).map { it.mdPerWeek })
    }

    @Test
    fun `at a rounding edge the pools add up to more than the total, and the total may read over while no pool is`() {
        // 10.01 at 50/50: each pool 5.005 -> 5.01, together 10.02 against the total's 10.01. 5.01 + 5.01 of load is 10.02: the total is
        // over by 0.01, each pool is exactly at its capacity.
        val row = oneWeek(
            listOf(item("2027-02-01", "2027-02-05", "5.01", a), item("2027-02-01", "2027-02-05", "5.01", b)),
            listOf(period("2027-02-01", "10.01", a to 50, b to 50)),
        )
        assertEquals(md("10.01"), row.capacity)
        assertEquals(listOf(md("5.01"), md("5.01")), row.pools.map { it.capacity })
        assertTrue(row.overloaded)
        assertEquals(md("0.01"), row.overloadMd)
        assertTrue(row.pools.none { it.overloaded })
        assertNull(row.toView().poolOverloaded)
    }

    @Test
    fun `and the reverse - the total reads full while a pool is over by 0_01`() {
        // The holiday week above: total capacity 8.01, pool capacities 4.00 and 4.00. Loads 4.00 and 4.01 make 8.01: the total is
        // exactly full, pool B is over by 0.01.
        val calendar = WorkingCalendar(mapOf(d("2027-01-06") to "Epiphany"))
        val row = oneWeek(
            listOf(item("2027-01-04", "2027-01-08", "4", a), item("2027-01-04", "2027-01-08", "4.01", b)),
            listOf(period("2027-01-04", "10.01", a to 50, b to 50)),
            window = DaySpan(d("2027-01-04"), d("2027-01-10")),
            calendar = calendar,
        )
        assertEquals(md("8.01"), row.load)
        assertFalse(row.overloaded)
        assertEquals(PoolWeekLoad(b, md("4.01"), md("4.00"), true, md("0.01")), row.pool(b))
        assertFalse(row.pool(a).overloaded)
        assertTrue(row.warnsOverload)
        assertEquals(true, row.toView().poolOverloaded)
    }

    @Test
    fun `an item that spans two weeks counts against its pool in each of them`() {
        val rows = ch.nokillswit.planning.weeklyLoad(
            listOf(item("2027-02-03", "2027-02-09", "10", b)),
            listOf(period("2027-02-01", "10", a to 50, b to 50)),
            DaySpan(d("2027-02-01"), d("2027-02-14")),
            WorkingCalendar.MON_FRI,
        )
        assertEquals(listOf(md("6.00"), md("4.00")), rows.map { it.pool(b).load })
        assertEquals(listOf(md("0.00"), md("0.00")), rows.map { it.pool(a).load })
        assertEquals(listOf(md("5.00"), md("5.00")), rows.map { it.pool(b).capacity })
        assertEquals(listOf(true, false), rows.map { it.pool(b).overloaded })
    }
}
