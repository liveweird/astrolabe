package ch.nokillswit.planning

import ch.nokillswit.authz.caller
import ch.nokillswit.authz.orNotFound
import ch.nokillswit.infra.paging.parsePaging
import ch.nokillswit.infra.paging.toPage
import io.ktor.http.HttpStatusCode
import io.ktor.resources.Resource
import io.ktor.server.application.*
import io.ktor.server.resources.get
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import kotlinx.serialization.Serializable

@Serializable
@Resource("/api/v1/projects/{id}/outline/versions")
class ProjectOutlineVersionsRoute(val id: UInt)

@Serializable
@Resource("/api/v1/outline-versions/{id}")
class OutlineVersionRoute(val id: UInt) {
    @Serializable
    @Resource("changes")
    class Changes(val parent: OutlineVersionRoute)
}

/**
 * The frozen outline versions, READ-ONLY and every signed-in user's (`outlines.md` "Versions"): the project's paged list (`404` when the
 * project, its program or its work stream is gone), one version in full and that version against the project's current draft (`404` when
 * the version or its project chain is gone). None writes, locks or audits: a `404` is an answer, not a security event.
 */
internal fun Route.outlineVersionRoutes(service: OutlineVersionService) {
    get<ProjectOutlineVersionsRoute> { route ->
        call.caller()
        val paging = call.parsePaging(sortable = OUTLINE_VERSION_SORT_FIELDS)
        val result = service.list(route.id, paging).orNotFound("Project")
        call.respond(HttpStatusCode.OK, paging.toPage(result.items, result.total))
    }
    get<OutlineVersionRoute> { route ->
        call.caller()
        call.respond(HttpStatusCode.OK, service.read(route.id).orNotFound("Outline version"))
    }
    get<OutlineVersionRoute.Changes> { route ->
        call.caller()
        call.respond(HttpStatusCode.OK, service.changes(route.parent.id).orNotFound("Outline version"))
    }
}
