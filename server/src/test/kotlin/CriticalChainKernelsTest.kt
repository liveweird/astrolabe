package ch.nokillswit

import ch.nokillswit.infra.time.WorkingCalendar
import ch.nokillswit.planning.ChainRef
import ch.nokillswit.planning.CriticalChain
import ch.nokillswit.planning.CriticalPathKernels
import ch.nokillswit.planning.CriticalPathResult
import ch.nokillswit.planning.DaySpan
import ch.nokillswit.planning.DependencyType
import ch.nokillswit.planning.EndpointKind
import ch.nokillswit.planning.EndpointRef
import ch.nokillswit.planning.PlanLinkFact
import ch.nokillswit.planning.PlanMilestoneFact
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The chain THROUGH seed milestones (1.27, `CriticalPathKernels.analyseAll(…, chainSeeds)`), every vector counted by hand on 2027-02
 * (2027-02-01 a Monday; with `k` its working-day index a week is five indices: Feb 1-5 = `[k, k+5)`, Feb 8-12 = `[k+5, k+10)`,
 * Feb 15-19 = `[k+10, k+15)`, Feb 22-26 = `[k+15, k+20)`). The viewed project is P = 3 and the seeds stand for the team's milestones;
 * X = 1, Y = 2, Z = 4, W = 5, V = 7 and Q = 8 are other projects. Milestone ids are below 100, link ids from 101. Finish-to-start
 * links between consecutive weeks have slack 0, so every chain below is back to back, and a milestone that ends P's span is critical.
 */
class CriticalChainKernelsTest {
    private val p = 3u
    private val x = 1u
    private val y = 2u
    private val w = 5u
    private val v = 7u
    private val q = 8u

    private val week1 = "2027-02-01" to "2027-02-05"
    private val week2 = "2027-02-08" to "2027-02-12"
    private val week3 = "2027-02-15" to "2027-02-19"
    private val week4 = "2027-02-22" to "2027-02-26"

    private fun m(id: UInt, project: UInt, weeks: Pair<String, String>) =
        PlanMilestoneFact(id, project, 1u, DaySpan(LocalDate.parse(weeks.first), LocalDate.parse(weeks.second)))

    private fun fs(id: UInt, pred: EndpointRef, succ: EndpointRef, type: DependencyType = DependencyType.FS, lag: Int = 0) =
        PlanLinkFact(id, pred, succ, type, lag)

    private fun ms(id: UInt) = milestoneRef(id)

    private fun analyse(
        root: UInt,
        seeds: Set<UInt>,
        milestones: List<PlanMilestoneFact>,
        links: List<PlanLinkFact>,
    ): CriticalPathResult = CriticalPathKernels.analyseAll(listOf(root), milestones, links, WorkingCalendar.MON_FRI, seeds).getValue(root)

    private fun chain(root: UInt, seeds: Set<UInt>, milestones: List<PlanMilestoneFact>, links: List<PlanLinkFact>) =
        analyse(root, seeds, milestones, links).chain

    private fun hops(ref: EndpointRef, hops: Int) = ChainRef(ref, hops)

    /** x1 -> y1 -> p1 in three projects, p1 (the seed in most vectors) ending P. */
    private val line = listOf(m(1u, x, week1), m(2u, y, week2), m(3u, p, week3))
    private val lineLinks = listOf(fs(101u, ms(1u), ms(2u)), fs(102u, ms(2u), ms(3u)))

    @Test
    fun `a one hop bridge - the neighbour is a member at one hop and its link is on the chain`() {
        val r = chain(p, setOf(2u), listOf(m(1u, x, week1), m(2u, p, week2)), listOf(fs(101u, ms(1u), ms(2u))))
        assertEquals(CriticalChain(listOf(hops(ms(1u), 1)), setOf(101u)), r)
    }

    @Test
    fun `a two hop bridge across three projects - both members, the nearer first, both links`() {
        val r = chain(p, setOf(3u), line, lineLinks)
        assertEquals(listOf(hops(ms(2u), 1), hops(ms(1u), 2)), r.members)
        assertEquals(setOf(101u, 102u), r.linkIds)
    }

