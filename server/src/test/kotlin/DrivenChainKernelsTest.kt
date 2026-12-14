package ch.nokillswit

import ch.nokillswit.infra.time.WorkingCalendar
import ch.nokillswit.planning.CriticalPathKernels
import ch.nokillswit.planning.DaySpan
import ch.nokillswit.planning.DependencyType
import ch.nokillswit.planning.DrivenChainKernels
import ch.nokillswit.planning.DrivenMember
import ch.nokillswit.planning.DrivenPaths
import ch.nokillswit.planning.Drivers
import ch.nokillswit.planning.EndpointKind
import ch.nokillswit.planning.EndpointRef
import ch.nokillswit.planning.PlanLinkFact
import ch.nokillswit.planning.PlanMilestoneFact
import java.time.LocalDate
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * `DrivenChainKernels.pathsToEnds` (2.9.0), every vector counted by hand on 2027-02-01 (a Monday; weekly slots, so finish-to-start links
 * between consecutive weeks have slack 0). The page owns milestones 1 and 2 of project A = 1 (page rows); Z = 4 is the driven project;
 * Y = 2, V = 7, S = 8 and Q = 9 are other projects. Milestone ids are below 100, link ids from 101.
 */
class DrivenChainKernelsTest {
    private val a = 1u
    private val y = 2u
    private val z = 4u
    private val v = 7u
    private val s = 8u
    private val q = 9u

    private fun week(n: Int) = LocalDate.parse("2027-02-01").plusWeeks(n.toLong()).let { DaySpan(it, it.plusDays(4)) }

    private fun m(id: UInt, project: UInt, week: Int) = PlanMilestoneFact(id, project, 1u, week(week))

    private fun link(id: UInt, pred: EndpointRef, succ: EndpointRef, type: DependencyType = DependencyType.FS, lag: Int = 0) =
        PlanLinkFact(id, pred, succ, type, lag)

    private fun ms(id: UInt) = milestoneRef(id)

    private fun paths(
        driven: Map<UInt, Drivers>,
        milestones: List<PlanMilestoneFact>,
        links: List<PlanLinkFact>,
        own: Set<UInt> = setOf(1u, 2u),
        ownProjects: Set<UInt> = emptySet(),
    ): DrivenPaths = DrivenChainKernels.pathsToEnds(driven, own, ownProjects, milestones, links, WorkingCalendar.MON_FRI)

    private fun toZ(milestones: List<PlanMilestoneFact>, links: List<PlanLinkFact>, own: Set<UInt> = setOf(1u, 2u)) =
        paths(mapOf(z to Drivers(own.filter { id -> milestones.any { it.id == id } })), milestones, links, own)

    private fun member(ref: EndpointRef, hops: Int, vararg of: UInt) = DrivenMember(ref, hops, of.toList())

    @Test
    fun `one link - the driven project's milestone is the member, the link is the page's own dependency`() {
        val r = toZ(listOf(m(1u, a, 0), m(3u, z, 1)), listOf(link(101u, ms(1u), ms(3u))))
        assertEquals(listOf(member(ms(3u), 1, z)), r.members)
        assertEquals(emptySet(), r.memberLinkIds)
        assertEquals(setOf(101u), r.pageLinkIds)
    }

    @Test
    fun `two links - both entities between the page and the end, nearer first, one link on the page and one between members`() {
        val r = toZ(listOf(m(1u, a, 0), m(5u, y, 1), m(3u, z, 2)), listOf(link(101u, ms(1u), ms(5u)), link(102u, ms(5u), ms(3u))))
        assertEquals(listOf(member(ms(5u), 1, z), member(ms(3u), 2, z)), r.members)
        assertEquals(setOf(102u), r.memberLinkIds)
        assertEquals(setOf(101u), r.pageLinkIds)
    }

