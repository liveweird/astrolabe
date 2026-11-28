package ch.nokillswit

import ch.nokillswit.infra.time.WorkingCalendar
import ch.nokillswit.planning.CapacityPeriod
import ch.nokillswit.planning.DaySpan
import ch.nokillswit.planning.DependencyType
import ch.nokillswit.planning.EndpointKind
import ch.nokillswit.planning.EndpointRef
import ch.nokillswit.planning.OrderKey
import ch.nokillswit.planning.PlanLinkFact
import ch.nokillswit.planning.PlanMilestoneFact
import ch.nokillswit.planning.ScheduleInputs
import ch.nokillswit.planning.ScheduleKernels
import ch.nokillswit.planning.TeamScheduleItem
import ch.nokillswit.planning.UnplacedReason
import ch.nokillswit.planning.planContainment
import ch.nokillswit.planning.requireAcyclicPlan
import java.math.BigDecimal
import java.time.LocalDate
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The per-pool ledger (2.0.0) against its references, over fixed random worlds ([SEEDS]).
 *
 * 1. **One pool at 100 % places exactly as 1.39 did.** `legacyPropose` (`LegacyScheduleKernel.kt`, a test-only copy of the 1.39 ledger
 *    and its pass) and the kernel answer the same `ScheduleProposalResult` (placements, unplaced reasons, spans) on every world: dated,
 *    started, pinned and unscheduled milestones, links of all four types to the team's and to other teams' milestones, WIP limits,
 *    capacity cliffs and lowered periods, a team without capacity, short horizons and holidays.
 * 2. **Without WIP and links the pools are independent lanes.** A team of 2-3 pools with a changing split places each pool's milestones
 *    exactly as a team of that pool alone would, with the capacity `mdPerWeek x percent / 100`: no pool is pushed by another.
 * 3. **Placement never creates an overload.** Over the splits that make the rounded figures disagree (10.01 at 50/50, 7.25 at
 *    33/33/34), no post-check week flags the total or any pool when nothing but the proposal is in the plan.
 */
class ScheduleLedgerEquivalenceTest {
    private val asOf = LocalDate.parse("2027-01-31") // a Sunday
    private val anchor = LocalDate.parse("2027-01-04") // a Monday
    private val holidays = WorkingCalendar(mapOf(LocalDate.parse("2027-02-03") to "A", LocalDate.parse("2027-02-17") to "B"))

    private fun span(offset: Int, days: Int) = DaySpan(asOf.plusDays(offset.toLong()), asOf.plusDays((offset + days).toLong()))

    private fun key(id: UInt, projectId: UInt, position: Int?, span: DaySpan?) =
        OrderKey(position, null, "P$projectId", projectId, span?.start, span?.end, "m%03d".format(id.toInt()), id)

    private fun estimate(random: Random): BigDecimal =
        listOf("0", "0.5", "1", "2", "3", "4.5", "7", "7.25", "12", "30").random(random).let(::BigDecimal)

    private fun item(random: Random, id: UInt, pool: UInt, dated: Int, projects: Int, wholeWeeks: Boolean = false): TeamScheduleItem {
        val projectId = (1 + random.nextInt(projects)).toUInt()
        val span = if (random.nextInt(100) < dated) span(random.nextInt(-5, 35), random.nextInt(8)) else null
        return TeamScheduleItem(
            id, projectId, pool, span,
            if (wholeWeeks) BigDecimal(random.nextInt(1, 14)) else estimate(random),
            key(id, projectId, if (random.nextBoolean()) random.nextInt(1, 30) else null, span),
            pinned = span != null && random.nextInt(100) < PINNED_PERCENT,
        )
    }

    // ---- 1. one pool at 100 % equals the 1.39 ledger -------------------------------------------------------------------------------

    /** A period constructor whose split is [pool] at 100 %. */
    private fun all(pool: UInt): (LocalDate, BigDecimal, Int?) -> CapacityPeriod =
        { from, mdPerWeek, wip -> CapacityPeriod(from, mdPerWeek, wip, mapOf(pool to SPLIT_TOTAL)) }

