package ch.nokillswit

import ch.nokillswit.infra.time.WorkingCalendar
import ch.nokillswit.planning.CapacityPeriod
import ch.nokillswit.planning.DaySpan
import ch.nokillswit.planning.OrderKey
import ch.nokillswit.planning.PlanMilestoneFact
import ch.nokillswit.planning.ScheduleInputs
import ch.nokillswit.planning.ScheduleKernels
import ch.nokillswit.planning.ScheduleProposalResult
import ch.nokillswit.planning.TeamScheduleItem
import ch.nokillswit.planning.Unplaced
import ch.nokillswit.planning.UnplacedReason
import java.math.BigDecimal
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The auto-proposal placing against a capacity pool's lane (`capacity-pools.md` "Placement"), hand-counted. 2027-02-01 is a Monday,
 * pools A (1) and B (2), capacity 10 MD/week from 2027-01-04 (2/day in total), `asOf` Sunday 01-31, `MON_FRI` unless a case says so.
 * A share of 75 % is 1.5 a day (7.5 a week), 25 % is 0.5 a day (2.5 a week). No borrowing: a milestone sees its own pool's lane only,
 * the WIP limit is one count for the whole team.
 */
class PoolPlacementTest {
    private val a = 1u
    private val b = 2u

    private fun d(text: String) = LocalDate.parse(text)

    private fun span(start: String, end: String = start) = DaySpan(d(start), d(end))

    private fun period(from: String, wip: Int?, vararg split: Pair<UInt, Int>, mdPerWeek: String = "10") =
        CapacityPeriod(d(from), BigDecimal(mdPerWeek), wip, mapOf(*split))

    private fun split7525(wip: Int? = null) = listOf(period("2027-01-04", wip, a to 75, b to 25))

    private fun item(id: UInt, pool: UInt, md: String, start: String? = null, end: String? = start, pos: Int? = id.toInt()) =
        TeamScheduleItem(
            id,
            1u,
            pool,
            start?.let { span(it, checkNotNull(end)) },
            BigDecimal(md),
            OrderKey(pos, null, "P1", 1u, start?.let(::d), end?.let(::d), "m%03d".format(id.toInt()), id),
        )

    private fun run(items: List<TeamScheduleItem>, periods: List<CapacityPeriod>, horizonWeeks: Int = 520): ScheduleProposalResult =
        ScheduleKernels.propose(
            ScheduleInputs(
                d("2027-01-31"),
                1u,
                items,
                periods,
                items.map { PlanMilestoneFact(it.id, it.projectId, 1u, it.span) },
                emptyList(),
                WorkingCalendar.MON_FRI,
                horizonWeeks,
            ),
        )

    /** `id -> "MM-DD..MM-DD"`. */
    private fun ScheduleProposalResult.spans(): Map<UInt, String> =
        placements.associate { it.milestoneId to "${it.to.start.toString().drop(5)}..${it.to.end.toString().drop(5)}" }

    @Test
    fun `two pools at 75-25 run side by side - a takes 1_5 a day, b 0_5 a day, and b is not pushed behind a`() {
        val items = listOf(item(1u, a, "3"), item(2u, b, "1"))
        // A: 3 MD at 1.5/day = 02-01..02-02. B: 1 MD at 0.5/day = two days, 02-01..02-02 (its own lane is empty).
        assertEquals(mapOf(1u to "02-01..02-02", 2u to "02-01..02-02"), run(items, split7525()).spans())
        // The same two milestones in ONE pool at 100 % share the 2/day: a takes 1.5, so b (rate 1 over one day) waits for 02-03.
        val sole = listOf(item(1u, a, "3"), item(2u, a, "1"))
        assertEquals(mapOf(1u to "02-01..02-02", 2u to "02-03..02-03"), run(sole, listOf(period("2027-01-04", null, a to 100))).spans())
    }