    @Test
    fun `the four link types are each on a path through the points they bind`() {
        val ss = toZ(listOf(m(1u, a, 0), m(3u, z, 0)), listOf(link(101u, ms(1u), ms(3u), DependencyType.SS)))
        assertEquals(setOf(101u), ss.pageLinkIds)
        val ff = toZ(listOf(m(1u, a, 0), m(3u, z, 0)), listOf(link(101u, ms(1u), ms(3u), DependencyType.FF)))
        assertEquals(setOf(101u), ff.pageLinkIds, "the milestone's start-to-end edge carries the driver to its end")
        val sf = toZ(listOf(m(1u, a, 0), m(3u, z, 1)), listOf(link(101u, ms(1u), ms(3u), DependencyType.SF, lag = 10)))
        assertEquals(setOf(101u), sf.pageLinkIds, "S(a1) to E(z1), lag 10 = the slack-free distance")
        val slackSf = toZ(listOf(m(1u, a, 0), m(3u, z, 1)), listOf(link(101u, ms(1u), ms(3u), DependencyType.SF, lag = 9)))
        assertTrue(slackSf.members.isEmpty() && slackSf.pageLinkIds.isEmpty(), "a day of slack is not driving")
    }

    @Test
    fun `a whole project's end is passed through - the project is a member, its milestone met only by containment is not`() {
        val milestones = listOf(m(1u, a, 0), m(6u, v, 1), m(3u, z, 2))
        val links = listOf(link(101u, ms(1u), projectRef(v)), link(102u, projectRef(v), ms(3u)))
        val r = toZ(milestones, links)
        assertEquals(listOf(member(projectRef(v), 1, z), member(ms(3u), 2, z)), r.members)
        assertEquals(setOf(102u), r.memberLinkIds)
        assertEquals(setOf(101u), r.pageLinkIds)
    }

    @Test
    fun `a project the team works on is a member at hops 0 when a tight link leaves its end, reached by containment`() {
        // The page owns milestone 1, the last (here the only) end of project A: END(m1) -> END(A) by containment, END(A) -FS-> y1 -> z1.
        val milestones = listOf(m(1u, a, 0), m(5u, y, 1), m(3u, z, 2))
        val links = listOf(link(101u, projectRef(a), ms(5u)), link(102u, ms(5u), ms(3u)))
        val r = paths(mapOf(z to Drivers(listOf(1u))), milestones, links, own = setOf(1u))
        assertEquals(listOf(member(projectRef(a), 0, z), member(ms(5u), 1, z), member(ms(3u), 2, z)), r.members)
        assertEquals(setOf(101u, 102u), r.memberLinkIds, "the link out of the project's end names two members: it is no page link")
        assertEquals(emptySet(), r.pageLinkIds)
    }

    @Test
    fun `a violated link, a one-day gap and an unscheduled end each end the path`() {
        val violated = listOf(m(1u, a, 1), m(5u, y, 1), m(3u, z, 2))
        val viol = toZ(violated, listOf(link(101u, ms(1u), ms(5u)), link(102u, ms(5u), ms(3u))))
        assertTrue(viol.members.isEmpty() && viol.pageLinkIds.isEmpty(), "a1 -> y1 is violated: left out, nothing past it is driven")
        val gap = listOf(m(1u, a, 0), PlanMilestoneFact(3u, z, 1u, DaySpan(LocalDate.parse("2027-02-09"), LocalDate.parse("2027-02-12"))))
        assertTrue(toZ(gap, listOf(link(101u, ms(1u), ms(3u)))).members.isEmpty())
        val idle = listOf(m(1u, a, 0), PlanMilestoneFact(3u, z, 1u, null))
        assertTrue(toZ(idle, listOf(link(101u, ms(1u), ms(3u)))).members.isEmpty())
    }

    @Test
    fun `a driver with slack toward its own end still has its path, and one feeding the driver is not asked`() {
        // a1 (week 0) -> z1 (week 1) is tight though a2 (week 3) ends A far later; x1 -> a1 feeds the driver and is no member.
        val milestones = listOf(m(7u, y, 0), m(1u, a, 1), m(3u, z, 2), m(2u, a, 5))
        val links = listOf(link(100u, ms(7u), ms(1u)), link(101u, ms(1u), ms(3u)))
        val r = toZ(milestones, links)
        assertEquals(listOf(member(ms(3u), 1, z)), r.members, "y1 feeds a1: forward only")
        assertEquals(setOf(101u), r.pageLinkIds)
        assertEquals(emptySet(), r.memberLinkIds)
    }

