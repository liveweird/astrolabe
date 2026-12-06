package ch.nokillswit.users

import ch.nokillswit.users.UserService.Users
import org.jetbrains.exposed.v1.core.Op
import org.jetbrains.exposed.v1.core.and
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.core.isNotNull
import org.jetbrains.exposed.v1.core.not

/**
 * THE rule of the password door: **the password door is closed exactly while the Okta door is open.** An account is Okta-only when
 * single sign-on is enabled ([configuredIssuer] non-null), its stored `sso_issuer` equals the configured issuer verbatim and its role
 * is USER. That is exactly what `UserService.findSsoUser` (the callback) and the exchange accept, so whoever Okta can let in has no
 * password path, and whoever it cannot (SSO disabled, another issuer, a dormant binding on an administrator) keeps the password as
 * the fallback. Pinned by `OktaOnlyTest`. Every password door (login, reset request and grant, the self change) and the `ssoLinked`
 * flag and filter use this one rule: the function below on a loaded account, [oktaOnlyOp] in SQL.
 */
fun isOktaOnly(role: UserRole, ssoIssuer: String?, configuredIssuer: String?): Boolean =
    configuredIssuer != null && ssoIssuer == configuredIssuer && role == UserRole.USER

fun User.isOktaOnly(configuredIssuer: String?): Boolean = isOktaOnly(role, ssoIssuer, configuredIssuer)

/** [isOktaOnly] as a predicate on `users`; false everywhere while single sign-on is disabled. */
fun oktaOnlyOp(configuredIssuer: String?): Op<Boolean> =
    if (configuredIssuer == null) {
        Op.FALSE
    } else {
        // `isNotNull()` first: an unbound account's NULL issuer would make the whole predicate NULL, and `NOT NULL` is not true
        // (the unbound accounts would then fall out of [notOktaOnlyOp]); FALSE AND NULL is FALSE.
        Users.ssoIssuer.isNotNull() and (Users.ssoIssuer eq configuredIssuer) and (Users.role eq UserRole.USER.name)
    }

/** The negation, for the reset grant's lock: true for every account while single sign-on is disabled. */
fun notOktaOnlyOp(configuredIssuer: String?): Op<Boolean> = if (configuredIssuer == null) Op.TRUE else not(oktaOnlyOp(configuredIssuer))