    @Test
    fun `the chain goes through another project's whole end - the project is a member, its milestone met only by containment is not`() {
        // x1 -> project V (its start), V holds v1 alone (Feb 8-12), project V (its end) -> p1: the whole-project ends are the links' ends.
        val milestones = listOf(m(1u, x, week1), m(2u, v, week2), m(3u, p, week3))
        val links = listOf(fs(101u, ms(1u), projectRef(v)), fs(102u, projectRef(v), ms(3u)))
        val r = chain(p, setOf(3u), milestones, links)
        assertEquals(listOf(hops(projectRef(v), 1), hops(ms(1u), 2)), r.members, "v1 is named by no link: containment stays implicit")
        assertEquals(setOf(101u, 102u), r.linkIds)
    }

    @Test
    fun `a sibling branch that only shares a point with the chain is left out - backward and forward closures are never mixed`() {
        // y1 feeds p1 (the seed) and p2 (also Feb 15-19, so it ends P as well and is critical): p2 is a sibling of the seed.
        val milestones = line + m(4u, p, week3)
        val links = lineLinks + fs(103u, ms(2u), ms(4u))
        val r = chain(p, setOf(3u), milestones, links)
        assertEquals(listOf(hops(ms(2u), 1), hops(ms(1u), 2)), r.members)
        assertEquals(setOf(101u, 102u), r.linkIds, "y1 -> p2 is critical and is not on a path THROUGH p1")
        // A seed on each branch brings both in.
        assertEquals(setOf(101u, 102u, 103u), chain(p, setOf(3u, 4u), milestones, links).linkIds)
        assertEquals(setOf(101u, 103u), chain(p, setOf(4u), milestones, links).linkIds)
    }

    @Test
    fun `forward from the seed to the project's end - the milestones it drives, and no branch that leaves the project's chain`() {
        // p1 (Feb 1-5, the seed) -> w1 (Feb 8-12) -> p3 (Feb 15-19, ends P); p1 -> s1 (project Z, Feb 8-12) drives nothing toward P.
        val milestones = listOf(m(1u, p, week1), m(2u, w, week2), m(3u, p, week3), m(4u, 4u, week2))
        val links = listOf(fs(101u, ms(1u), ms(2u)), fs(102u, ms(2u), ms(3u)), fs(103u, ms(1u), ms(4u)))
        val r = chain(p, setOf(1u), milestones, links)
        assertEquals(listOf(hops(ms(2u), 1), hops(ms(3u), 2)), r.members, "s1 has no float toward P: it is no member")
        assertEquals(setOf(101u, 102u), r.linkIds)
    }

    @Test
    fun `a seed of another project that drives P's end brings its forward chain into P's analysis`() {
        // The team's milestone x1 is in project X, upstream of P: forward from it, y1 then p1 up to P's end.
        val r = chain(p, setOf(1u), line, lineLinks)
        assertEquals(listOf(hops(ms(2u), 1), hops(ms(3u), 2)), r.members)
        assertEquals(setOf(101u, 102u), r.linkIds)
    }

    @Test
    fun `a violated link ends the chain at the violation`() {
        // x1 (Feb 8-12) -> y1 (Feb 8-12): the finish is after the start, slack -5: left out, so x1 is no member.
        val milestones = listOf(m(1u, x, week2), m(2u, y, week2), m(3u, p, week3))
        val r = chain(p, setOf(3u), milestones, lineLinks)
        assertEquals(CriticalChain(listOf(hops(ms(2u), 1)), setOf(102u)), r)
    }

    @Test
    fun `a seed with no zero-float point has no chain, and neither has a seed nothing drives`() {
        // p1 (Feb 15-19) has 5 working days of float: p2 ends P a week later. The link into p1 has slack 0 but its `to` point does not.
        val milestones = listOf(m(1u, y, week2), m(2u, p, week3), m(3u, p, week4))
        val links = listOf(fs(101u, ms(1u), ms(2u)))
        assertEquals(CriticalChain.NONE, chain(p, setOf(2u), milestones, links))
        assertEquals(5L, analyse(p, emptySet(), milestones, links).slackByMilestone[2u])
        assertEquals(CriticalChain.NONE, chain(p, setOf(3u), milestones, links), "p2 ends P and no link names it")
        assertEquals(CriticalChain.NONE, chain(p, setOf(99u), milestones, links), "an id that is no milestone of the plan")
    }