    @Test
    fun `a branch that does not reach the driven end is not on the path`() {
        val milestones = listOf(m(1u, a, 0), m(5u, y, 1), m(3u, z, 1), m(6u, s, 1), m(8u, s, 2))
        val links = listOf(link(101u, ms(1u), ms(3u)), link(102u, ms(1u), ms(5u)), link(103u, ms(1u), ms(6u)), link(104u, ms(6u), ms(8u)))
        val r = toZ(milestones, links)
        assertEquals(listOf(member(ms(3u), 1, z)), r.members, "y1 and the s milestones lead nowhere toward Z")
        assertEquals(setOf(101u), r.pageLinkIds)
    }

    @Test
    fun `the page's own rows are never members - a path through another page milestone adds no row`() {
        val milestones = listOf(m(1u, a, 0), m(2u, a, 1), m(3u, z, 2))
        val r = paths(mapOf(z to Drivers(listOf(1u))), milestones, listOf(link(101u, ms(1u), ms(2u)), link(102u, ms(2u), ms(3u))))
        assertEquals(listOf(member(ms(3u), 2, z)), r.members, "hops count the link between the page's own milestones")
        assertEquals(setOf(101u, 102u), r.pageLinkIds)
        assertEquals(emptySet(), r.memberLinkIds)
    }

    @Test
    fun `the project's own start is a driver - its first link counts one hop and the project row is the page's`() {
        // S(A) -SS-> y1 (week 0), y1 -FS-> z1 (week 1); S(A) -SS-> a2 (its own milestone) is not followed.
        val milestones = listOf(m(1u, a, 0), m(5u, y, 0), m(3u, z, 1), m(2u, a, 0), m(9u, q, 1))
        val links = listOf(
            link(101u, projectRef(a), ms(5u), DependencyType.SS), link(102u, ms(5u), ms(3u)),
            link(103u, projectRef(a), ms(2u), DependencyType.SS), link(104u, ms(2u), ms(9u)),
        )
        val r = paths(mapOf(z to Drivers(emptyList(), startOf = a)), milestones, links, own = setOf(1u, 2u), ownProjects = setOf(a))
        assertEquals(listOf(member(ms(5u), 1, z), member(ms(3u), 2, z)), r.members)
        assertEquals(setOf(102u), r.memberLinkIds)
        assertEquals(setOf(101u), r.pageLinkIds, "a link out of the page's project is one of its dependencies")
        val mine = paths(mapOf(q to Drivers(emptyList(), startOf = a)), milestones, links, own = setOf(1u, 2u), ownProjects = setOf(a))
        assertTrue(mine.members.isEmpty(), "q1 is driven by a2, a milestone, not by the start")
    }

    @Test
    fun `two driven projects - chainOf holds both, ascending, and a shared member keeps its fewest hops`() {
        val milestones = listOf(m(1u, a, 0), m(5u, y, 1), m(3u, z, 2), m(9u, q, 2), m(8u, q, 3))
        val links = listOf(link(101u, ms(1u), ms(5u)), link(102u, ms(5u), ms(3u)), link(103u, ms(5u), ms(9u)), link(104u, ms(9u), ms(8u)))
        val r = paths(mapOf(q to Drivers(listOf(1u)), z to Drivers(listOf(1u))), milestones, links)
        assertEquals(
            listOf(member(ms(5u), 1, z, q), member(ms(3u), 2, z), member(ms(9u), 2, q), member(ms(8u), 3, q)),
            r.members,
            "nearest first, then kind and id",
        )
        assertEquals(setOf(102u, 103u, 104u), r.memberLinkIds)
    }

    @Test
    fun `nothing driven, an unscheduled driver or an id that is no milestone is an empty answer`() {
        assertEquals(DrivenPaths.NONE, paths(emptyMap(), emptyList(), emptyList()))
        val milestones = listOf(PlanMilestoneFact(1u, a, 1u, null), m(3u, z, 1))
        assertTrue(toZ(milestones, listOf(link(101u, ms(1u), ms(3u)))).members.isEmpty())
        assertTrue(paths(mapOf(z to Drivers(listOf(99u))), milestones, emptyList()).members.isEmpty())
    }