    private fun singlePoolPeriods(random: Random, pool: UInt): List<CapacityPeriod> {
        if (random.nextInt(100) < NO_CAPACITY_PERCENT) return emptyList()
        val wips = listOf(null, null, 1, 2, 3, 0) // 0: on hold, a period no pool can use
        val whole = all(pool)
        val fraction = listOf("0", "0.25", "0.5").random(random).let(::BigDecimal)
        val figure = BigDecimal(5 + random.nextInt(12)).add(fraction)
        val first = whole(anchor.plusDays(random.nextInt(0, 24).toLong()), figure, wips.random(random))
        return buildList {
            add(first)
            if (random.nextInt(100) < CLIFF_PERCENT) add(whole(anchor.plusWeeks(2L + random.nextInt(8)), BigDecimal.ZERO, null))
            if (random.nextInt(100) < LOWERED_PERCENT) {
                add(whole(anchor.plusDays(7L + random.nextInt(35)), BigDecimal(2 + random.nextInt(4)), wips.random(random)))
            }
            if (random.nextInt(100) < LOWERED_PERCENT) {
                add(whole(anchor.plusWeeks(6L + random.nextInt(20)), BigDecimal(20), wips.random(random)))
            }
        }.distinctBy { it.effectiveFrom }
    }

    private fun linksOf(random: Random, plan: List<PlanMilestoneFact>): List<PlanLinkFact> {
        if (plan.size < 2) return emptyList()
        val ranked = plan.shuffled(random)
        val kept = ArrayList<PlanLinkFact>()
        repeat(random.nextInt(0, MAX_LINKS)) {
            val at = 1 + random.nextInt(ranked.size - 1)
            val pred = ranked[random.nextInt(at)]
            val succ = ranked[at]
            val type = DependencyType.entries.random(random)
            val candidate = PlanLinkFact((kept.size + 1).toUInt(), endOf(random, pred), endOf(random, succ), type, random.nextInt(-3, 6))
            val ok = candidate.predecessor != candidate.successor &&
                runCatching { requireAcyclicPlan(planContainment(plan, emptyList()), kept + candidate) }.isSuccess
            if (ok) kept.add(candidate)
        }
        return kept
    }

    private fun endOf(random: Random, fact: PlanMilestoneFact) =
        if (random.nextInt(100) < PROJECT_END_PERCENT) {
            EndpointRef(EndpointKind.PROJECT, fact.projectId)
        } else {
            EndpointRef(EndpointKind.MILESTONE, fact.id)
        }

    private fun singlePoolWorld(seed: Int): ScheduleInputs {
        val random = Random(seed)
        val pool = listOf(1u, 7u).random(random)
        val projects = 1 + random.nextInt(4)
        val team = List(2 + random.nextInt(11)) { item(random, (it + 1).toUInt(), pool, DATED_PERCENT, projects) }
        val others = List(random.nextInt(4)) {
            val other = item(random, (team.size + it + 1).toUInt(), pool, DATED_PERCENT, projects)
            PlanMilestoneFact(other.id, other.projectId, OTHER_TEAM, other.span)
        }
        val plan = team.map { PlanMilestoneFact(it.id, it.projectId, TEAM, it.span) } + others
        return ScheduleInputs(
            asOf, TEAM, team, singlePoolPeriods(random, pool), plan, linksOf(random, plan),
            if (random.nextInt(100) < HOLIDAY_PERCENT) holidays else WorkingCalendar.MON_FRI,
            listOf(2, 5, 12, 40, 520).random(random),
        )
    }

