package ch.nokillswit.planning

import ch.nokillswit.infra.time.WorkingCalendar
import java.util.TreeMap
import java.util.TreeSet

/** What drives a project's end on a page: its milestones [milestoneIds] (their START) and, if [startOf] is set, that project's START. */
class Drivers(val milestoneIds: Collection<UInt>, val startOf: UInt? = null)

/**
 * One entity of a driven chain: [hops] the fewest links from the nearest driver (a link costs 1, containment 0), [chainOf] the driven
 * projects (ascending) whose path holds it.
 */
data class DrivenMember(val ref: EndpointRef, val hops: Int, val chainOf: List<UInt>)

/**
 * The paths [DrivenChainKernels.pathsToEnds] found: the [members] (every entity a path link names, the page's own rows left out; in a
 * deterministic order of their own, the order a response shows is `assembleCriticalChain`'s), the links between two of them
 * ([memberLinkIds]) and the links with an end in the page's own rows ([pageLinkIds], its `dependencies[]`).
 */
class DrivenPaths(val members: List<DrivenMember>, val memberLinkIds: Set<UInt>, val pageLinkIds: Set<UInt>) {
    companion object {
        val NONE = DrivenPaths(emptyList(), emptySet(), emptySet())
    }
}

/**
 * The paths from a page's drivers to the END of the projects they drive (`timeline-links.md` "The driven chain"), a pure kernel on the
 * graph primitives of `CriticalPathGraph.kt` (the zero-slack edges of [tightEdges]; the calendar is a parameter like the others). For one
 * driven project Z, a link is on a path when it is tight, its `from` point is reachable over tight edges from Z's drivers (forward only:
 * what feeds a driver is not asked) and its `to` point reaches END(Z) over tight edges; so every path link lies on a zero-slack route
 * from a driver to Z's end, and `CriticalPathKernels.analyse(Z)` lists every member as critical.
 *
 * A driver is the START of a page milestone and, for a project's own start ([Drivers.startOf], 2.8.0, mirroring
 * [CriticalPathKernels.startDrivenEnds]), a tight link leaving START(project) for something outside it. Members are the entities the path
 * links name, minus the page's own rows ([ownMilestones], [ownProjects]); a project met only through containment is named by no link.
 */
object DrivenChainKernels {
    fun pathsToEnds(
        driven: Map<UInt, Drivers>,
        ownMilestones: Set<UInt>,
        ownProjects: Set<UInt>,
        milestones: Collection<PlanMilestoneFact>,
        links: Collection<PlanLinkFact>,
        calendar: WorkingCalendar,
    ): DrivenPaths {
        if (driven.isEmpty()) return DrivenPaths.NONE
        val (into, out) = tightEdges(Values(milestones, calendar), milestones, links)
        val nearest = HashMap<EndpointRef, Int>()
        val chainOf = HashMap<EndpointRef, TreeSet<UInt>>()
        val memberLinks = HashSet<UInt>()
        val pageLinks = HashSet<UInt>()
        val startLinksOf = HashMap<UInt, List<Edge>>()

        fun own(ref: EndpointRef) =
            if (ref.kind == EndpointKind.MILESTONE) ref.id in ownMilestones else ref.id in ownProjects

        for ((z, drivers) in TreeMap(driven)) {
            val toEnd = reaching(TimePoint(EndpointRef(EndpointKind.PROJECT, z), TimeSide.END), into)
            val startLinks = drivers.startOf?.let { startLinksOf.getOrPut(it) { startLinks(it, out, milestones) } }.orEmpty()
            val hops = forwardHops(drivers, startLinks, out)
            val onPath = HashMap<UInt, Edge>()
            for (point in hops.keys) for (e in out[point].orEmpty()) if (e.linkId != null && e.to in toEnd) onPath[e.linkId] = e
            for (e in startLinks) if (e.to in toEnd) onPath[checkNotNull(e.linkId)] = e
            for (e in onPath.values) {
                val ends = listOf(e.from.entity, e.to.entity)
                (if (ends.any(::own)) pageLinks else memberLinks).add(checkNotNull(e.linkId))
                for (ref in ends.filterNot(::own)) {
                    val at = TimeSide.entries.mapNotNull { hops[TimePoint(ref, it)] }.minOrNull() ?: 0
                    nearest.merge(ref, at) { a, b -> minOf(a, b) }
                    chainOf.getOrPut(ref) { TreeSet() }.add(z)
                }
            }
        }
        val members = nearest.map { (ref, hops) -> DrivenMember(ref, hops, chainOf.getValue(ref).toList()) }
        // A stable order for callers and tests; what a response lists, and in which order, is assembleCriticalChain's (MEMBER_ORDER).
        return DrivenPaths(members.sortedWith(compareBy({ it.hops }, { it.ref.kind }, { it.ref.id })), memberLinks, pageLinks)
    }

    /** The tight links leaving START([project]) for something outside the project (a link to its own milestone is not followed). */
    private fun startLinks(project: UInt, out: Map<TimePoint, List<Edge>>, milestones: Collection<PlanMilestoneFact>): List<Edge> {
        val own = milestones.filter { it.projectId == project }.mapTo(HashSet()) { it.id }
        return out[TimePoint(EndpointRef(EndpointKind.PROJECT, project), TimeSide.START)].orEmpty()
            .filter { it.linkId != null && !(it.to.entity.kind == EndpointKind.MILESTONE && it.to.entity.id in own) }
    }

    /** The fewest links from the drivers to every point they reach over [out]; the first link of a start driver counts. */
    private fun forwardHops(drivers: Drivers, startLinks: List<Edge>, out: Map<TimePoint, List<Edge>>): Map<TimePoint, Int> {
        val seeds = drivers.milestoneIds.map { TimePoint(EndpointRef(EndpointKind.MILESTONE, it), TimeSide.START) }
        val hops = HashMap(hopsFrom(seeds, out) { it.to })
        for ((point, h) in hopsFrom(startLinks.map { it.to }, out) { it.to }) hops.merge(point, h + 1) { a, b -> minOf(a, b) }
        return hops
    }
}