    // --- against the project's own page ----------------------------------------------------------------------------------------------

    /** Projects 1..6, milestones in weekly slots 0..7, links only toward the same or a higher project (so the graph stays acyclic). */
    private fun randomWorld(seed: Int): Pair<List<PlanMilestoneFact>, List<PlanLinkFact>> {
        val random = Random(seed)
        val milestones = (1..24).map { id ->
            val project = 1 + (id - 1) % 6
            m(id.toUInt(), project.toUInt(), random.nextInt(8))
        }
        val spans = milestones.associateBy { it.id }
        fun slot(id: UInt) = ChronoWeeks.of(checkNotNull(spans.getValue(id).span).start)
        val links = ArrayList<PlanLinkFact>()
        var next = 101u
        repeat(60) {
            val from = milestones.random(random)
            val to = milestones.random(random)
            val ok = from.projectId < to.projectId || (from.projectId == to.projectId && from.id < to.id)
            if (!ok) return@repeat
            val type = DependencyType.entries.random(random)
            val gap = slot(to.id) - slot(from.id)
            val wanted = when (type) {
                DependencyType.FS -> gap == 1
                DependencyType.SS, DependencyType.FF -> gap == 0
                DependencyType.SF -> gap == 1
            }
            val lag = if (type == DependencyType.SF) 10 else 0
            if (wanted || random.nextInt(10) == 0) links.add(link(next++, ms(from.id), ms(to.id), type, lag))
        }
        // A few whole-project ends: from a lower project's end into a higher project's milestone one week on.
        repeat(6) {
            val from = 1 + random.nextInt(5)
            val to = milestones.filter { it.projectId > from.toUInt() }.random(random)
            links.add(link(next++, projectRef(from.toUInt()), ms(to.id), DependencyType.FS, 0))
        }
        // Project-START links (SS or SF) toward a milestone of the same or a higher project: the drivers of a start-driven row.
        val projectStart = milestones.groupBy { it.projectId }.mapValues { (_, own) -> own.minOf { slot(it.id) } }
        repeat(40) {
            val from = 1 + random.nextInt(5)
            val to = milestones.filter { it.projectId >= from.toUInt() }.random(random)
            val type = if (random.nextBoolean()) DependencyType.SS else DependencyType.SF
            val gap = slot(to.id) - projectStart.getValue(from.toUInt())
            val wanted = if (type == DependencyType.SS) gap == 0 else gap == 1
            val lag = if (type == DependencyType.SF) 10 else 0
            if (wanted || random.nextInt(10) == 0) links.add(link(next++, projectRef(from.toUInt()), ms(to.id), type, lag))
        }
        return milestones to links
    }

    private object ChronoWeeks {
        private val epoch = LocalDate.parse("2027-02-01")
        fun of(day: LocalDate) = java.time.temporal.ChronoUnit.WEEKS.between(epoch, day).toInt()
    }

    private fun page(milestones: List<PlanMilestoneFact>, project: UInt) =
        milestones.filter { it.projectId == project }.map { it.id }.toSet()

    @Test
    fun `every member and link of a path is critical on the driven project's own page, and every driven project has a path`() {
        var checked = 0
        for (seed in 1..100) {
            val (milestones, links) = randomWorld(seed)
            for (project in 1u..6u) {
                val own = page(milestones, project)
                val driven = CriticalPathKernels.drivenEnds(own, milestones, links, WorkingCalendar.MON_FRI)
                for ((target, ids) in driven) {
                    val r = paths(mapOf(target to Drivers(ids)), milestones, links, own, emptySet())
                    assertTrue(r.members.isNotEmpty() || r.pageLinkIds.isNotEmpty(), "seed $seed: $project drives $target and has a path")
                    val page = CriticalPathKernels.analyse(target, milestones, links, WorkingCalendar.MON_FRI)
                    val critical = page.upstream.filter { it.critical }.map { it.ref }.toSet() +
                        page.criticalMilestones.map { ms(it) } + projectRef(target)
                    for (member in r.members) {
                        assertTrue(member.ref in critical, "seed $seed: ${member.ref} toward $target is critical on $target's page")
                        assertEquals(listOf(target), member.chainOf)
                    }
                    assertTrue(page.criticalDependencies.containsAll(r.memberLinkIds + r.pageLinkIds), "seed $seed: links toward $target")
                    checked += r.members.size
                }
            }
        }
        assertTrue(checked > 150, "the random worlds exercise the property ($checked members)")
    }

