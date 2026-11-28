package ch.nokillswit.planning

import ch.nokillswit.audit.audit
import ch.nokillswit.authz.caller
import ch.nokillswit.infra.json.FINGERPRINT_WIDTH
import io.ktor.http.HttpStatusCode
import io.ktor.resources.Resource
import io.ktor.server.application.*
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.request.receive
import io.ktor.server.resources.post
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import kotlinx.serialization.Serializable

@Serializable
@Resource("/api/v1/projects/{id}/outline/apply")
class ProjectOutlineApplyRoute(val id: UInt)

private val PREVIEW_HASH_SHAPE = Regex("[0-9a-f]{$FINGERPRINT_WIDTH}")

/** The apply's body rules, pure: a revision that is no negative number and a hash of the preview's shape (`400` otherwise). */
internal fun validateOutlineApply(request: OutlineApplyRequest) {
    if (request.expectedRevision < 0) throw BadRequestException("expectedRevision must not be negative")
    if (!PREVIEW_HASH_SHAPE.matches(request.previewHash)) throw BadRequestException("previewHash must be the hash of the preview")
}

/**
 * `POST /projects/{id}/outline/apply` (`outlines.md` "The apply"): the owner chain of the project (its own owner included) or ADMIN,
 * READ-BEFORE-GUARD like every node write: the chain (`404`), then the owner guard (`403`), then the body (`400`), then
 * [OutlineService.apply] re-runs the guard under the plan lock against a re-read chain, so only that inner verdict authorizes the write.
 * One plan write, one revision bump, three `409`s (stale revision, stale preview, not ready), nothing written on any refusal. After the
 * commit: one `outline.applied` and, per milestone written, the `milestone.created` / `milestone.updated` the routes emit for a hand edit,
 * so the trail reads the same. A refusal emits nothing of its own (a `403` is the central `authz.denied`).
 */
internal fun Route.outlineApplyRoutes(d: PlanRouteDeps, service: OutlineService) {
    post<ProjectOutlineApplyRoute> { route ->
        val caller = call.caller()
        d.requireOwner(caller, d.structure.projects.chain(route.id), "Project")
        val request = call.receive<OutlineApplyRequest>()
        validateOutlineApply(request)
        val write = service.apply(route.id, caller.userId, request, d.ownerGuard(caller))
        val applied = write.value
        auditApply(caller.userId, route.id, applied, write.revision)
        call.respond(
            HttpStatusCode.OK,
            OutlineApplyResponse(
                revision = applied.outlineRevisionTo,
                planRevision = write.revision,
                version = OutlineVersionRef(applied.versionId, applied.number),
                created = applied.created.map { OutlineCreatedMilestone(it.create.entryKey, it.milestoneId) },
                updatedIds = applied.updated.map { it.milestoneId }.sorted(),
            ),
        )
    }
}

private fun auditApply(userId: UInt, projectId: UInt, applied: OutlineApplied, planRevision: Long) {
    val by = userId.toLong()
    val createdIds = applied.created.map { it.milestoneId }.sorted()
    val updatedIds = applied.updated.map { it.milestoneId }.sorted()
    audit(
        "outline.applied",
        "byUserId" to by,
        "projectId" to projectId.toLong(),
        "versionId" to applied.versionId.toLong(),
        "number" to applied.number,
        "outlineRevisionFrom" to applied.outlineRevisionFrom,
        "outlineRevisionTo" to applied.outlineRevisionTo,
        "revisionTo" to planRevision,
        "createdCount" to createdIds.size,
        "updatedCount" to updatedIds.size,
        "createdIds" to createdIds.joinToString(","),
        "updatedIds" to updatedIds.joinToString(","),
    )
    for (row in applied.created) {
        audit(
            "milestone.created",
            "byUserId" to by,
            "milestoneId" to row.milestoneId.toLong(),
            "projectId" to projectId.toLong(),
            "name" to row.create.name,
            "teamId" to row.create.teamId?.toLong(),
            "estimateMd" to row.create.estimateMd,
            "poolId" to null,
        )
    }
    for (update in applied.updated) {
        audit(
            "milestone.updated",
            "byUserId" to by,
            "milestoneId" to update.milestoneId.toLong(),
            "name" to (update.nameTo ?: update.nameFrom),
            "estimateMd" to (update.estimateTo ?: update.estimateFrom),
        )
    }
}
