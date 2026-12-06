package ch.nokillswit.auth.sso

import ch.nokillswit.audit.audit
import ch.nokillswit.auth.authResponse
import ch.nokillswit.authz.NotFoundException
import ch.nokillswit.authz.UnauthorizedException
import ch.nokillswit.plugins.JwtConfigKey
import ch.nokillswit.plugins.SSO_CALLBACK_PATH
import ch.nokillswit.plugins.RateLimits
import ch.nokillswit.infra.db.nowMillis
import ch.nokillswit.users.UserRole
import ch.nokillswit.users.UserServiceKey
import io.ktor.http.Cookie
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.*
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.plugins.ratelimit.RateLimitName
import io.ktor.server.plugins.ratelimit.rateLimit
import io.ktor.server.request.receive
import io.ktor.http.HttpHeaders
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.response.respondRedirect
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.util.date.GMTDate
import java.time.Clock

private const val COOKIE_MAX_AGE_SECONDS = 10 * 60

fun Application.configureSso() {
    val config = readSsoConfig()
    routing {
        get(LOGIN_OPTIONS_PATH) { call.respond(LoginOptionsResponse(config?.let { SsoOption(it.label) })) }
    }
    if (config == null) {
        routing {
            get(SSO_START_PATH) { throw NotFoundException("Resource not found") }
            get(SSO_CALLBACK_PATH) { throw NotFoundException("Resource not found") }
            post(SSO_EXCHANGE_PATH) { throw NotFoundException("Resource not found") }
        }
        log.info("SSO login disabled (sso.enabled=false)")
        return
    }
    publishSsoConfig(config)
    val users = attributes[UserServiceKey]
    val jwt = attributes[JwtConfigKey]
    var defaultHttp: GuardedSsoHttp? = null
    val http = lazy {
        attributes.getOrNull(SsoHttpKey) ?: GuardedSsoHttp(config).also { defaultHttp = it }
    }
    monitor.subscribe(ApplicationStopped) { defaultHttp?.close() }
    val discovery = SsoDiscovery(config, { http.value })
    val stateCookie = SsoStateCookie(jwt.secret, Clock.systemUTC())
    val stores = lazy { attributes.getOrNull(SsoStoresKey) ?: SsoStores() }
    val flow = SsoFlow(
        config,
        { http.value },
        discovery,
        IdTokenVerifier(config, discovery, { http.value }),
        stateCookie,
        { stores.value },
        users,
        onUnexpected = { log.warn("SSO flow failed unexpectedly ({})", it.javaClass.name) },
    )

    val secure = !developmentMode
    val cookieName = ssoCookieName(secure)
    fun attemptCookie(value: String, maxAge: Int, expires: GMTDate? = null) = Cookie(
        name = cookieName,
        value = value,
        maxAge = maxAge,
        expires = expires,
        path = "/",
        secure = secure,
        httpOnly = true,
        extensions = mapOf("SameSite" to "Lax"),
    )
    fun ApplicationCall.setAttemptCookie(value: String) = response.cookies.append(attemptCookie(value, COOKIE_MAX_AGE_SECONDS))
    fun ApplicationCall.clearAttemptCookie() = response.cookies.append(attemptCookie("", 0, GMTDate.START))

    routing {
        rateLimit(RateLimitName(RateLimits.SSO)) {
            get(SSO_START_PATH) {
                call.response.header(HttpHeaders.CacheControl, "no-store")
                val attempt = flow.newAttempt()
                try {
                    val authorizationUrl = flow.authorizationUrl(attempt)
                    call.setAttemptCookie(flow.seal(attempt))
                    call.respondRedirect(authorizationUrl)
                } catch (failure: SsoFlowException) {
                    audit("login.sso_failure", "reason" to failure.reason)
                    call.respondRedirect(ssoErrorLocation(failure.error))
                }
            }
        }
        rateLimit(RateLimitName(RateLimits.SSO_CALLBACK)) {
            get(SSO_CALLBACK_PATH) {
                call.response.header(HttpHeaders.CacheControl, "no-store")
                val query = call.request.queryParameters
                try {
                    val result = flow.callback(
                        call.request.cookies[cookieName], query["code"], query["state"], query["error"],
                    )
                    call.respondRedirect("/login/sso#code=${result.code}")
                } catch (failure: SsoFlowException) {
                    audit("login.sso_failure", "reason" to failure.reason)
                    if (failure.clearCookie) call.clearAttemptCookie()
                    call.respondRedirect(ssoErrorLocation(failure.error))
                }
            }
        }
        rateLimit(RateLimitName(RateLimits.SSO)) {
            post(SSO_EXCHANGE_PATH) {
                val request = call.receive<SsoExchangeRequest>()
                if (request.code.length > MAX_SSO_HANDOFF_CODE_LENGTH) {
                    throw BadRequestException("code must be at most $MAX_SSO_HANDOFF_CODE_LENGTH characters")
                }
                fun reject(reason: String, userId: UInt? = null): Nothing {
                    if (userId == null) {
                        audit("login.sso_failure", "reason" to reason)
                    } else {
                        audit("login.sso_failure", "reason" to reason, "userId" to userId.toLong())
                    }
                    throw UnauthorizedException("Invalid or expired sign-in code")
                }
                val attempt = flow.open(call.request.cookies[cookieName]) ?: reject("handoff_invalid")
                val handoff = stores.value.consumeIfBound(request.code, bindHash(attempt.bind)) ?: reject("handoff_invalid")
                call.clearAttemptCookie()
                val user = users.read(handoff.userId) ?: reject("handoff_user_unavailable", handoff.userId)
                if (user.credentialRevision != handoff.credentialRevision) reject("handoff_credentials_changed", handoff.userId)
                if (user.role != UserRole.USER) reject("handoff_role_not_allowed", handoff.userId)
                audit("login.sso_success", "userId" to handoff.userId.toLong())
                // The sign-in time starts the session's absolute lifetime (refresh enforces it).
                call.respond(HttpStatusCode.OK, jwt.authResponse(handoff.userId, user, ssoSignedInAt = nowMillis()))
            }
        }
    }
}
