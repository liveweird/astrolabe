@file:OptIn(ExperimentalSerializationApi::class)

package ch.nokillswit.planning

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import java.util.TreeSet

/** At most this many members of a chain block (the team view's and the project view's) are listed, the nearest first. */
const val MAX_TEAM_CHAIN_MEMBERS = 100

/** At most this many links of a chain block (the team view's and the project view's) are listed (both ends are listed members). */
const val MAX_TEAM_CHAIN_LINKS = 500

/** At most this many driven projects ([TeamCriticalChain.drivenProjects]) are listed. */
const val MAX_TEAM_DRIVEN_PROJECTS = 100

/** At most this many (project, milestone) pairs are listed over all of [TeamCriticalChain.drivenProjects]. */
const val MAX_TEAM_DRIVEN_PAIRS = 1_000

/**
 * The chain block both views share. The team view's `criticalChain` (1.27, `?criticalChain=true` only): the critical chain's members
 * that are NOT the team's own milestones - other teams' milestones, and a whole project when a chain link names it - and the chain's
 * [links] between two such members. The project view's (2.4.0, always): the critical upstream entities of the project, the same
 * shape. [links] with an end in the viewed team's or project's own milestones are already `dependencies[]` rows, `critical: true`.
 * [truncated]: either list was cut at [MAX_TEAM_CHAIN_MEMBERS] / [MAX_TEAM_CHAIN_LINKS].
 *
 * Both views (2.5.0 the team's, 2.6.0 the project's): [drivenProjects] are the OTHER projects whose end a milestone of the team (the
 * project) drives (zero slack toward it, whether or not the team works on it), present only when there is one; [drivenTruncated] is
 * `true` only when that list was cut at [MAX_TEAM_DRIVEN_PROJECTS] / [MAX_TEAM_DRIVEN_PAIRS], else absent. 2.9.0: [drivenChain] is
 * the way to those ends ([TeamDrivenChain], its own caps), present only when [drivenProjects] has a project with a path.
 */
@Serializable
data class TeamCriticalChain(
    val members: List<TeamChainMember>,
    val links: List<TeamChainLink>,
    val truncated: Boolean,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val drivenProjects: List<TeamDrivenProject>? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val drivenTruncated: Boolean? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val drivenChain: TeamDrivenChain? = null,
)

/**
 * One project whose end the viewed team's (project's) milestones [milestoneIds] (ascending, none of this project) drive. 2.8.0:
 * [drivenByStart] is `true` (else absent, project view only) when a zero-slack link out of the viewed project's own START drives it
 * too (`CriticalPathKernels.startDrivenEnds`); then [milestoneIds] may be empty.
 */
@Serializable
data class TeamDrivenProject(
    val projectId: UInt,
    val projectName: String,
    val milestoneIds: List<UInt>,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val drivenByStart: Boolean? = null,
)

/**
 * One member: a milestone ([teamId]/[teamName] its team, [projectId] its project) or a whole project ([projectId] its own id, no
 * team; the dates its derived span). [hops] is the fewest links to one of the team's milestones, [chainOf] the ids of the team's
 * projects (ascending) whose chain holds it.
 */
@Serializable
data class TeamChainMember(
    val kind: EndpointKind,
    val id: UInt,
    val name: String,
    val projectId: UInt,
    val projectName: String,
    val teamId: UInt?,
    val teamName: String?,
    val startDate: String,
    val endDate: String,
    val hops: Int,
    val chainOf: List<UInt>,
)

/** One chain link between two listed members, by id and kind (the members carry the names). */
@Serializable
data class TeamChainLink(val id: UInt, val predecessor: EndpointRef, val successor: EndpointRef, val type: DependencyType, val lagDays: Int)

/** Nearest first, then like the project view's chain: start date, end date, name (case-insensitive), kind, id. */
private val MEMBER_ORDER: Comparator<TeamChainMember> =
    compareBy({ it.hops }, { it.startDate }, { it.endDate }, { it.name.lowercase() }, { it.kind }, { it.id })

/**
 * Assembles the team view's block (pure) from [load], whose results hold one [CriticalChain] per project the team works on: the union
 * of their members (one per kind and id: `hops` the minimum, `chainOf` the union) and links (one per id), then [assembleCriticalChain].
 */
internal fun teamCriticalChain(
    load: CriticalPathsLoad,
    maxMembers: Int,
    maxLinks: Int,
    maxDrivenProjects: Int = MAX_TEAM_DRIVEN_PROJECTS,
    maxDrivenPairs: Int = MAX_TEAM_DRIVEN_PAIRS,
): TeamCriticalChain {
    val hops = HashMap<EndpointRef, Int>()
    val chainOf = HashMap<EndpointRef, TreeSet<UInt>>()
    val linkIds = HashSet<UInt>()
    for ((projectId, result) in load.results) {
        for (member in result.chain.members) {
            hops.merge(member.ref, member.hops) { a, b -> minOf(a, b) }
            chainOf.getOrPut(member.ref) { TreeSet() }.add(projectId)
        }
        linkIds.addAll(result.chain.linkIds)
    }
    val chain = assembleCriticalChain(hops, chainOf, linkIds, load.milestones, load.projectNames, load.links, maxMembers, maxLinks)
        .withDriven(load.driven, load.projectNames, maxDrivenProjects, maxDrivenPairs)
    // A project the team works on is already a chain root: its path is drawn today.
    return chain.withDrivenChain(load.page, load.results.keys, load.milestones, load.projectNames, load.links, maxMembers, maxLinks)
}

