package ch.nokillswit.planning

import ch.nokillswit.infra.time.WorkingCalendar
import kotlinx.serialization.Serializable

/** At most this many NON-critical upstream entities are listed; the critical ones are never cut. */
const val UPSTREAM_CAP = 100

/**
 * The project view's `criticalPath`: the [upstream] entities of OTHER projects whose slip would eventually move this project's end -
 * the critical ones first (the chain, read from its origin by start date), then the rest by slack - and whether the non-critical
 * part was cut at [UPSTREAM_CAP].
 */
@Serializable
data class CriticalPath(val upstream: List<UpstreamEntity>, val upstreamTruncated: Boolean)

/**
 * A milestone or a project of another project that lies upstream of the viewed project's end. For a project [projectId] is its own
 * id; the dates are the STORED ones (a project's derived span). [slackDays] >= 0, [critical] = zero slack, [hops] >= 1 = the fewest
 * links to the viewed project ([UpstreamRef]).
 */
@Serializable
data class UpstreamEntity(
    val kind: EndpointKind,
    val id: UInt,
    val name: String,
    val projectId: UInt,
    val projectName: String,
    val startDate: String,
    val endDate: String,
    val slackDays: Int,
    val critical: Boolean,
    val hops: Int,
)

/** The critical chain from its origin: start date, end date, name (case-insensitive), kind, id. */
private val CHAIN_ORDER: Comparator<UpstreamEntity> =
    compareBy({ it.startDate }, { it.endDate }, { it.name.lowercase() }, { it.kind }, { it.id })

/** The non-critical rest: the least slack first, then like the chain. */
private val SLACK_ORDER: Comparator<UpstreamEntity> =
    compareBy<UpstreamEntity> { it.slackDays }.then(CHAIN_ORDER)

/**
 * Orders [entries] for the wire and applies the cap: every critical entry (never truncated) in [CHAIN_ORDER], then the others by
 * [SLACK_ORDER], at most [cap] of them (`upstreamTruncated` when more existed).
 */
fun orderUpstream(entries: List<UpstreamEntity>, cap: Int = UPSTREAM_CAP): CriticalPath {
    val (critical, rest) = entries.partition { it.critical }
    val others = rest.sortedWith(SLACK_ORDER)
    return CriticalPath(critical.sortedWith(CHAIN_ORDER) + others.take(cap), others.size > cap)
}

/**
 * What [loadCriticalPath] hands the project view: the kernel's per-milestone figures and the wire block, and the rows it already
 * holds ([milestones] with their team's name, the active [projectNames], the [links]) for [chain].
 */
internal class ProjectCriticalPath(
    val result: CriticalPathResult,
    val view: CriticalPath,
    private val milestones: List<MilestoneFactRow>,
    private val projectNames: Map<UInt, String>,
    private val links: List<PlanLinkFact>,
    /** Project id to the ascending ids of the viewed project's milestones driving that project's end ([CriticalPathKernels.drivenEnds]). */
    private val driven: Map<UInt, List<UInt>> = emptyMap(),
    /** Ids of the projects the viewed project's own START drives ([CriticalPathKernels.startDrivenEnds], 2.8.0). */
    private val drivenByStart: Set<UInt> = emptySet(),
    /** What the driven chain leaves out and the calendar it runs on (2.9.0); null = no `drivenChain`. */
    private val page: DrivenPage? = null,
) {
    /**
     * The project view's `criticalChain` (2.4.0): every critical upstream entity of [projectId] (whatever its distance, `hops` the
     * fewest links to the project) and the critical links between two of them, assembled by [assembleCriticalChain] from the SAME
     * read ([result]'s `upstream` and `criticalDependencies`; no extra statement). A link with an end in the project itself is a
     * `dependencies[]` row with `critical: true` and is not repeated; the project's own milestones are never members. Since 2.6.0 it
     * also names the OTHER projects whose end the project's milestones drive ([driven], capped by [maxDrivenProjects] and
     * [maxDrivenPairs]; the same read, one more kernel pass), and since 2.8.0 those its own start drives ([drivenByStart]). Since
     * 2.9.0 the way to those ends is its `drivenChain` ([withDrivenChain], its own caps).
     */
    fun chain(
        projectId: UInt,
        maxMembers: Int,
        maxLinks: Int,
        maxDrivenProjects: Int = MAX_TEAM_DRIVEN_PROJECTS,
        maxDrivenPairs: Int = MAX_TEAM_DRIVEN_PAIRS,
    ): TeamCriticalChain {
        val members = result.upstream.filter { it.critical }
        return assembleCriticalChain(
            hops = members.associate { it.ref to it.hops },
            chainOf = members.associate { it.ref to listOf(projectId) },
            linkIds = result.criticalDependencies,
            milestones = milestones, projectNames = projectNames, links = links,
            maxMembers = maxMembers, maxLinks = maxLinks,
        ).withDriven(driven, projectNames, maxDrivenProjects, maxDrivenPairs, drivenByStart)
            .withDrivenChain(page, emptySet(), milestones, projectNames, links, maxMembers, maxLinks)
    }
}