    @Test
    fun `a path never holds a driver's own project row or an entity of the page`() {
        for (seed in 1..20) {
            val (milestones, links) = randomWorld(seed)
            val own = page(milestones, 1u)
            val driven = CriticalPathKernels.drivenEnds(own, milestones, links, WorkingCalendar.MON_FRI)
            val r = paths(driven.mapValues { Drivers(it.value) }, milestones, links, own, setOf(1u))
            val ownRow = { ref: EndpointRef -> ref.kind == EndpointKind.MILESTONE && ref.id in own || ref == projectRef(1u) }
            assertTrue(r.members.none { ownRow(it.ref) }, "seed $seed")
            assertTrue(r.memberLinkIds.intersect(r.pageLinkIds).isEmpty())
        }
    }

    @Test
    fun `the paths equal an independent oracle - the critical links forward-reachable from the drivers, their entities and their hops`() {
        var startTargets = 0
        var members = 0
        for (seed in 1..100) {
            val (milestones, links) = randomWorld(seed)
            val oracle = ChainOracle(milestones, links)
            for (project in 1u..6u) {
                val own = page(milestones, project)
                val byMilestones = CriticalPathKernels.drivenEnds(own, milestones, links, WorkingCalendar.MON_FRI)
                val byStart = CriticalPathKernels.startDrivenEnds(project, milestones, links, WorkingCalendar.MON_FRI)
                val driven = (byMilestones.keys + byStart).sorted()
                    .associateWith { Drivers(byMilestones[it].orEmpty(), project.takeIf { _ -> it in byStart }) }
                val r = paths(driven, milestones, links, own, setOf(project))
                val expectedMembers = HashMap<EndpointRef, Pair<Int, Set<UInt>>>()
                val expectedLinks = HashSet<UInt>()
                val expectedPageLinks = HashSet<UInt>()
                for ((target, drivers) in driven) {
                    val critical = CriticalPathKernels.analyse(target, milestones, links, WorkingCalendar.MON_FRI).criticalDependencies
                    val reach = oracle.distances(drivers)
                    for (e in oracle.pathLinks(drivers, critical, reach)) {
                        val named = listOf(e.from.ref, e.to.ref)
                        val outside = named.filterNot { it.isOwn(own, project) }
                        (if (outside.size < named.size) expectedPageLinks else expectedLinks).add(checkNotNull(e.link))
                        for (ref in outside) {
                            val hops = oracle.hopsOf(ref, reach)
                            expectedMembers.merge(ref, hops to setOf(target)) { (h1, c1), (h2, c2) -> minOf(h1, h2) to c1 + c2 }
                        }
                    }
                    if (drivers.startOf != null) startTargets++
                }
                val actual = r.members.associate { it.ref to (it.hops to it.chainOf.toSet()) }
                assertEquals(expectedMembers, actual, "seed $seed, page $project: members, hops and chainOf")
                assertEquals(r.members.size, actual.size, "seed $seed, page $project: a member once")
                assertEquals(expectedLinks, r.memberLinkIds, "seed $seed, page $project: links between members")
                assertEquals(expectedPageLinks, r.pageLinkIds, "seed $seed, page $project: the page's own dependencies")
                members += actual.size
            }
        }
        assertTrue(members > 150 && startTargets > 20, "the worlds exercise the oracle ($members members, $startTargets start-driven)")
    }

    private fun EndpointRef.isOwn(own: Set<UInt>, project: UInt) =
        if (kind == EndpointKind.MILESTONE) id in own else id == project
}

/** A point of the oracle's graph: the start or the end of a milestone or a project. */
private data class Pt(val ref: EndpointRef, val start: Boolean)