    @Test
    fun `one pool at 100 percent places exactly as the 1_39 ledger on every random world`() {
        var placed = 0
        var noCapacity = 0
        var noRoom = 0
        var held = 0
        var linked = 0
        var withWip = 0
        var onHold = 0
        for (seed in SEEDS) {
            val world = singlePoolWorld(seed)
            val expected = legacyPropose(world)
            val actual = ScheduleKernels.proposeUnchecked(world)
            assertEquals(expected, actual, "seed $seed")
            placed += actual.placements.size
            noCapacity += actual.unplaced.count { it.reason == UnplacedReason.NO_CAPACITY }
            noRoom += actual.unplaced.count { it.reason == UnplacedReason.NO_ROOM }
            held += world.team.count { item -> item.span != null && actual.unplaced.any { it.milestoneId == item.id } }
            if (world.links.isNotEmpty()) linked++
            if (world.periods.any { it.wipLimit != null }) withWip++
            if (world.periods.any { it.wipLimit == 0 }) onHold++
        }
        println(
            "ledger equivalence worlds: ${SEEDS.count()}, placed $placed, NO_CAPACITY $noCapacity, NO_ROOM $noRoom, held $held, " +
                "with links $linked, with a WIP limit $withWip, with a WIP 0 period $onHold",
        )
        assertTrue(placed > MIN_COVERED && noCapacity > MIN_COVERED && noRoom > MIN_COVERED, "the worlds must place and fail both ways")
        assertTrue(held >= MIN_COVERED && linked > MIN_COVERED, "the worlds must hold and link")
        assertTrue(withWip > MIN_COVERED && onHold > MIN_COVERED, "the worlds must limit WIP, and put a period on hold")
    }

    // ---- 2. without WIP and links the pools are independent lanes ------------------------------------------------------------------

    /** A period with a split, and the same period seen by ONE pool alone: capacity `mdPerWeek x percent / 100`, that pool at 100 %. */
    private class Slice(val from: LocalDate, val mdPerWeek: BigDecimal, val split: Map<UInt, Int>) {
        fun period() = CapacityPeriod(from, mdPerWeek, null, split)

        fun alone(pool: UInt): CapacityPeriod {
            val percent = split[pool] ?: 0
            return CapacityPeriod(from, mdPerWeek.multiply(BigDecimal(percent)).movePointLeft(2), null, mapOf(pool to 100))
        }
    }

    private fun splitOf(random: Random, pools: List<UInt>): Map<UInt, Int> {
        val named = pools.filter { random.nextInt(100) >= MISSING_POOL_PERCENT }.ifEmpty { listOf(pools.first()) }
        val cuts = (1 until named.size).map { random.nextInt(1, SPLIT_TOTAL) }.distinct().sorted()
        val bounds = listOf(0) + cuts + listOf(SPLIT_TOTAL)
        return named.zip(bounds.zipWithNext { lo, hi -> hi - lo }).filter { it.second > 0 }.toMap()
    }

    private fun slicesOf(random: Random, pools: List<UInt>): List<Slice> {
        val figures = listOf("10", "10.01", "7.25", "12.5", "4", "20")
        val slices = List(1 + random.nextInt(3)) { n ->
            val from = anchor.plusDays((n * 6L + random.nextInt(0, 14)))
            Slice(from, BigDecimal(figures.random(random)), splitOf(random, pools))
        }
        return slices.distinctBy { it.from }
    }

