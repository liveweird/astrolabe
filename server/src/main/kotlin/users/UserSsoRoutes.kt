package ch.nokillswit.users

import ch.nokillswit.audit.audit
import ch.nokillswit.auth.sso.configuredSsoIssuer
import ch.nokillswit.authz.ConflictException
import ch.nokillswit.authz.NotFoundException
import ch.nokillswit.authz.caller
import ch.nokillswit.authz.orNotFound
import ch.nokillswit.authz.requireAdmin
import io.ktor.http.HttpStatusCode
import io.ktor.server.request.receive
import io.ktor.server.resources.get
import io.ktor.server.resources.put
import io.ktor.server.response.respond
import io.ktor.server.routing.Route

/** Administrator-only explicit OIDC identity binding; no email matching or account provisioning occurs here. */
internal fun Route.userSsoIdentity(userService: UserService) {
    get<Users.Id.Sso> { route ->
        requireAdmin(call.caller())
        val user = userService.read(route.parent.id).orNotFound("User")
        call.respond(
            HttpStatusCode.OK,
            SsoIdentityResponse(
                configuredIssuer = call.application.configuredSsoIssuer(),
                linkedIssuer = user.ssoIssuer,
                subject = user.ssoSubject,
            ),
        )
    }

    put<Users.Id.Sso> { route ->
        val caller = call.caller()
        // The authorization boundary precedes decoding and lookup, so malformed bodies and
        // missing ids do not reveal a different result to a regular account.
        requireAdmin(caller)
        val request = call.receive<SsoIdentityUpdateRequest>()
        val issuer = if (request.subject == null) null else call.application.configuredSsoIssuer()
            ?: throw ConflictException("Single sign-on is disabled")
        request.subject?.let { validateSsoIdentity(checkNotNull(issuer), it) }
        when (userService.setSsoIdentity(route.parent.id, issuer, request.subject)) {
            UserService.SsoLinkMutation.NOT_FOUND -> throw NotFoundException("User not found")
            UserService.SsoLinkMutation.INELIGIBLE ->
                throw ConflictException("Only regular users with email MFA disabled can use single sign-on")
            UserService.SsoLinkMutation.LINKED_ELSEWHERE ->
                throw ConflictException("This single sign-on identity is already linked")
            UserService.SsoLinkMutation.UNCHANGED -> Unit
            UserService.SsoLinkMutation.CHANGED -> audit(
                "user.sso_link_changed",
                "byUserId" to caller.userId.toLong(),
                "userId" to route.parent.id.toLong(),
                "linked" to (request.subject != null),
            )
        }
        call.respond(HttpStatusCode.NoContent)
    }
}
