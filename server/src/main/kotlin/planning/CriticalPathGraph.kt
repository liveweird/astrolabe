package ch.nokillswit.planning

import ch.nokillswit.infra.time.WorkingCalendar

/**
 * The graph primitives of [CriticalPathKernels] (`planning-model.md` "The critical path"), pure and internal so the kernels share one
 * build of the graph: an included edge `from -> to` with its [slack] (`value(to) - value(from) - offset`), and [linkId] set when it is a
 * dependency link (null for containment and a milestone's start-to-end).
 */
internal class Edge(val from: TimePoint, val to: TimePoint, val slack: Long, val linkId: UInt?)

/** The half-open working-day values of every entity with scheduled work. */
internal class Values(milestones: Collection<PlanMilestoneFact>, calendar: WorkingCalendar) {
    private val start = HashMap<EndpointRef, Long>()
    private val end = HashMap<EndpointRef, Long>()

    init {
        for (m in milestones) {
            val span = m.span ?: continue
            val s = calendar.workingDayIndex(calendar.nextWorkingDayOnOrAfter(span.start))
            val e = calendar.workingDayIndex(calendar.previousWorkingDayOnOrBefore(span.end)) + 1
            start[EndpointRef(EndpointKind.MILESTONE, m.id)] = s
            end[EndpointRef(EndpointKind.MILESTONE, m.id)] = e
            val project = EndpointRef(EndpointKind.PROJECT, m.projectId)
            start.merge(project, s) { a, b -> minOf(a, b) }
            end.merge(project, e) { a, b -> maxOf(a, b) }
        }
    }

    fun of(point: TimePoint): Long? = (if (point.side == TimeSide.START) start else end)[point.entity]
}

/** Every included edge, keyed by its `to` point (the walk runs from the viewed project's end backwards). */
internal fun incomingEdges(
    values: Values,
    milestones: Collection<PlanMilestoneFact>,
    links: Collection<PlanLinkFact>,
): Map<TimePoint, List<Edge>> {
    val incoming = HashMap<TimePoint, MutableList<Edge>>()

    fun add(from: TimePoint, to: TimePoint, offset: Long, linkId: UInt?) {
        val a = values.of(from) ?: return
        val b = values.of(to) ?: return
        val slack = b - a - offset
        if (slack >= 0) incoming.getOrPut(to) { ArrayList() }.add(Edge(from, to, slack, linkId))
    }
    for (m in milestones) {
        if (m.span == null) continue
        val milestone = EndpointRef(EndpointKind.MILESTONE, m.id)
        val s = TimePoint(milestone, TimeSide.START)
        val e = TimePoint(milestone, TimeSide.END)
        add(s, e, checkNotNull(values.of(e)) - checkNotNull(values.of(s)), null)
        val project = EndpointRef(EndpointKind.PROJECT, m.projectId)
        add(TimePoint(project, TimeSide.START), s, 0, null)
        add(e, TimePoint(project, TimeSide.END), 0, null)
    }
    for (link in links) {
        val edge = DependencyEdge(link.predecessor, link.successor, link.type)
        add(edge.from, edge.to, link.lagDays.toLong(), link.id)
    }
    return incoming
}

/** The zero-slack edges of [incomingEdges], by their `to` point and by their `from` point. */
internal fun tightEdges(
    values: Values,
    milestones: Collection<PlanMilestoneFact>,
    links: Collection<PlanLinkFact>,
): Pair<Map<TimePoint, List<Edge>>, Map<TimePoint, List<Edge>>> {
    val into = HashMap<TimePoint, List<Edge>>()
    val out = HashMap<TimePoint, MutableList<Edge>>()
    for ((head, edges) in incomingEdges(values, milestones, links)) {
        val tight = edges.filter { it.slack == 0L }
        into[head] = tight
        for (e in tight) out.getOrPut(e.from) { ArrayList() }.add(e)
    }
    return into to out
}

/**
 * The fewest links from [seeds] to every point they reach over [edges] (keyed by the point an edge is left from; [next] is its
 * other end): a 0-1 search, a link costs 1 and containment or a milestone's start-to-end 0. The graph is acyclic, so it ends.
 */
internal fun hopsFrom(
    seeds: Collection<TimePoint>,
    edges: Map<TimePoint, List<Edge>>,
    next: (Edge) -> TimePoint,
): Map<TimePoint, Int> {
    val hops = HashMap<TimePoint, Int>()
    val queue = ArrayDeque<TimePoint>()
    for (seed in seeds) {
        hops[seed] = 0
        queue.addLast(seed)
    }
    while (queue.isNotEmpty()) {
        val v = queue.removeFirst()
        val here = hops.getValue(v)
        for (e in edges[v].orEmpty()) {
            val cost = if (e.linkId != null) 1 else 0
            val w = next(e)
            if (here + cost >= (hops[w] ?: Int.MAX_VALUE)) continue
            hops[w] = here + cost
            if (cost == 0) queue.addFirst(w) else queue.addLast(w)
        }
    }
    return hops
}

/** Every point that can reach [root] over [incoming], [root] included. */
internal fun reaching(root: TimePoint, incoming: Map<TimePoint, List<Edge>>): Set<TimePoint> {
    val seen = hashSetOf(root)
    val stack = ArrayDeque(listOf(root))
    while (stack.isNotEmpty()) {
        for (e in incoming[stack.removeLast()].orEmpty()) if (seen.add(e.from)) stack.addLast(e.from)
    }
    return seen
}