    @Test
    fun `there is no borrowing - 8 man-days in the 75 percent pool take six days and the idle 25 percent is not used`() {
        // E 8 at share 1.5: five days carry 7.5 < 8, six carry 9, so n = 6 and the rate is 4/3 (02-01..02-08). Across ONE pool at 100 %
        // the same 8 MD would be 4 days at 2/day. B's own 2 MD take 0.5/day over four days.
        val result = run(listOf(item(1u, a, "8"), item(2u, b, "2")), split7525())
        assertEquals(mapOf(1u to "02-01..02-08", 2u to "02-01..02-04"), result.spans())
        assertEquals(mapOf(1u to "02-01..02-04"), run(listOf(item(1u, a, "8")), listOf(period("2027-01-04", null, a to 100))).spans())
    }

    @Test
    fun `a milestone whose pool has no share at all is NO_CAPACITY, a zero man-day checkpoint included`() {
        val onlyA = listOf(period("2027-01-04", null, a to 100))
        val result = run(listOf(item(1u, b, "2"), item(2u, b, "0"), item(3u, a, "2")), onlyA)
        assertEquals(mapOf(3u to "02-01..02-01"), result.spans())
        assertEquals(
            listOf(Unplaced(1u, UnplacedReason.NO_CAPACITY), Unplaced(2u, UnplacedReason.NO_CAPACITY)),
            result.unplaced,
        )
    }

    @Test
    fun `a pool that gets its share only later is placed from that day`() {
        val periods = listOf(period("2027-01-04", null, a to 100), period("2027-02-15", null, a to 50, b to 50))
        // B at 50 % from 02-15 is 1/day: 2 MD over 02-15..02-16.
        assertEquals(mapOf(1u to "02-15..02-16"), run(listOf(item(1u, b, "2")), periods).spans())
        // Before the share starts nothing of B can run, a 0 MD checkpoint included.
        assertEquals(mapOf(1u to "02-15..02-15"), run(listOf(item(1u, b, "0")), periods).spans())
    }

    @Test
    fun `a pool whose first share lies past the horizon is NO_ROOM, not NO_CAPACITY`() {
        val periods = listOf(period("2027-01-04", null, a to 100), period("2027-03-15", null, a to 50, b to 50))
        // Four weeks from the team's first usable day (02-01) end on 02-28: B's share starts on 03-15.
        val short = run(listOf(item(1u, b, "2")), periods, horizonWeeks = 4)
        assertEquals(listOf(Unplaced(1u, UnplacedReason.NO_ROOM)), short.unplaced)
        assertEquals(mapOf(1u to "03-15..03-16"), run(listOf(item(1u, b, "2")), periods).spans())
    }

    @Test
    fun `the WIP limit is one count across the pools - 2 in progress block a third, whichever pool it is in`() {
        // WIP 2, A 75 / B 25: a1 and a2 (3 MD each) share 0.75 (1.5 / 2) -> four days each, 02-01..02-04, together using A's 1.5/day.
        // b (1 MD) has share 0.25 (0.5 / 2) -> four days, and starts only when a WIP place is free: 02-05, 02-08, 02-09, 02-10.
        val items = listOf(item(1u, a, "3"), item(2u, a, "3"), item(3u, b, "1"))
        assertEquals(
            mapOf(1u to "02-01..02-04", 2u to "02-01..02-04", 3u to "02-05..02-10"),
            run(items, split7525(wip = 2)).spans(),
        )
    }

    @Test
    fun `WIP 1 serialises two pools - the small pool waits for the other pool's milestone`() {
        // a: share 1.5, 1 MD = one day, 02-01. b: share 0.5 (0.5 / 1), 1 MD = two days, and WIP 1 is full on 02-01: 02-02..02-03.
        val result = run(listOf(item(1u, a, "1"), item(2u, b, "1")), split7525(wip = 1))
        assertEquals(mapOf(1u to "02-01..02-01", 2u to "02-02..02-03"), result.spans())
    }

