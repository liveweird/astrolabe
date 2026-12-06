package ch.nokillswit.users

import ch.nokillswit.infra.db.active
import ch.nokillswit.infra.db.lockActiveForWrite
import ch.nokillswit.users.UserService.SsoLinkMutation
import ch.nokillswit.users.UserService.Users
import kotlinx.coroutines.flow.toList
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.r2dbc.*

/**
 * The write behind [UserService.setSsoIdentity], in the CALLER's transaction (`UserService` opens exactly one per public function and
 * delegates here, like [UserGrants]): the user row is locked `FOR NO KEY UPDATE` first, then the checks run in the documented order.
 */
internal object UserSsoLinks {
    suspend fun replace(id: UInt, issuer: String?, subject: String?): SsoLinkMutation {
        require((issuer == null) == (subject == null)) { "SSO issuer and subject must be supplied together" }
        if (issuer != null && subject != null) validateSsoIdentity(issuer, subject)
        if (!Users.lockActiveForWrite(id)) return SsoLinkMutation.NOT_FOUND
        val row = Users.selectAll()
            .where { (Users.id eq id) and Users.active() }
            .toList()
            .single()
        // Only a regular account can be linked (an administrator keeps the password door); email MFA no longer matters, because a
        // linked account has no password path left to protect.
        if (issuer != null && row[Users.role] != UserRole.USER.name) return SsoLinkMutation.INELIGIBLE
        if (row[Users.ssoIssuer] == issuer && row[Users.ssoSubject] == subject) return SsoLinkMutation.UNCHANGED
        if (issuer != null && subject != null) {
            val ownedElsewhere = Users.select(Users.id)
                .where {
                    (Users.ssoIssuer eq issuer) and (Users.ssoSubject eq subject) and
                        (Users.id neq id) and Users.active()
                }
                .limit(1)
                .toList()
                .isNotEmpty()
            if (ownedElsewhere) return SsoLinkMutation.LINKED_ELSEWHERE
        }
        Users.update({ (Users.id eq id) and Users.active() }) {
            it[ssoIssuer] = issuer
            it[ssoSubject] = subject
            it[credentialRevision] = credentialRevision + 1
        }
        return SsoLinkMutation.CHANGED
    }
}
