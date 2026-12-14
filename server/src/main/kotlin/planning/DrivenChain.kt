@file:OptIn(ExperimentalSerializationApi::class)

package ch.nokillswit.planning

import ch.nokillswit.infra.time.WorkingCalendar
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable

/**
 * The rows of a page the driven chain leaves out and what its drivers are (`timeline-links.md` "The driven chain"): [milestoneIds] the
 * page's own milestones (a team's, a project's), [projectIds] the project rows of the page (the project view's own project), and
 * [startProject] the project whose own START may drive (the project view's, 2.8.0).
 */
internal class DrivenPage(
    val calendar: WorkingCalendar,
    val milestoneIds: Set<UInt>,
    val projectIds: Set<UInt> = emptySet(),
    val startProject: UInt? = null,
)

/**
 * The part of the plan between a page's drivers and the ends they drive (2.9.0): [members] are the entities (other than the page's own
 * rows) that links on a zero-slack path from a driver to the END of a driven project name, nearest first (`hops` from the nearest
 * driver, `chainOf` the driven projects' ids), [links] the path links between two listed members, and [dependencyIds] the links of the
 * page's own `dependencies[]` that lie on a path (the other end a listed member or an own row). Its own caps: at most
 * [MAX_TEAM_CHAIN_MEMBERS] members and [MAX_TEAM_CHAIN_LINKS] links; [truncated] when either list was cut.
 */
@Serializable
data class TeamDrivenChain(
    val members: List<TeamChainMember>,
    val links: List<TeamChainLink>,
    val dependencyIds: List<UInt>,
    val truncated: Boolean,
)

/**
 * This block with its `drivenChain` filled (both views' tail, after [withDriven]): the paths from the page's drivers to the end of
 * each of its KEPT [TeamCriticalChain.drivenProjects] (a project in [skip], one the team itself works on, is left out: it is already a
 * chain root). Absent when [page] is null or no path exists (a block cut empty by its caps still says so); the rest is untouched.
 */
internal fun TeamCriticalChain.withDrivenChain(
    page: DrivenPage?,
    skip: Set<UInt>,
    milestones: List<MilestoneFactRow>,
    projectNames: Map<UInt, String>,
    links: List<PlanLinkFact>,
    maxMembers: Int,
    maxLinks: Int,
): TeamCriticalChain {
    val rows = drivenProjects.orEmpty().filter { it.projectId !in skip }
    if (page == null || rows.isEmpty()) return this
    val drivers = rows.associate { it.projectId to Drivers(it.milestoneIds, page.startProject.takeIf { _ -> it.drivenByStart == true }) }
    val facts = milestones.map { it.fact }
    val paths = DrivenChainKernels.pathsToEnds(drivers, page.milestoneIds, page.projectIds, facts, links, page.calendar)
    if (paths.members.isEmpty() && paths.pageLinkIds.isEmpty()) return this
    val shown = assembleCriticalChain(
        hops = paths.members.associate { it.ref to it.hops },
        chainOf = paths.members.associate { it.ref to it.chainOf },
        linkIds = paths.memberLinkIds,
        milestones = milestones, projectNames = projectNames, links = links, maxMembers = maxMembers, maxLinks = maxLinks,
    )
    val listed = shown.members.mapTo(HashSet()) { EndpointRef(it.kind, it.id) }
    fun usable(ref: EndpointRef) = ref in listed ||
        (if (ref.kind == EndpointKind.MILESTONE) ref.id in page.milestoneIds else ref.id in page.projectIds)
    val dependencyIds = links.filter { it.id in paths.pageLinkIds && usable(it.predecessor) && usable(it.successor) }.map { it.id }.sorted()
    return copy(drivenChain = TeamDrivenChain(shown.members, shown.links, dependencyIds, shown.truncated))
}