    @Test
    fun `a seed downstream of the viewed project's end contributes nothing`() {
        // Toward Y's end p1 is downstream: it has no float there, so it seeds nothing.
        assertEquals(CriticalChain.NONE, chain(y, setOf(3u), line, lineLinks))
        assertEquals(listOf(hops(ms(1u), 1)), chain(y, setOf(2u), line, lineLinks).members)
    }

    @Test
    fun `two zero-slack predecessors of the seed are both members at one hop, ordered by kind and id`() {
        val milestones = listOf(m(1u, x, week2), m(2u, y, week2), m(3u, p, week3))
        val links = listOf(fs(101u, ms(1u), ms(3u)), fs(102u, ms(2u), ms(3u)))
        val r = chain(p, setOf(3u), milestones, links)
        assertEquals(listOf(hops(ms(1u), 1), hops(ms(2u), 1)), r.members)
        assertEquals(setOf(101u, 102u), r.linkIds)
    }

    @Test
    fun `a start-to-start link is on the chain through the start point alone`() {
        val milestones = listOf(m(1u, x, week1), m(2u, p, week1))
        val r = chain(p, setOf(2u), milestones, listOf(fs(101u, ms(1u), ms(2u), DependencyType.SS)))
        assertEquals(CriticalChain(listOf(hops(ms(1u), 1)), setOf(101u)), r)
    }

    @Test
    fun `a finish-to-finish link with a lag is on the chain through the end points`() {
        // E(x1) = k+5, E(p1) = k+10: FF slack = 5 - lag, so lag 5 is met exactly (and lag 3 leaves slack 2: critical edges need 0).
        val milestones = listOf(m(1u, x, week1), m(2u, p, week2))
        val met = chain(p, setOf(2u), milestones, listOf(fs(101u, ms(1u), ms(2u), DependencyType.FF, lag = 5)))
        assertEquals(CriticalChain(listOf(hops(ms(1u), 1)), setOf(101u)), met)
        assertEquals(CriticalChain.NONE, chain(p, setOf(2u), milestones, listOf(fs(101u, ms(1u), ms(2u), DependencyType.FF, lag = 3))))
    }

    @Test
    fun `a start-to-finish link with a lag is on the chain through x1's start and p1's end`() {
        // S(x1) = k, E(p1) = k+10: SF slack = 10 - lag; lag 10 is met exactly.
        val milestones = listOf(m(1u, x, week1), m(2u, p, week2))
        val r = chain(p, setOf(2u), milestones, listOf(fs(101u, ms(1u), ms(2u), DependencyType.SF, lag = 10)))
        assertEquals(CriticalChain(listOf(hops(ms(1u), 1)), setOf(101u)), r)
    }

    @Test
    fun `a link into the end of the seed's own project is no part of the chain - the closure never turns around`() {
        // s1 (Feb 8-12) is V's only milestone, so it ends V; x1 (Feb 1-5) FF-links to V's end with lag 5 (slack 0, E(V) = k+10) and V's
        // end drives p1 (Feb 15-19). The chain through s1 is s1 -> V -> p1. Link 101 ends at E(V), a point s1 itself drives (forward
        // closure), but x1 is no predecessor of s1: its `to` is in the forward set only, so it stays out and x1 is no member.
        val milestones = listOf(m(1u, v, week2), m(2u, x, week1), m(3u, p, week3))
        val links = listOf(
            fs(101u, ms(2u), projectRef(v), DependencyType.FF, lag = 5),
            fs(102u, projectRef(v), ms(3u)),
        )
        val r = chain(p, setOf(1u), milestones, links)
        assertEquals(CriticalChain(listOf(hops(projectRef(v), 0), hops(ms(3u), 1)), setOf(102u)), r)
        // The sibling's own seed brings it in: x1 as the team's milestone makes 101 a path through a seed.
        assertEquals(setOf(101u, 102u), chain(p, setOf(1u, 2u), milestones, links).linkIds)
    }