/** One tight edge of the oracle's graph; [link] is the dependency's id, null for containment and a milestone's own start-to-end. */
private class OEdge(val from: Pt, val to: Pt, val link: UInt?)

/**
 * The oracle of the driven chain, written without the kernel's graph primitives: working-day values straight from the weekly slot
 * (a milestone in week w is the half-open [5w, 5w + 5), a project spans its milestones), the tight edges (slack 0) from first
 * principles, and a plain relaxation for the fewest links from the drivers. [pathLinks] keeps a tight link that
 * `CriticalPathKernels.analyse(Z)` names critical (it reaches Z's end over tight edges) whose `from` point a driver reaches, or that
 * leaves a start driver's START(project).
 */
private class ChainOracle(private val milestones: List<PlanMilestoneFact>, links: List<PlanLinkFact>) {
    private val value = HashMap<Pt, Int>()
    private val tight = ArrayList<OEdge>()

    init {
        val epoch = LocalDate.parse("2027-02-01")
        for (m in milestones) {
            val week = java.time.temporal.ChronoUnit.WEEKS.between(epoch, checkNotNull(m.span).start).toInt()
            val ref = milestoneRef(m.id)
            val project = projectRef(m.projectId)
            value[Pt(ref, true)] = 5 * week
            value[Pt(ref, false)] = 5 * week + 5
            value.merge(Pt(project, true), 5 * week, ::minOf)
            value.merge(Pt(project, false), 5 * week + 5, ::maxOf)
        }
        fun add(from: Pt, to: Pt, offset: Int, link: UInt?) {
            val a = value[from] ?: return
            val b = value[to] ?: return
            if (b - a - offset == 0) tight.add(OEdge(from, to, link))
        }
        for (m in milestones) {
            val ref = milestoneRef(m.id)
            val project = projectRef(m.projectId)
            add(Pt(ref, true), Pt(ref, false), 5, null)
            add(Pt(project, true), Pt(ref, true), 0, null)
            add(Pt(ref, false), Pt(project, false), 0, null)
        }
        for (l in links) {
            val from = Pt(l.predecessor, l.type == DependencyType.SS || l.type == DependencyType.SF)
            val to = Pt(l.successor, l.type == DependencyType.SS || l.type == DependencyType.FS)
            add(from, to, l.lagDays, l.id)
        }
    }

    /** The links leaving START(project) for something outside the project: a start driver's first step. */
    private fun startLinks(project: UInt?): List<OEdge> {
        if (project == null) return emptyList()
        val inside = milestones.filter { it.projectId == project }.map { it.id }.toSet()
        return tight.filter {
            it.link != null && it.from == Pt(projectRef(project), true) &&
                !(it.to.ref.kind == EndpointKind.MILESTONE && it.to.ref.id in inside)
        }
    }

    /** The fewest links from the drivers to each point: START of a driver milestone 0, the far end of a start link 1, then relax. */
    fun distances(drivers: Drivers): Map<Pt, Int> {
        val dist = HashMap<Pt, Int>()
        for (id in drivers.milestoneIds) if (Pt(milestoneRef(id), true) in value) dist[Pt(milestoneRef(id), true)] = 0
        for (e in startLinks(drivers.startOf)) dist.merge(e.to, 1, ::minOf)
        do {
            var changed = false
            for (e in tight) {
                val here = dist[e.from] ?: continue
                val there = here + (if (e.link != null) 1 else 0)
                if (there < (dist[e.to] ?: Int.MAX_VALUE)) {
                    dist[e.to] = there
                    changed = true
                }
            }
        } while (changed)
        return dist
    }

    fun pathLinks(drivers: Drivers, critical: Set<UInt>, reach: Map<Pt, Int>): List<OEdge> {
        val starts = startLinks(drivers.startOf).toSet()
        return tight.filter { it.link != null && it.link in critical && (it.from in reach || it in starts) }
    }

    fun hopsOf(ref: EndpointRef, reach: Map<Pt, Int>): Int =
        checkNotNull(listOf(true, false).mapNotNull { reach[Pt(ref, it)] }.minOrNull()) { "$ref is named by a path link: reached" }
}