    @Test
    fun `fixed load overbooking pool A leaves B's lane untouched and A's week closed`() {
        // F (A, 15 MD, Sat 01-30..Fri 02-05, in progress at asOf) books 3/day on 02-01..02-05 against A's 1.5/day and 7.5 a week.
        // x (B, 1 MD): B's 0.5/day is free, two days 02-01..02-02. y (A, 3 MD): A's week 02-01 is full, so 02-08..02-09 at 1.5/day.
        val items = listOf(item(1u, a, "15", "2027-01-30", "2027-02-05"), item(2u, b, "1"), item(3u, a, "3"))
        val result = run(items, split7525())
        assertEquals(mapOf(2u to "02-01..02-02", 3u to "02-08..02-09"), result.spans())
        assertTrue(1u in result.spansAfter && result.placements.none { it.milestoneId == 1u })
        // F's excess is A's own overload (and the total's, 16 of 10) and never eats B's room: B's pool stays within its 2.5, A's flags.
        val inputs = ScheduleInputs(
            d("2027-01-31"), 1u, items, split7525(), items.map { PlanMilestoneFact(it.id, it.projectId, 1u, it.span) },
            emptyList(), WorkingCalendar.MON_FRI,
        )
        val first = ScheduleKernels.postCheck(inputs, result).weeks.single { it.weekStart == d("2027-02-01") }
        assertEquals(listOf(true, false), first.pools.map { it.overloaded })
        assertTrue(first.overloaded && first.warnsOverload)
    }

    @Test
    fun `a pool's fixed milestone does not take the other pool's capacity`() {
        // F (B, 5 MD, 02-01..02-05, in progress at asOf 02-01 and so fixed) is 1/day against B's 0.5/day: B's week is overbooked.
        // A's 1.5/day is free, so a (A, 3 MD) starts on the first candidate day, 02-02, and takes 02-02..02-03.
        val items = listOf(item(1u, b, "5", "2027-02-01", "2027-02-05"), item(2u, a, "3"))
        val result = ScheduleKernels.propose(
            ScheduleInputs(
                d("2027-02-01"), 1u, items, split7525(), items.map { PlanMilestoneFact(it.id, it.projectId, 1u, it.span) },
                emptyList(), WorkingCalendar.MON_FRI,
            ),
        )
        assertEquals(mapOf(2u to "02-02..02-03"), result.spans())
    }

    @Test
    fun `10_01 a week at 50-50 - the placements fit each pool's exact 5_005 and no week flags, the pools or the total`() {
        // Each pool's daily capacity is 10.01 x 50 / 100 / 5 = 1.001. Five MD fit five days at rate 1; the second milestone of a pool
        // cannot add to that week (5 + 5 > 5.005) and goes to the next one. The view's rounded figures (5.01 + 5.01 = 10.02 against
        // 10.01) are never reached because the kernel compares the exact ones.
        val items = listOf(item(1u, a, "5"), item(2u, a, "5"), item(3u, b, "5"), item(4u, b, "5"))
        val periods = listOf(period("2027-01-04", null, a to 50, b to 50, mdPerWeek = "10.01"))
        val inputs = ScheduleInputs(
            d("2027-01-31"), 1u, items, periods, items.map { PlanMilestoneFact(it.id, it.projectId, 1u, it.span) },
            emptyList(), WorkingCalendar.MON_FRI,
        )
        val result = ScheduleKernels.propose(inputs)
        assertEquals(
            mapOf(1u to "02-01..02-05", 2u to "02-08..02-12", 3u to "02-01..02-05", 4u to "02-08..02-12"),
            result.spans(),
        )
        val weeks = ScheduleKernels.postCheck(inputs, result).weeks
        assertFalse(weeks.any { it.warnsOverload || it.overloaded }, "no pool and no total flagged: $weeks")
        val first = weeks.first()
        assertEquals(BigDecimal("10.00"), first.load)
        assertEquals(BigDecimal("10.01"), first.capacity)
    }
}