    @Test
    fun `a project that holds the seed is named by a link at zero hops - the seed's end is the project's end`() {
        // Toward Q's end: p1 (Feb 1-5) is P's only milestone, so P (its end) -> q1 (Feb 8-12) is the whole project driving q1.
        val milestones = listOf(m(1u, p, week1), m(2u, q, week2))
        val r = chain(q, setOf(1u), milestones, listOf(fs(101u, projectRef(p), ms(2u))))
        assertEquals(listOf(hops(projectRef(p), 0), hops(ms(2u), 1)), r.members)
        assertEquals(setOf(101u), r.linkIds)
    }

    @Test
    fun `seeds change the chain and nothing else - every other member of every result is what it was without them`() {
        val milestones = line + m(4u, p, week3)
        val links = lineLinks + fs(103u, ms(2u), ms(4u))
        val roots = listOf(x, y, p, 6u)
        val plain = CriticalPathKernels.analyseAll(roots, milestones, links, WorkingCalendar.MON_FRI)
        val seeded = CriticalPathKernels.analyseAll(roots, milestones, links, WorkingCalendar.MON_FRI, setOf(3u, 4u))
        assertEquals(plain, seeded.mapValues { (_, r) -> r.copy(chain = CriticalChain.NONE) })
        assertTrue(plain.values.all { it.chain == CriticalChain.NONE }, "no seeds, no chain")
        assertTrue(seeded.getValue(p).chain.members.isNotEmpty())
        assertEquals(CriticalChain.NONE, seeded.getValue(6u).chain, "a root with nothing scheduled")
    }

    // --- the projects whose end a seed drives (`drivenEnds`) -------------------------------------------------------------------

    private fun driven(seeds: Set<UInt>, milestones: List<PlanMilestoneFact>, links: List<PlanLinkFact>) =
        CriticalPathKernels.drivenEnds(seeds, milestones, links, WorkingCalendar.MON_FRI)

    @Test
    fun `one hop downstream - the seed drives the next project's end, and never its own`() {
        assertEquals(mapOf(p to listOf(2u)), driven(setOf(2u), line, lineLinks), "y1 -> p1: P's end, not Y's own")
        assertEquals(emptyMap(), driven(setOf(3u), line, lineLinks), "p1 ends P and drives nothing beyond it")
        assertEquals(mapOf(p to listOf(2u)), driven(setOf(2u, 3u), line, lineLinks), "its own project is no key for p1 either")
    }

    @Test
    fun `one seed drives two projects, at any distance, and two seeds are listed ascending`() {
        assertEquals(mapOf(y to listOf(1u), p to listOf(1u)), driven(setOf(1u), line, lineLinks))
        assertEquals(mapOf(y to listOf(1u), p to listOf(1u, 2u)), driven(setOf(2u, 1u), line, lineLinks))
    }

    @Test
    fun `a start-to-start link drives through the start point alone`() {
        val milestones = listOf(m(1u, x, week1), m(2u, p, week1))
        assertEquals(mapOf(p to listOf(1u)), driven(setOf(1u), milestones, listOf(fs(101u, ms(1u), ms(2u), DependencyType.SS))))
    }

    @Test
    fun `a whole project's end is passed through, and its own milestone drives what follows it`() {
        val milestones = listOf(m(1u, x, week1), m(2u, v, week2), m(3u, p, week3))
        val links = listOf(fs(101u, ms(1u), projectRef(v)), fs(102u, projectRef(v), ms(3u)))
        assertEquals(mapOf(v to listOf(1u), p to listOf(1u)), driven(setOf(1u), milestones, links))
        assertEquals(mapOf(p to listOf(2u)), driven(setOf(2u), milestones, links), "v1 ends V, which drives p1")
    }

