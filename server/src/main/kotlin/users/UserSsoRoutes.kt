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

/**
 * Administrator-only explicit OIDC identity binding; no email matching or account provisioning occurs here.
 *
 * `PUT` order (`authorization.md`): ADMIN guard, body decode (400), subject validation (400), existence (404), then the state
 * conflicts (409): single sign-on disabled, the account not a regular user, the identity held by another account. Every
 * refusal of the three 409s is audited as `user.sso_link_refused` with a fixed `reason`.
 */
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
        val targetId = route.parent.id
        // The authorization boundary precedes decoding and lookup, so malformed bodies and
        // missing ids do not reveal a different result to a regular account.
        requireAdmin(caller)
        val request = call.receive<SsoIdentityUpdateRequest>()
        val subject = request.subject
        subject?.let(::validateSsoSubject)
        fun refuse(reason: String, problem: String, message: String): Nothing {
            audit(
                "user.sso_link_refused",
                "byUserId" to caller.userId.toLong(),
                "targetUserId" to targetId.toLong(),
                "reason" to reason,
            )
            throw ConflictException(message, problem)
        }
        val issuer = if (subject == null) null else call.application.configuredSsoIssuer()
        if (subject != null && issuer == null) {
            // Existence first: an unknown id is a 404 whatever the deployment's SSO state.
            userService.read(targetId).orNotFound("User")
            refuse("sso_disabled", SSO_DISABLED_PROBLEM, "Single sign-on is not enabled on this deployment")
        }
        when (userService.setSsoIdentity(targetId, issuer, subject)) {
            UserService.SsoLinkMutation.NOT_FOUND -> throw NotFoundException("User not found")
            UserService.SsoLinkMutation.INELIGIBLE ->
                refuse("ineligible", SSO_INELIGIBLE_PROBLEM, "Only regular users can use single sign-on")
            UserService.SsoLinkMutation.LINKED_ELSEWHERE ->
                refuse("identity_taken", SSO_IDENTITY_TAKEN_PROBLEM, "This single sign-on identity is already linked to another user")
            UserService.SsoLinkMutation.UNCHANGED -> Unit
            UserService.SsoLinkMutation.CHANGED -> audit(
                "user.sso_link_changed",
                "byUserId" to caller.userId.toLong(),
                "targetUserId" to targetId.toLong(),
                "linked" to (subject != null),
            )
        }
        call.respond(HttpStatusCode.NoContent)
    }
}
