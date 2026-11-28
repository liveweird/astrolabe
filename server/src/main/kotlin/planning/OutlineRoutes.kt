package ch.nokillswit.planning

import ch.nokillswit.audit.audit
import ch.nokillswit.authz.caller
import ch.nokillswit.authz.orNotFound
import io.ktor.http.HttpStatusCode
import io.ktor.resources.Resource
import io.ktor.server.application.*
import io.ktor.server.request.receive
import io.ktor.server.resources.get
import io.ktor.server.resources.put
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import kotlinx.serialization.Serializable

@Serializable
@Resource("/api/v1/projects/{id}/outline")
class ProjectOutlineRoute(val id: UInt)

private const val PROJECT = "Project"

/**
 * A project's outline (V38, `outlines.md`). `GET` is every signed-in user's; a missing project or one under a deleted program or work
 * stream is `404` for everyone. `PUT` replaces the whole draft and is READ-BEFORE-GUARD like every node write: the chain is resolved
 * first (`404`), then the owner chain or ADMIN (`403`), then the body (a forbidden caller's malformed body stays `403`), then the
 * pure document rules (`400`: [validateOutlineSave]). [OutlineService.save] re-runs the guard against the chain and the person as of
 * its own transaction, so only that inner verdict authorizes the write; it takes NO plan lock and moves NO plan revision, so
 * only the first save of an editing burst is audited (`outline.edited`): an autosave must not flood the trail. A rejected save
 * (`400`/`404`/`409`) emits nothing of its own; a `403` is the central `authz.denied`.
 */
internal fun Route.outlineRoutes(d: PlanRouteDeps, service: OutlineService) {
    get<ProjectOutlineRoute> { route ->
        val caller = call.caller()
        call.respond(HttpStatusCode.OK, service.read(route.id, d.actor(caller)).orNotFound(PROJECT))
    }
    put<ProjectOutlineRoute> { route ->
        val caller = call.caller()
        d.requireOwner(caller, d.structure.projects.chain(route.id), PROJECT)
        val request = call.receive<OutlineSaveRequest>()
        val document = validateOutlineSave(request)
        val saved = service.save(route.id, caller.userId, request.expectedRevision, document, d.ownerGuard(caller))
        if (saved.burstStart) {
            audit(
                "outline.edited",
                "byUserId" to caller.userId.toLong(),
                "projectId" to route.id.toLong(),
                "revisionFrom" to saved.revisionFrom,
                "revisionTo" to saved.revisionTo,
                "nodeCount" to saved.nodeCount,
                "entryCount" to saved.entryCount,
            )
        }
        call.respond(HttpStatusCode.OK, OutlineSaveResponse(saved.revisionTo))
    }
}