    @Test
    fun `a violated link ends the path, and so does a one-day gap`() {
        val violated = listOf(m(1u, x, week2), m(2u, y, week2), m(3u, p, week3))
        assertEquals(emptyMap(), driven(setOf(1u), violated, lineLinks), "x1 -> y1 is violated: left out")
        assertEquals(mapOf(p to listOf(2u)), driven(setOf(2u), violated, lineLinks))
        val gap = listOf(m(1u, x, week1), m(2u, p, "2027-02-09" to "2027-02-12"))
        assertEquals(emptyMap(), driven(setOf(1u), gap, listOf(fs(101u, ms(1u), ms(2u)))), "one working day of slack is not driving")
    }

    @Test
    fun `an unscheduled seed drives nothing and an id that is no milestone is ignored`() {
        val milestones = listOf(m(1u, x, week1), PlanMilestoneFact(2u, y, 1u, null), m(3u, p, week3))
        val links = lineLinks
        assertEquals(emptyMap(), driven(setOf(2u), milestones, links))
        assertEquals(emptyMap(), driven(setOf(99u), milestones, links))
        assertEquals(emptyMap(), driven(emptySet(), line, lineLinks))
    }

    @Test
    fun `a seed with slack toward its own end can still drive another project's end`() {
        // m1 (Feb 1-5) and m3 (Feb 22-26) are P's; m1 -> q1 (Feb 8-12) is tight, but P ends three weeks after m1 does.
        val milestones = listOf(m(1u, p, week1), m(2u, q, week2), m(3u, p, week4))
        val links = listOf(fs(101u, ms(1u), ms(2u)))
        assertEquals(15L, analyse(p, emptySet(), milestones, links).slackByMilestone[1u])
        assertEquals(mapOf(q to listOf(1u)), driven(setOf(1u), milestones, links))
    }

    // --- the projects whose end a project's own START drives (`startDrivenEnds`, 2.8.0) --------------------------------------------

    private fun startDriven(project: UInt, milestones: List<PlanMilestoneFact>, links: List<PlanLinkFact>) =
        CriticalPathKernels.startDrivenEnds(project, milestones, links, WorkingCalendar.MON_FRI)

