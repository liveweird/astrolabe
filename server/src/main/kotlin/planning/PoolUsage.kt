package ch.nokillswit.planning

import ch.nokillswit.infra.db.active
import org.jetbrains.exposed.v1.core.and
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.r2dbc.select

/**
 * The effective capacity pool of a milestone (`capacity-pools.md` "Project and milestone pools"): its own override, else its
 * project's pool.
 * Derived at read time by this ONE function, never stored; an override equal to the project's pool stays as given (it survives a later
 * change of the project's pool).
 */
fun effectivePool(override: UInt?, projectPool: UInt): UInt = override ?: projectPool

/** What the plan holds against one pool: the ACTIVE projects that name it and the ACTIVE milestones whose override names it. */
data class PoolPlanUsage(val projects: Int, val milestones: Int)

/**
 * The plan's usage of [poolId], counted with plain reads INSIDE the caller's open transaction (`CapacityPoolService.delete`, after it has
 * locked every ACTIVE pool row): a writer that names the pool holds the row `FOR SHARE` until it commits, so by the time the delete holds
 * its locks every such write is committed and counted, and a later one finds the pool deleted (400). The `hasActiveMilestones` precedent.
 */
suspend fun capacityPoolPlanUsage(poolId: UInt): PoolPlanUsage {
    val projects = ProjectService.Projects
    val milestones = MilestoneService.Milestones
    val projectCount = projects.select(projects.id).where { (projects.poolId eq poolId) and projects.active() }.count().toInt()
    val milestoneCount = milestones.select(milestones.id).where { (milestones.poolId eq poolId) and milestones.active() }.count().toInt()
    return PoolPlanUsage(projectCount, milestoneCount)
}