/**
 * This block with its [drivenProjects] keys filled from [driven] and the projects [byStart] the viewed project's own start drives
 * (both views' tail; the team view passes none): each key stays absent when it has nothing to say.
 */
internal fun TeamCriticalChain.withDriven(
    driven: Map<UInt, List<UInt>>,
    projectNames: Map<UInt, String>,
    maxProjects: Int,
    maxPairs: Int,
    byStart: Set<UInt> = emptySet(),
): TeamCriticalChain {
    val (kept, cut) = drivenProjects(driven, projectNames, maxProjects, maxPairs, byStart)
    return copy(drivenProjects = kept.ifEmpty { null }, drivenTruncated = true.takeIf { cut })
}

/**
 * The driven projects (pure): one row per key of [driven] (project to its ascending seed ids) or of [byStart] (the start counts as
 * ONE pair and is kept first), ordered by name (case-insensitive) then id and cut in that order at [maxProjects] rows and
 * [maxPairs] pairs over all rows (a row that loses ids keeps its smallest; a row with none left is dropped). The flag is true when
 * anything was dropped, so exactly the cap is not a cut.
 */
internal fun drivenProjects(
    driven: Map<UInt, List<UInt>>,
    projectNames: Map<UInt, String>,
    maxProjects: Int,
    maxPairs: Int,
    byStart: Set<UInt> = emptySet(),
): Pair<List<TeamDrivenProject>, Boolean> {
    val ordered = (driven.keys + byStart).sortedWith(compareBy({ projectNames.getValue(it).lowercase() }, { it }))
    val kept = ArrayList<TeamDrivenProject>()
    var pairs = 0
    var cut = false
    for (projectId in ordered) {
        val ids = driven[projectId].orEmpty().sorted()
        val start = projectId in byStart
        val need = ids.size + (if (start) 1 else 0)
        val room = minOf(need, maxPairs - pairs)
        if (kept.size >= maxProjects || room <= 0 || room < need) cut = true
        if (kept.size >= maxProjects || room <= 0) continue
        val own = ids.take(room - (if (start) 1 else 0))
        kept.add(TeamDrivenProject(projectId, projectNames.getValue(projectId), own, true.takeIf { start }))
        pairs += room
    }
    return kept to cut
}

/**
 * The block both views share (pure): one member per ref of [hops] (its fewest links, the ids of [chainOf] the projects whose chain
 * holds it), named and dated from [milestones] and [projectNames], ordered by [MEMBER_ORDER] and cut at [maxMembers]; every member
 * with fewer hops is kept, so a cut shortens the far end of the chain. A link of [links] is listed only when its id is in [linkIds]
 * and both its ends are kept members, nearest first (the larger of its ends' hops, then the id), at most [maxLinks].
 */
internal fun assembleCriticalChain(
    hops: Map<EndpointRef, Int>,
    chainOf: Map<EndpointRef, Collection<UInt>>,
    linkIds: Set<UInt>,
    milestones: List<MilestoneFactRow>,
    projectNames: Map<UInt, String>,
    links: List<PlanLinkFact>,
    maxMembers: Int,
    maxLinks: Int,
): TeamCriticalChain {
    val rows = milestones.associateBy { it.fact.id }
    val projectSpans by lazy { RoadmapKernels.projectSpans(milestones.map { it.fact }) }
    // Every member has scheduled work, so its row, name and span exist: a miss is a broken invariant, fail closed.
    val members = hops.map { (ref, nearest) ->
        val row = if (ref.kind == EndpointKind.MILESTONE) checkNotNull(rows[ref.id]) else null
        val projectId = row?.fact?.projectId ?: ref.id
        val span = checkNotNull(if (row != null) row.fact.span else projectSpans[ref.id])
        TeamChainMember(
            kind = ref.kind, id = ref.id, name = row?.name ?: projectNames.getValue(ref.id),
            projectId = projectId, projectName = projectNames.getValue(projectId),
            teamId = row?.fact?.teamId, teamName = row?.teamName,
            startDate = span.start.toString(), endDate = span.end.toString(), hops = nearest, chainOf = chainOf.getValue(ref).toList(),
        )
    }.sortedWith(MEMBER_ORDER)
    val kept = members.take(maxMembers)
    val keptHops = kept.associate { EndpointRef(it.kind, it.id) to it.hops }
    val between = links.filter { it.id in linkIds && it.predecessor in keptHops && it.successor in keptHops }
        .sortedWith(compareBy({ maxOf(keptHops.getValue(it.predecessor), keptHops.getValue(it.successor)) }, { it.id }))
    return TeamCriticalChain(
        members = kept,
        links = between.take(maxLinks).map { TeamChainLink(it.id, it.predecessor, it.successor, it.type, it.lagDays) },
        truncated = members.size > maxMembers || between.size > maxLinks,
    )
}