    @Test
    fun `a start-to-start link out of the project to a milestone drives that milestone's project end`() {
        val milestones = listOf(m(1u, p, week1), m(2u, q, week1))
        val links = listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SS))
        assertEquals(listOf(q), startDriven(p, milestones, links))
        assertEquals(emptyMap(), driven(setOf(1u), milestones, links), "no milestone seed of drivenEnds sees it: the gap this closes")
        assertEquals(emptyList(), startDriven(q, milestones, links), "the link leaves P's start, not Q's")
    }

    @Test
    fun `a start-to-finish link with a lag drives when it is met exactly, and not with a day or more of slack`() {
        // S(P) = k, E(q1) = k+10: SF slack = 10 - lag.
        val milestones = listOf(m(1u, p, week1), m(2u, q, week2))
        assertEquals(listOf(q), startDriven(p, milestones, listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SF, 10))))
        assertEquals(emptyList(), startDriven(p, milestones, listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SF, 9))))
    }

    @Test
    fun `a link to a whole project - its start or its end - drives that project's end`() {
        val ss = listOf(m(1u, p, week1), m(2u, q, week1))
        val toStart = listOf(fs(101u, projectRef(p), projectRef(q), DependencyType.SS))
        assertEquals(listOf(q), startDriven(p, ss, toStart), "S(P) -> S(Q), then through q1")
        val sf = listOf(m(1u, p, week1), m(2u, q, week2))
        val toEnd = listOf(fs(101u, projectRef(p), projectRef(q), DependencyType.SF, 10))
        assertEquals(listOf(q), startDriven(p, sf, toEnd), "S(P) -> E(Q) itself")
    }

    @Test
    fun `two projects on, at any distance over zero-slack edges, ascending`() {
        // S(P) -SS-> S(q1), q1 ends Q, then q1 -FS-> y1 (Feb 8-12) ends Y.
        val milestones = listOf(m(1u, p, week1), m(2u, q, week1), m(3u, y, week2))
        val links = listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SS), fs(102u, ms(2u), ms(3u)))
        assertEquals(listOf(y, q), startDriven(p, milestones, links))
    }

    @Test
    fun `one working day of slack is not driving, a violated link and an unscheduled end are left out`() {
        val slack = listOf(m(1u, p, week1), m(2u, q, "2027-02-02" to "2027-02-05"))
        assertEquals(emptyList(), startDriven(p, slack, listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SS))))
        val violated = listOf(m(1u, p, week2), m(2u, q, week1))
        val link = listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SS))
        assertEquals(emptyList(), startDriven(p, violated, link), "q1 starts before P")
        val unscheduled = listOf(m(1u, p, week1), PlanMilestoneFact(2u, q, 1u, null))
        assertEquals(emptyList(), startDriven(p, unscheduled, listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SS))))
        val idle = listOf(PlanMilestoneFact(1u, p, 1u, null), m(2u, q, week1))
        assertEquals(emptyList(), startDriven(p, idle, listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SS))), "P has no start value")
    }

    @Test
    fun `a link to the project's own milestone is not followed, and neither is containment or a link from its end`() {
        // S(P) -SS-> S(p2) is tight and p2 drives q1 (Feb 8-12), so the MILESTONE seed sees Q; the project's start does not.
        val own = listOf(m(1u, p, week1), m(2u, p, week1), m(3u, q, week2))
        val ownLinks = listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SS), fs(102u, ms(2u), ms(3u)))
        assertEquals(emptyList(), startDriven(p, own, ownLinks))
        assertEquals(mapOf(q to listOf(2u)), driven(setOf(2u), own, ownLinks))
        // Containment S(P) -> S(p1) -> E(p1) -> q1 is p1's drive, not the start's; an FS link out of P is an END link.
        val contained = listOf(m(1u, p, week1), m(2u, q, week2))
        assertEquals(emptyList(), startDriven(p, contained, listOf(fs(101u, ms(1u), ms(2u)))))
        assertEquals(emptyList(), startDriven(p, contained, listOf(fs(101u, projectRef(p), ms(2u)))))
        assertEquals(mapOf(q to listOf(1u)), driven(setOf(1u), contained, listOf(fs(101u, ms(1u), ms(2u)))))
    }

    private fun worlds(): List<Pair<List<PlanMilestoneFact>, List<PlanLinkFact>>> = listOf(
        line to lineLinks,
        (line + m(4u, p, week3)) to (lineLinks + fs(103u, ms(2u), ms(4u))),
        listOf(m(1u, x, week1), m(2u, v, week2), m(3u, p, week3)) to
            listOf(fs(101u, ms(1u), projectRef(v)), fs(102u, projectRef(v), ms(3u))),
        listOf(m(1u, x, week2), m(2u, y, week2), m(3u, p, week3)) to lineLinks,
        listOf(m(1u, x, week1), m(2u, p, week1)) to listOf(fs(101u, ms(1u), ms(2u), DependencyType.SS)),
        listOf(m(1u, x, week1), m(2u, p, week2)) to listOf(fs(101u, ms(1u), ms(2u), DependencyType.FF, lag = 5)),
        listOf(m(1u, x, week1), m(2u, p, week2)) to listOf(fs(101u, ms(1u), ms(2u), DependencyType.SF, lag = 10)),
        listOf(m(1u, v, week2), m(2u, x, week1), m(3u, p, week3)) to
            listOf(fs(101u, ms(2u), projectRef(v), DependencyType.FF, lag = 5), fs(102u, projectRef(v), ms(3u))),
        listOf(m(1u, p, week1), m(2u, q, week2), m(3u, p, week4)) to listOf(fs(101u, ms(1u), ms(2u))),
        // project-level SS and SF links (2.8.0)
        listOf(m(1u, p, week1), m(2u, q, week1)) to listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SS)),
        listOf(m(1u, p, week1), m(2u, q, week2)) to listOf(fs(101u, projectRef(p), projectRef(q), DependencyType.SF, lag = 10)),
        listOf(m(1u, p, week1), m(2u, q, week1), m(3u, y, week2)) to
            listOf(fs(101u, projectRef(p), projectRef(q), DependencyType.SS), fs(102u, ms(2u), ms(3u))),
        listOf(m(1u, p, week1), m(2u, p, week1), m(3u, q, week2)) to
            listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SS), fs(102u, ms(2u), ms(3u))),
        listOf(m(1u, p, week1), m(2u, q, week1), m(3u, v, week3)) to
            listOf(fs(101u, projectRef(p), ms(2u), DependencyType.SS), fs(102u, projectRef(q), projectRef(v), DependencyType.FF, lag = 10)),
    )

    @Test
    fun `a project's own page lists exactly the seeds that drive its end - the same answer both ways`() {
        for ((milestones, links) in worlds()) {
            val ids = milestones.map { it.id }.toSet()
            val seedSets = listOf(ids, ids.filter { it % 2u == 1u }.toSet(), setOf(ids.min()))
            for (seeds in seedSets) {
                val answer = driven(seeds, milestones, links)
                for (project in milestones.map { it.projectId }.toSet() + 6u) {
                    val critical = analyse(project, emptySet(), milestones, links).upstream
                        .filter { it.critical && it.ref.kind == EndpointKind.MILESTONE && it.ref.id in seeds }.map { it.ref.id }.sorted()
                    assertEquals(critical, answer[project].orEmpty(), "project $project, seeds $seeds, world $milestones")
                }
            }
        }
    }

    @Test
    fun `a project's start drives D only if D's page lists it critical, and a critical project is explained by its milestones or start`() {
        for ((milestones, links) in worlds()) {
            val projects = milestones.map { it.projectId }.toSet() + 6u
            for (project in projects) {
                val own = milestones.filter { it.projectId == project }.map { it.id }.toSet()
                val byStart = startDriven(project, milestones, links)
                val byMilestones = driven(own, milestones, links).keys
                for (d in projects) {
                    val critical = analyse(d, emptySet(), milestones, links).upstream
                        .any { it.critical && it.ref.kind == EndpointKind.PROJECT && it.ref.id == project }
                    if (d in byStart) assertTrue(critical, "project $project's start drives $d, so $d's page lists it: $milestones $links")
                    if (critical && d != project) {
                        assertTrue(d in byStart || d in byMilestones, "$d lists project $project critical: milestones or start drive it")
                    }
                }
                assertTrue(project !in byStart, "a project's start never drives its own end")
            }
        }
    }

    @Test
    fun `a fully tight grid of a hundred projects is answered exactly`() {
        // Cell (r, c) = project r * 10 + c + 1 with one milestone in week c; (r, c) -> (r, c + 1) and (r, c) -> (r + 1, c + 1), all tight.
        fun id(r: Int, c: Int) = (r * 10 + c + 1).toUInt()
        val monday = LocalDate.parse("2027-02-01")
        val milestones = (0 until 10).flatMap { r ->
            (0 until 10).map { c ->
                PlanMilestoneFact(id(r, c), id(r, c), 1u, DaySpan(monday.plusWeeks(c.toLong()), monday.plusWeeks(c.toLong()).plusDays(4)))
            }
        }
        var link = 1000u
        val links = (0 until 10).flatMap { r ->
            (0 until 9).flatMap { c ->
                listOf(r, r + 1).filter { it < 10 }.map { rr -> fs(link++, ms(id(r, c)), ms(id(rr, c + 1))) }
            }
        }
        val answer = driven(milestones.map { it.id }.toSet(), milestones, links)
        for (r in 0 until 10) for (c in 0 until 10) {
            val expected = (0 until 10).flatMap { r0 -> (0 until c).filter { c0 -> r - r0 in 0..(c - c0) }.map { c0 -> id(r0, c0) } }
                .sorted()
            assertEquals(expected, answer[id(r, c)].orEmpty(), "cell ($r, $c)")
        }
    }
}