/**
 * Loads the whole active plan graph (every milestone with its name, every link, every project name: the roadmap's shared loaders)
 * INSIDE the view's snapshot and runs [CriticalPathKernels] for project [projectId]. A milestone whose project row is not active
 * (only a hand-edited database has one) is left out, so every upstream entry can name its project.
 */
internal suspend fun loadCriticalPath(projectId: UInt, calendar: WorkingCalendar): ProjectCriticalPath {
    val projectNames = activeProjectNames()
    val rows = milestoneFacts().filter { it.fact.projectId in projectNames }
    val facts = rows.map { it.fact }
    val links = linkFacts()
    val result = CriticalPathKernels.analyse(projectId, facts, links, calendar)
    val own = facts.filter { it.projectId == projectId }.mapTo(HashSet()) { it.id }
    val driven = CriticalPathKernels.drivenEnds(own, facts, links, calendar)
    val byStart = CriticalPathKernels.startDrivenEnds(projectId, facts, links, calendar).toSet()
    val milestones = rows.associateBy { it.fact.id }
    val projectSpans = RoadmapKernels.projectSpans(facts)
    // Every upstream entity has scheduled work (it has values), so its row, name and span exist: a miss is a broken invariant, fail closed.
    val entries = result.upstream.map { up ->
        val ref = up.ref
        val milestone = if (ref.kind == EndpointKind.MILESTONE) checkNotNull(milestones[ref.id]) else null
        val owner = milestone?.fact?.projectId ?: ref.id
        val span = checkNotNull(if (milestone != null) milestone.fact.span else projectSpans[ref.id])
        UpstreamEntity(
            kind = ref.kind,
            id = ref.id,
            name = milestone?.name ?: projectNames.getValue(ref.id),
            projectId = owner,
            projectName = projectNames.getValue(owner),
            startDate = span.start.toString(),
            endDate = span.end.toString(),
            slackDays = Math.toIntExact(up.slackDays),
            critical = up.critical,
            hops = up.hops,
        )
    }
    val page = DrivenPage(calendar, own, setOf(projectId), projectId)
    return ProjectCriticalPath(result, orderUpstream(entries), rows, projectNames, links, driven, byStart, page)
}

/**
 * What [loadCriticalPaths] read: the kernel's answer per project, and the rows it already holds ([milestones] with their
 * team's name, the active [projectNames], the [links]), which the team view's chain block names its members and links from.
 */
internal class CriticalPathsLoad(
    val results: Map<UInt, CriticalPathResult>,
    val milestones: List<MilestoneFactRow>,
    val projectNames: Map<UInt, String>,
    val links: List<PlanLinkFact>,
    /** Project id to the ascending seed milestones driving that project's end ([CriticalPathKernels.drivenEnds]); empty without seeds. */
    val driven: Map<UInt, List<UInt>> = emptyMap(),
    /** The team's own rows and the calendar of the driven chain (2.9.0); null without seeds. */
    val page: DrivenPage? = null,
) {
    companion object {
        val EMPTY = CriticalPathsLoad(emptyMap(), emptyList(), emptyMap(), emptyList())
    }
}

/**
 * The critical path of every project of [projectIds] over ONE load of the plan graph and ONE build of the kernel's edges
 * ([CriticalPathKernels.analyseAll]), INSIDE the caller's snapshot: the same graph and the same figures as [loadCriticalPath] per
 * project, without the upstream entries' names (a team view reads only the slack and the chain's ids). [chainSeeds] (the team's
 * milestone ids, only when the chain block is asked for) adds each result's chain through them and the load's `driven` ends (the
 * projects, the team works on or not, whose end a seed drives); no extra statement either way.
 */
internal suspend fun loadCriticalPaths(
    projectIds: Collection<UInt>,
    calendar: WorkingCalendar,
    chainSeeds: Set<UInt> = emptySet(),
): CriticalPathsLoad {
    if (projectIds.isEmpty()) return CriticalPathsLoad.EMPTY
    val projectNames = activeProjectNames()
    val rows = milestoneFacts().filter { it.fact.projectId in projectNames }
    val links = linkFacts()
    val facts = rows.map { it.fact }
    val results = CriticalPathKernels.analyseAll(projectIds, facts, links, calendar, chainSeeds)
    val driven = if (chainSeeds.isEmpty()) emptyMap() else CriticalPathKernels.drivenEnds(chainSeeds, facts, links, calendar)
    val page = DrivenPage(calendar, chainSeeds).takeIf { chainSeeds.isNotEmpty() }
    return CriticalPathsLoad(results, rows, projectNames, links, driven, page)
}
