@file:OptIn(ExperimentalSerializationApi::class)

package ch.nokillswit.planning

import ch.nokillswit.infra.time.WorkingCalendar
import io.ktor.server.plugins.BadRequestException
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable

/**
 * `GET /views/roadmap?criticalPath=N` (1.7): the chain toward ONE picked project, rolled up to the roadmap's grain. [projectId] is the
 * target; [projects] are the OTHER projects upstream of its end (the target itself is implied: critical, slack 0), by hops, slack, id;
 * [pairs] are the ordered project pairs holding at least one link on the chain, by (predecessor, successor). Both are empty while the
 * target has nothing scheduled. Present only with the parameter, on `GET /views/roadmap` and (1.16) `GET /views/programs` - the same block
 * from the same step ([criticalPathTo]) (`planning-model.md` "The roadmap view"). Since 2.6.0 [drivenProjects] names the OTHER projects
 * whose END a milestone of the target drives (the downstream mirror of [projects]), present only when there is one.
 */
@Serializable
data class RoadmapCriticalPath(
    val projectId: UInt,
    val projects: List<RoadmapCriticalProject>,
    val pairs: List<RoadmapCriticalPair>,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val drivenProjects: List<RoadmapDrivenProject>? = null,
)

/**
 * One other project whose end [milestones] of the target (how many) drive over zero-slack links, at any distance. 2.8.0:
 * [drivenByStart] is `true` (else absent) when a zero-slack link out of the target's own START drives it too, and [milestones] is
 * then 0 or more; otherwise at least one.
 */
@Serializable
data class RoadmapDrivenProject(
    val projectId: UInt,
    val milestones: Int,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val drivenByStart: Boolean? = null,
)

/**
 * One project upstream of the target: [slackDays] is the least slack among its upstream milestones (and itself, when a link names it),
 * [critical] whether any of them is on the chain (slack 0), [hops] the fewest links between any of them and the target.
 */
@Serializable
data class RoadmapCriticalProject(val projectId: UInt, val slackDays: Int, val critical: Boolean, val hops: Int)

/** An ordered pair of projects holding at least one critical link; it marks the pair's direct AND bundle arrows on the roadmap. */
@Serializable
data class RoadmapCriticalPair(val predecessorProjectId: UInt, val successorProjectId: UInt)

/** The pure roll-up of one project's [CriticalPathResult] to projects and project pairs (no I/O). */
object RoadmapCriticalPathKernels {
    /**
     * Rolls [result] (the kernel's answer for [root] over [facts] and [links], the SAME rows) up to projects: a milestone resolves to
     * its project, a project to itself; the root's own entities are left out, a link inside one project yields no pair.
     */
    fun rollUp(
        root: UInt,
        result: CriticalPathResult,
        facts: Collection<PlanMilestoneFact>,
        links: Collection<PlanLinkFact>,
    ): RoadmapCriticalPath {
        val projectOf = facts.associate { it.id to it.projectId }

        fun resolve(ref: EndpointRef): UInt? = if (ref.kind == EndpointKind.PROJECT) ref.id else projectOf[ref.id]

        val upstream = result.upstream.mapNotNull { up -> resolve(up.ref)?.takeIf { it != root }?.let { it to up } }
            .groupBy({ it.first }, { it.second })
            .map { (project, ups) ->
                RoadmapCriticalProject(
                    projectId = project,
                    slackDays = Math.toIntExact(ups.minOf { it.slackDays }),
                    critical = ups.any { it.critical },
                    hops = ups.minOf { it.hops },
                )
            }
            .sortedWith(compareBy({ it.hops }, { it.slackDays }, { it.projectId }))
        val pairs = links.filter { it.id in result.criticalDependencies }
            .mapNotNull { link ->
                val predecessor = resolve(link.predecessor)
                val successor = resolve(link.successor)
                if (predecessor == null || successor == null || predecessor == successor) null else predecessor to successor
            }
            .distinct()
            .sortedWith(compareBy({ it.first }, { it.second }))
            .map { RoadmapCriticalPair(it.first, it.second) }
        return RoadmapCriticalPath(root, upstream, pairs)
    }

    /**
     * The OTHER projects whose end a milestone of [root] drives (2.6.0; [CriticalPathKernels.drivenEnds] with the root's own milestones as
     * seeds, the project view's question) and, since 2.8.0, those its own START drives ([CriticalPathKernels.startDrivenEnds]:
     * `drivenByStart`), each with the number of those milestones, by name case-insensitively (from [projectNames]),
     * then id; null when there is none. Uncapped: one entry per project of the plan, which the roadmap already lists whole. Every driven
     * project is one of the roadmap's, so [projectNames] names it: a missing name is a failed invariant, never a silent skip.
     */
    fun drivenProjects(
        root: UInt,
        facts: Collection<PlanMilestoneFact>,
        links: Collection<PlanLinkFact>,
        calendar: WorkingCalendar,
        projectNames: Map<UInt, String>,
    ): List<RoadmapDrivenProject>? {
        val seeds = facts.filter { it.projectId == root }.mapTo(HashSet()) { it.id }
        fun nameOf(project: UInt) = checkNotNull(projectNames[project]) { "driven project $project is not a project of the roadmap" }
        val driven = CriticalPathKernels.drivenEnds(seeds, facts, links, calendar)
        val byStart = CriticalPathKernels.startDrivenEnds(root, facts, links, calendar).toSet()
        return (driven.keys + byStart)
            .map { project ->
                nameOf(project).lowercase() to
                    RoadmapDrivenProject(project, driven[project].orEmpty().size, true.takeIf { project in byStart })
            }
            .sortedWith(compareBy({ it.first }, { it.second.projectId }))
            .map { it.second }
            .ifEmpty { null }
    }
}

/**
 * The chain toward [root] over the snapshot's own rows, the ONE step both `?criticalPath=N` views call (the roadmap's, 1.7, and the
 * programs view's, 1.16): no further statement (the driven projects, 2.6.0, are one more kernel pass over the same rows). A plain
 * `400` (no typed problem) when [root] is no ACTIVE project of the snapshot - the id is a query value, plan ids are no secret and the
 * page clears its own selection.
 */
internal fun RoadmapSnapshot.criticalPathTo(root: UInt): RoadmapCriticalPath {
    if (projects.none { it.id == root }) throw BadRequestException("Unknown or deleted project id: $root")
    val result = CriticalPathKernels.analyse(root, facts, linkFacts, calendar)
    val driven = RoadmapCriticalPathKernels.drivenProjects(root, facts, linkFacts, calendar, projects.associate { it.id to it.name })
    return RoadmapCriticalPathKernels.rollUp(root, result, facts, linkFacts).copy(drivenProjects = driven)
}
