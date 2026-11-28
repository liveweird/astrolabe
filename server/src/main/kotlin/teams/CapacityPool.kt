package ch.nokillswit.teams

import ch.nokillswit.infra.validation.requireNameAndDescription
import ch.nokillswit.infra.validation.sanitizeSingleLine
import ch.nokillswit.infra.validation.sanitizedDescription
import kotlinx.serialization.Serializable

/**
 * Capacity pools (V36, `capacity-pools.md`): ONE global, ADMIN-curated list of named pools a team's capacity is split between by
 * percent, a project names one and a milestone may override. The registry has the shape of `teams/` (guard-before-read, soft delete,
 * a partial unique name index), plus a DEFAULT pool that serves an omitted `poolId`.
 */

/** The most ACTIVE pools the registry holds: the 21st create is a `409` ([CAPACITY_POOL_LIMIT_PROBLEM]); delete one first. */
const val MAX_ACTIVE_CAPACITY_POOLS = 20
const val MAX_CAPACITY_POOL_NAME_LENGTH = 100
const val MAX_CAPACITY_POOL_DESCRIPTION_LENGTH = 500

/** The `type` of the `409` a create answers at the cap of [MAX_ACTIVE_CAPACITY_POOLS] active pools (RFC 7807). */
const val CAPACITY_POOL_LIMIT_PROBLEM = "urn:astrolabe:problem:capacity-pool-limit"

/**
 * The `type` of the `409` a delete answers while an ACTIVE project, an ACTIVE milestone override or a positive share of an ACTIVE capacity
 * period still names the pool; the `detail` counts the three.
 */
const val CAPACITY_POOL_IN_USE_PROBLEM = "urn:astrolabe:problem:capacity-pool-in-use"

/** The `type` of the `409` a delete of the DEFAULT pool answers: make another pool the default first. */
const val CAPACITY_POOL_DEFAULT_PROBLEM = "urn:astrolabe:problem:capacity-pool-default"

@Serializable
data class CapacityPoolCreateRequest(
    val name: String,
    val description: String? = null,
)

/** A full replace of the name and the description; the default flag moves only through `PUT /capacity-pools/{id}/default`. */
@Serializable
data class CapacityPoolUpdateRequest(
    val name: String,
    val description: String? = null,
)

@Serializable
data class CapacityPoolResponse(
    val id: UInt,
    val name: String,
    val description: String?,
    /** Exactly one ACTIVE pool is the default; it serves an omitted `poolId` and cannot be deleted. */
    val isDefault: Boolean,
    val createdAt: Long,
    val updatedAt: Long,
)

/** `GET /capacity-pools`: the ACTIVE pools by name, then id; bounded by [MAX_ACTIVE_CAPACITY_POOLS], so one unpaged `{items}` document. */
@Serializable
data class CapacityPoolList(val items: List<CapacityPoolResponse>)

/** What a delete refused for: the ACTIVE rows that still name the pool (the in-use `detail`). */
data class CapacityPoolUsage(val projects: Int, val milestones: Int, val periods: Int) {
    val total: Int get() = projects + milestones + periods
}

fun sanitizedCapacityPoolCreate(request: CapacityPoolCreateRequest): CapacityPoolCreateRequest = CapacityPoolCreateRequest(
    name = sanitizeSingleLine(request.name, "Name"),
    description = sanitizedDescription(request.description),
)

fun sanitizedCapacityPoolUpdate(request: CapacityPoolUpdateRequest): CapacityPoolUpdateRequest = CapacityPoolUpdateRequest(
    name = sanitizeSingleLine(request.name, "Name"),
    description = sanitizedDescription(request.description),
)

/** The pool rules, enforced by the route AND re-checked by the service. */
fun validateCapacityPool(name: String, description: String?) {
    requireNameAndDescription(name, description, MAX_CAPACITY_POOL_NAME_LENGTH, MAX_CAPACITY_POOL_DESCRIPTION_LENGTH)
}
