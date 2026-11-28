package ch.nokillswit.teams

import ch.nokillswit.audit.audit
import ch.nokillswit.authz.caller
import ch.nokillswit.authz.orNotFound
import ch.nokillswit.authz.requireAdmin
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.resources.Resource
import io.ktor.server.application.*
import io.ktor.server.request.receive
import io.ktor.server.resources.delete
import io.ktor.server.resources.get
import io.ktor.server.resources.href
import io.ktor.server.resources.post
import io.ktor.server.resources.put
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import kotlinx.serialization.Serializable

@Serializable
@Resource("/api/v1/capacity-pools")
class CapacityPoolsRoute {
    @Serializable
    @Resource("{id}")
    class Id(val parent: CapacityPoolsRoute = CapacityPoolsRoute(), val id: UInt)

    @Serializable
    @Resource("{id}/default")
    class Default(val parent: CapacityPoolsRoute = CapacityPoolsRoute(), val id: UInt)
}

/**
 * The capacity pool registry API (V36, `capacity-pools.md` "The registry"), the second routes file of `teams/`: reads are any
 * authenticated caller (every dialog that names a pool), every mutation is ADMIN-only with the guard BEFORE the body decodes and the id
 * lookup, so a non-admin gets a uniform 403 whether or not the pool exists. Registry data: no plan lock, no revision. A refused write
 * (400, 404, 409) emits no audit event.
 */
internal fun Route.capacityPoolRoutes(service: CapacityPoolService) {
    get<CapacityPoolsRoute> {
        call.caller()
        call.respond(HttpStatusCode.OK, service.list())
    }
    post<CapacityPoolsRoute> {
        val caller = call.caller()
        requireAdmin(caller)
        val request = sanitizedCapacityPoolCreate(call.receive())
        validateCapacityPool(request.name, request.description)
        val created = service.create(request)
        audit(
            "capacity_pool.created",
            "byUserId" to caller.userId.toLong(),
            "poolId" to created.id.toLong(),
            "name" to created.name,
        )
        call.response.header(HttpHeaders.Location, call.application.href(CapacityPoolsRoute.Id(id = created.id)))
        call.respond(HttpStatusCode.Created, created)
    }
    get<CapacityPoolsRoute.Id> { route ->
        call.caller()
        call.respond(HttpStatusCode.OK, service.read(route.id).orNotFound("Capacity pool"))
    }
    put<CapacityPoolsRoute.Id> { route ->
        val caller = call.caller()
        requireAdmin(caller)
        val request = sanitizedCapacityPoolUpdate(call.receive())
        validateCapacityPool(request.name, request.description)
        val outcome = service.update(route.id, request)
        outcome.affected.orNotFound("Capacity pool")
        // A replace that changes nothing writes nothing and leaves no trail.
        if (outcome.changed) {
            audit(
                "capacity_pool.updated",
                "byUserId" to caller.userId.toLong(),
                "poolId" to route.id.toLong(),
                "name" to request.name,
            )
        }
        call.respond(HttpStatusCode.NoContent)
    }
    put<CapacityPoolsRoute.Default> { route ->
        val caller = call.caller()
        requireAdmin(caller)
        val outcome = service.makeDefault(route.id)
        outcome.affected.orNotFound("Capacity pool")
        // A no-op (the pool already is the default) changes nothing and leaves no trail.
        if (outcome.changed) {
            audit(
                "capacity_pool.default_changed",
                "byUserId" to caller.userId.toLong(),
                "poolFrom" to outcome.from?.toLong(),
                "poolTo" to route.id.toLong(),
            )
        }
        call.respond(HttpStatusCode.NoContent)
    }
    delete<CapacityPoolsRoute.Id> { route ->
        val caller = call.caller()
        requireAdmin(caller)
        service.delete(route.id).orNotFound("Capacity pool")
        audit(
            "capacity_pool.deleted",
            "byUserId" to caller.userId.toLong(),
            "poolId" to route.id.toLong(),
        )
        call.respond(HttpStatusCode.NoContent)
    }
}