    @Test
    fun `without WIP limits and links each pool is placed exactly as a team of that pool alone`() {
        var multiPool = 0
        var unplaced = 0
        var moved = 0
        for (seed in SEEDS) {
            val random = Random(seed + INDEPENDENCE_OFFSET)
            val pools = listOf(1u, 2u, 3u).take(2 + random.nextInt(2))
            val slices = slicesOf(random, pools)
            val team = List(2 + random.nextInt(12)) { item(random, (it + 1).toUInt(), pools.random(random), DATED_PERCENT, 3) }
            val plan = team.map { PlanMilestoneFact(it.id, it.projectId, TEAM, it.span) }
            val calendar = if (random.nextBoolean()) holidays else WorkingCalendar.MON_FRI
            val together = ScheduleKernels.proposeUnchecked(
                ScheduleInputs(asOf, TEAM, team, slices.map { it.period() }, plan, emptyList(), calendar, LONG_HORIZON),
            )
            if (team.map { it.poolId }.distinct().size > 1) multiPool++
            for (pool in pools) {
                val mine = team.filter { it.poolId == pool }
                val ids = mine.map { it.id }.toSet()
                val alone = ScheduleKernels.proposeUnchecked(
                    ScheduleInputs(
                        asOf, TEAM, mine, slices.map { it.alone(pool) }, mine.map { PlanMilestoneFact(it.id, it.projectId, TEAM, it.span) },
                        emptyList(), calendar, LONG_HORIZON,
                    ),
                )
                val label = "seed $seed, pool $pool"
                assertEquals(alone.placements, together.placements.filter { it.milestoneId in ids }, "$label: placements")
                assertEquals(alone.unplaced, together.unplaced.filter { it.milestoneId in ids }, "$label: unplaced")
                assertEquals(alone.spansAfter, together.spansAfter.filterKeys { it in ids }, "$label: spansAfter")
                unplaced += alone.unplaced.size
                moved += alone.placements.size
            }
        }
        println("independent lanes worlds: ${SEEDS.count()}, in two pools or more $multiPool, placed $moved, unplaced $unplaced")
        assertTrue(multiPool > MIN_COVERED && moved > MIN_COVERED && unplaced > MIN_COVERED)
    }

    // ---- 3. placement never creates an overload ------------------------------------------------------------------------------------

    @Test
    fun `the proposal alone never makes a week over - not the total, not a pool - at the splits where the rounded figures disagree`() {
        val halves = Slice(anchor, BigDecimal("10.01"), mapOf(1u to 50, 2u to 50))
        val thirds = Slice(anchor, BigDecimal("7.25"), mapOf(1u to 33, 2u to 33, 3u to 34))
        val periods = listOf(listOf(halves), listOf(thirds), listOf(halves, Slice(anchor.plusDays(9), thirds.mdPerWeek, thirds.split)))
        var weeksChecked = 0
        for (seed in SEEDS) {
            val random = Random(seed + NO_OVERLOAD_OFFSET)
            val slices = periods[seed % periods.size]
            val wip = listOf(null, 1, 2, 3).random(random)
            val team = List(3 + random.nextInt(10)) {
                item(random, (it + 1).toUInt(), (1 + random.nextInt(3)).toUInt(), 0, 3, wholeWeeks = true)
            }
            val inputs = ScheduleInputs(
                asOf, TEAM, team, slices.map { CapacityPeriod(it.from, it.mdPerWeek, wip, it.split) },
                team.map { PlanMilestoneFact(it.id, it.projectId, TEAM, it.span) }, emptyList(), WorkingCalendar.MON_FRI, LONG_HORIZON,
            )
            val result = ScheduleKernels.proposeUnchecked(inputs)
            for (week in ScheduleKernels.postCheck(inputs, result).weeks) {
                assertFalse(week.overloaded, "seed $seed: the total is over in ${week.weekStart}: ${week.load} of ${week.capacity}")
                assertFalse(week.warnsOverload, "seed $seed: a pool is over in ${week.weekStart}: ${week.pools}")
                weeksChecked++
            }
        }
        println("no-overload worlds: ${SEEDS.count()}, weeks checked $weeksChecked")
        assertTrue(weeksChecked > MIN_COVERED)
    }

    private companion object {
        val SEEDS = 1..SEED_COUNT
        const val SEED_COUNT = 800
        const val TEAM = 1u
        const val OTHER_TEAM = 2u
        const val MIN_COVERED = 20
        const val LONG_HORIZON = 520
        const val INDEPENDENCE_OFFSET = 10_000
        const val NO_OVERLOAD_OFFSET = 20_000
        const val SPLIT_TOTAL = 100
        const val MISSING_POOL_PERCENT = 20
        const val DATED_PERCENT = 55
        const val PINNED_PERCENT = 20
        const val NO_CAPACITY_PERCENT = 4
        const val CLIFF_PERCENT = 25
        const val LOWERED_PERCENT = 25
        const val HOLIDAY_PERCENT = 40
        const val MAX_LINKS = 9
        const val PROJECT_END_PERCENT = 25
    }
}
