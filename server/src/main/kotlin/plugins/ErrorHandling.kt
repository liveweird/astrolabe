package ch.nokillswit.plugins

import ch.nokillswit.audit.audit
import ch.nokillswit.authz.ConflictException
import ch.nokillswit.authz.ForbiddenException
import ch.nokillswit.authz.NotFoundException
import ch.nokillswit.authz.ServiceBusyException
import ch.nokillswit.authz.TooManyRequestsException
import ch.nokillswit.authz.TypedBadRequestException
import ch.nokillswit.authz.UnauthorizedException
import ch.nokillswit.infra.db.DatabaseResponseTimeoutException
import ch.nokillswit.users.SSO_IDENTITY_TAKEN_PROBLEM
import io.ktor.server.auth.jwt.JWTPrincipal
import io.ktor.server.auth.principal
import io.ktor.http.HttpStatusCode
import io.ktor.http.HttpHeaders
import io.ktor.http.decodeURLPart
import io.ktor.serialization.ContentConvertException
import io.ktor.server.application.*
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.plugins.CannotTransformContentToTypeException
import io.ktor.server.plugins.PayloadTooLargeException
import io.ktor.server.plugins.statuspages.StatusPages
import io.ktor.server.plugins.statuspages.StatusPagesConfig
import io.ktor.server.request.path
import io.netty.handler.timeout.ReadTimeoutException
import io.r2dbc.spi.R2dbcException
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import org.jetbrains.exposed.v1.exceptions.ExposedSQLException

private const val PG_UNIQUE_VIOLATION = "23505"

// character_not_in_repertoire: PostgreSQL rejects NUL (0x00) inside text values — a client
// error (nothing legitimate contains NUL), not a server fault.
private const val PG_CHARACTER_NOT_IN_REPERTOIRE = "22021"

// query_canceled: raised when a statement outruns its statement timeout - the pool's own limit (`postgres.statementTimeoutSeconds`,
// `ConnectionPool.kt`) or a transaction's `queryTimeout` (the telemetry reads). Answered by [respondQueryTimedOut].
private const val PG_QUERY_CANCELED = "57014"

/**
 * The `type` of the `500` that answers a statement the database cancelled at its time limit (`persistence.md` "Connection pool"): the
 * SPA reads it to say "the request timed out" at once and not to retry.
 */
const val DATABASE_TIMEOUT_PROBLEM = "urn:astrolabe:problem:database-timeout"

/**
 * The `type` of the `409` a person's email clash answers (`uq_people_email_active`): the SPA tells it from the login-link clash below
 * and from a user-email clash without reading the prose. Also what `POST /users` answers when `alsoCreatePerson` meets that clash.
 */
const val PERSON_EMAIL_TAKEN_PROBLEM = "urn:astrolabe:problem:person-email-taken"

/** The `type` of the `409` that answers a person linked to a login another active person already holds (`uq_people_user_id_active`). */
const val PERSON_LOGIN_TAKEN_PROBLEM = "urn:astrolabe:problem:person-login-taken"

/** The `type` of the `409` that answers a capacity pool name another ACTIVE pool already holds (`uq_capacity_pools_name_active`). */
const val CAPACITY_POOL_NAME_TAKEN_PROBLEM = "urn:astrolabe:problem:capacity-pool-name-taken"

/** One cause-chain walk for every predicate below (self included). */
private inline fun Throwable.anyInChain(predicate: (Throwable) -> Boolean): Boolean {
    var cur: Throwable? = this
    while (cur != null) {
        if (predicate(cur)) return true
        cur = cur.cause
    }
    return false
}

private fun Throwable.hasSqlState(state: String): Boolean =
    anyInChain { it is R2dbcException && it.sqlState == state }

// Internal (not private): the user-import loop classifies per-row duplicates with it.
internal fun Throwable.isUniqueViolation(): Boolean = hasSqlState(PG_UNIQUE_VIOLATION)

internal fun Throwable.isCharacterNotInRepertoire(): Boolean = hasSqlState(PG_CHARACTER_NOT_IN_REPERTOIRE)

internal fun Throwable.isQueryCanceled(): Boolean = hasSqlState(PG_QUERY_CANCELED)

/**
 * The database's time limit in either form: the server's own cancel ([isQueryCanceled], 57014) or the client-side response deadline
 * (`DatabaseResponseTimeoutException`, `infra/db/ResponseDeadline.kt`: a database that did not answer at all). Both answer the same
 * typed `500`; the deadline's own WARN (one per discarded connection) tells them apart in the log.
 */
internal fun Throwable.isDatabaseTimeout(): Boolean = isQueryCanceled() || anyInChain { it is DatabaseResponseTimeoutException }

// Per-constraint 409 wording: Postgres names the violated unique index in its error message
// ('duplicate key value violates unique constraint "uq_…"'), so the detail can say WHAT
// already exists instead of the generic fallback. Keyed by the partial unique indexes the
// migrations define; an unmapped constraint (a future migration) falls back to the generic.
private val UNIQUE_CONSTRAINT_DETAILS = mapOf(
    "uq_users_email_active" to "A user with this email already exists",
    "uq_users_sso_identity" to "This single sign-on identity is already linked to another user",
    "uq_teams_name_active" to "A team with this name already exists",
    "uq_people_email_active" to "A person with this email already exists",
    "uq_people_user_id_active" to "Another person is already linked to this user",
    "uq_work_streams_name_active" to "A work stream with this name already exists",
    "uq_programs_name_active" to "A program with this name already exists",
    "uq_projects_program_name_active" to "A project with this name already exists in this program",
    "uq_milestones_project_name_active" to "A milestone with this name already exists in this project",
    "uq_dependencies_pair_active" to "These two endpoints are already linked",
    "uq_team_capacity_periods_team_from_active" to "A capacity period already starts on this date for this team",
    "uq_public_holidays_date" to "A holiday already exists on this date",
    "uq_baselines_name_active" to "A baseline with this name already exists",
    "uq_jira_connections_name_active" to "A Jira connection with this name already exists",
    "uq_flow_connections_name_active" to "A Flow connection with this name already exists",
    "uq_capacity_pools_name_active" to "A capacity pool with this name already exists",
)

// The problem `type` of the few indexes whose clash a client must tell apart; every other index answers `about:blank`.
private val UNIQUE_CONSTRAINT_TYPES = mapOf(
    "uq_people_email_active" to PERSON_EMAIL_TAKEN_PROBLEM,
    "uq_people_user_id_active" to PERSON_LOGIN_TAKEN_PROBLEM,
    "uq_capacity_pools_name_active" to CAPACITY_POOL_NAME_TAKEN_PROBLEM,
    // The race of two administrators linking one identity at once: the typed problem of the pre-check's own 409.
    "uq_users_sso_identity" to SSO_IDENTITY_TAKEN_PROBLEM,
)

/** The violated index's name, found in the cause chain's messages; null when none of the mapped indexes is named. */
private fun Throwable.violatedConstraint(): String? {
    var found: String? = null
    anyInChain { t ->
        val message = t.message ?: return@anyInChain false
        found = UNIQUE_CONSTRAINT_DETAILS.keys.firstOrNull { it in message }
        found != null
    }
    return found
}

private suspend fun ApplicationCall.respondConflict(cause: Throwable) {
    val constraint = cause.violatedConstraint()
    respondProblem(
        HttpStatusCode.Conflict,
        UNIQUE_CONSTRAINT_DETAILS[constraint] ?: "Resource already exists",
        type = UNIQUE_CONSTRAINT_TYPES[constraint] ?: "about:blank",
    )
}

private suspend fun ApplicationCall.respondDbFailure(cause: Throwable) = when {
    cause.isUniqueViolation() -> respondConflict(cause)
    cause.isCharacterNotInRepertoire() ->
        respondProblem(HttpStatusCode.BadRequest, "Text must not contain the NUL character")
    cause.isDatabaseTimeout() -> respondQueryTimedOut(cause)
    else -> respondInternalError(cause)
}

// A statement cancelled by the statement timeout (or an exchange the response deadline gave up on) is the limit doing its job, not a
// defect: ONE WARN with the method and the path - no exception, so no SQL text, bound value or stack reaches the log, and never the
// query string - instead of respondInternalError's ERROR with its trace. It answers the existing, cross-cutting `500` with a type of
// its own: a new status would have to be declared and covered on every operation (`CROSS_CUTTING_STATUSES`).
// No audit event: a failure, not a security event. A deadline that fires on a write (a non-GET) leaves it IN DOUBT: it may have
// committed, and no audit line exists for it (`observability.md`), so the WARN says so.
private suspend fun ApplicationCall.respondQueryTimedOut(cause: Throwable) {
    val method = request.local.method.value
    val inDoubt = if (cause.anyInChain { it is DatabaseResponseTimeoutException } && method != "GET" && method != "HEAD") {
        "; the write may have committed"
    } else {
        ""
    }
    application.log.warn(
        "Statement cancelled by the database time limit or the database did not answer while processing $method ${request.path()}$inDoubt",
    )
    respondProblem(
        HttpStatusCode.InternalServerError,
        "The database did not answer in time. Try again shortly.",
        type = DATABASE_TIMEOUT_PROBLEM,
    )
}

// Internal (not private): the JWT `validate`/`challenge` pair in plugins/Security.kt answers a
// blocklist-lookup failure with this same catch-all 500 instead of a 401 (the 500-not-401 rule —
// see "JWT model" in .claude/docs/security.md).
internal suspend fun ApplicationCall.respondInternalError(cause: Throwable) {
    // The catch-all and the access check's failed read (plugins/Security.kt) reach here without passing respondDbFailure.
    if (cause.isDatabaseTimeout()) return respondQueryTimedOut(cause)
    application.log.error("Unhandled exception while processing ${request.local.method.value} ${request.path()}", cause)
    respondProblem(HttpStatusCode.InternalServerError, "An unexpected error occurred")
}

// ContentNegotiation wraps every converter failure in BadRequestException("Failed to convert
// request body to class ch.nokillswit...", JsonConvertException) — the FQCN is internal
// structure in a client-facing body (MT-007; API-ERR-003) and the text is Ktor-version
// -dependent, so it is replaced with fixed vocabulary. The wrap always carries a
// ContentConvertException in its cause chain; our own validators throw BadRequestException
// with no such cause, so their intentional messages pass through untouched.
private fun Throwable.hasContentConvertCause(): Boolean =
    // Starts at the CAUSE on purpose: a validator's own BadRequestException has no wrap.
    cause?.anyInChain { it is ContentConvertException } == true

// The Resources plugin's path/query decode failures arrive as BadRequestException with this
// exact message (an overflowing id, a non-numeric segment) — equally internal vocabulary.
private const val RESOURCE_DECODE_MESSAGE = "Can't transform call to resource"

private fun clientSafeBadRequestDetail(cause: BadRequestException): String = when {
    cause.hasContentConvertCause() -> "Request body is invalid or does not match the expected schema"
    cause.message == RESOURCE_DECODE_MESSAGE -> "Path or query parameter is malformed"
    else -> cause.message ?: "Bad request"
}

// Path ids are unsigned (UInt) end-to-end, but kotlinx's UInt decoding parses via
// toInt().toUInt() — a negative segment like /users/-1 silently WRAPPED to 4294967295 and
// flowed into the normal lookup instead of failing (MT-005), contradicting the spec's
// `minimum` on ids. No legitimate /api/ path has a negative-integer segment.
private val NEGATIVE_ID_SEGMENT = Regex("""^-\d+$""")

private fun ApplicationCall.hasNegativeIdSegment(): Boolean {
    val path = request.path()
    return path.startsWith("/api/") &&
        path.split('/').any { NEGATIVE_ID_SEGMENT.matches(it.decodeURLPart()) }
}

/**
 * Every error answers an RFC 7807 problem (`authorization.md`). StatusPages is installed once; each family of
 * mappings has its own installer below (2.8.0, from the 2.2 checkup), in the order they were always registered.
 * Ktor picks the most specific exception class, so the order only matters for readability.
 */
fun Application.configureErrorHandling() {
    val rateLimitAudit = RateLimitAuditThrottle()
    install(StatusPages) {
        bodiesForBodilessStatuses(rateLimitAudit)
        requestErrors()
        accessErrors()
        databaseErrors()
        everythingElse()
    }
    // The negative-id rejection (MT-005) runs before routing, so no handler ever sees the
    // silently wrapped value; StatusPages above turns the throw into the problem body.
    intercept(ApplicationCallPipeline.Plugins) {
        if (call.hasNegativeIdSegment()) {
            throw BadRequestException("Path id must be a non-negative integer")
        }
    }
}

/** The 429 and 405 that other plugins answer without a body get the problem body (and the 429 its coalesced audit line). */
private fun StatusPagesConfig.bodiesForBodilessStatuses(rateLimitAudit: RateLimitAuditThrottle) {
    // The RateLimit plugin (the per-IP buckets and the per-USER ones) rejects with a bodiless 429; give it the same RFC 7807
    // body every other error carries. NOTE: this status handler intercepts EVERY 429 that
    // StatusPages itself didn't produce — so caller-specific 429s (the login lockout) must
    // go through TooManyRequestsException below (handled calls are marked and skipped),
    // never a direct respondProblem, or their specific detail would be replaced.
    status(HttpStatusCode.TooManyRequests) { call, status ->
        // A rate-limit rejection leaves the security trail too (checkup 2C15): the bucket (stamped by the
        // bucket's own requestKey, plugins/RateLimits.kt) and the path — never the client address
        // (X-Forwarded-For-derived, so attacker-chosen text) or the query string. Coalesced to one event per
        // bucket per minute (per bucket AND user for the per-USER buckets, which also name `byUserId`)
        // carrying `suppressed` (the rejections folded in since the previous one), so a flood cannot write a
        // line per request.
        val bucket = call.attributes.getOrNull(RateLimitBucketKey) ?: "unknown"
        // A per-USER bucket also stamped the verified caller, so the event names who (`byUserId`) and coalesces per user.
        val userId = call.attributes.getOrNull(RateLimitUserKey)
        rateLimitAudit.admit(if (userId == null) bucket else "$bucket:$userId")?.let { suppressed ->
            val fields = arrayOf(
                "bucket" to bucket,
                "method" to call.request.local.method.value,
                "path" to call.request.path(),
                "suppressed" to suppressed,
            )
            audit("rate_limit.exceeded", *(if (userId == null) fields else fields + ("byUserId" to userId.toLong())))
        }
        call.respondProblem(status, "Rate limit exceeded — retry later")
    }
    // Routing's wrong-method-on-an-existing-path rejection is a bodiless 405; give it the
    // RFC 7807 body every other error carries (MT-004; API-ERR-001). No `Allow` header —
    // Ktor does not surface the allowed-method set at this point (noted in the guidelines).
    status(HttpStatusCode.MethodNotAllowed) { call, status ->
        call.respondProblem(status, "Method not allowed for this resource")
    }
}

/** What the request itself got wrong or could not be served now: 429, 503, 413, 400, 415. */
private fun StatusPagesConfig.requestErrors() {
    exception<TooManyRequestsException> { call, cause ->
        call.respondProblem(HttpStatusCode.TooManyRequests, cause.message ?: "Too many requests", type = cause.problemType)
    }
    // A bounded resource is full (the schedule kernel's permits): `503` + `Retry-After`, the problem `type` the SPA reads. ONE WARN
    // with the method and the path (no exception, so no stack): an operational refusal, not a security event, so no audit line; the
    // per-user run bucket bounds how often one login can reach it.
    exception<ServiceBusyException> { call, cause ->
        val method = call.request.local.method.value
        call.application.log.warn("Refused with 503 (${cause.problemType}) while processing $method ${call.request.path()}")
        call.response.headers.append(HttpHeaders.RetryAfter, cause.retryAfterSeconds.toString())
        call.respondProblem(HttpStatusCode.ServiceUnavailable, cause.message, type = cause.problemType)
    }
    // The global RequestBodyLimit plugin (plugins/Http.kt) rejects oversized bodies with
    // this exception; give the 413 the RFC 7807 body every other error carries.
    exception<PayloadTooLargeException> { call, _ ->
        call.respondProblem(HttpStatusCode.PayloadTooLarge, "Request body exceeds the size limit")
    }
    exception<BadRequestException> { call, cause ->
        call.respondProblem(
            HttpStatusCode.BadRequest, clientSafeBadRequestDetail(cause),
            type = (cause as? TypedBadRequestException)?.problemType ?: "about:blank",
        )
    }
    // A POST/PUT with NO Content-Type (a truly body-less request) never enters
    // ContentNegotiation (no converter matches ContentType.Any), so `call.receive` throws
    // this instead of the BadRequestException the converter path wraps malformed JSON in —
    // and it used to escape to the 500 catch-all (v2.34.0; the 22021 central-mapping
    // precedent). Deliberately NOT the abstract ContentTransformationException parent:
    // that would mislabel PayloadTooLarge (413, mapped above) / a future
    // UnsupportedMediaType (415).
    exception<CannotTransformContentToTypeException> { call, _ ->
        if (call.request.headers[HttpHeaders.ContentType] == null) {
            call.respondProblem(HttpStatusCode.BadRequest, "Request body is missing or not JSON")
        } else {
            call.respondProblem(HttpStatusCode.UnsupportedMediaType, "Request body must use application/json")
        }
    }
}

/** Who may see or change what: 401, 403 (audited), 404, 409. */
private fun StatusPagesConfig.accessErrors() {
    exception<UnauthorizedException> { call, cause ->
        call.respondProblem(HttpStatusCode.Unauthorized, cause.message ?: "Unauthorized")
    }
    exception<ForbiddenException> { call, cause ->
        // Denials are part of the security audit trail: who tried what they may not do.
        audit(
            "authz.denied",
            "method" to call.request.local.method.value,
            "path" to call.request.path(),
            "byUserId" to call.principal<JWTPrincipal>()?.payload?.getClaim("userId")?.asLong(),
            "detail" to cause.message,
        )
        call.respondProblem(HttpStatusCode.Forbidden, cause.message ?: "Forbidden")
    }
    exception<NotFoundException> { call, cause ->
        call.respondProblem(HttpStatusCode.NotFound, cause.message ?: "Resource not found")
    }
    exception<ConflictException> { call, cause ->
        call.respondProblem(
            HttpStatusCode.Conflict, cause.message ?: "Conflict",
            instance = cause.instance, type = cause.problemType, cycle = cause.cycle,
        )
    }
}

/**
 * Database failures (`respondDbFailure`): a unique violation is a 409, a NUL character a 400, a timed-out
 * statement its own 500 type, the rest a logged 500.
 */
private fun StatusPagesConfig.databaseErrors() {
    // Non-unique DB failures fall through to a 500 problem (logged) instead of rethrowing,
    // which would escape StatusPages and yield a bodiless default 500.
    exception<ExposedSQLException> { call, cause ->
        call.respondDbFailure(cause)
    }
    exception<R2dbcException> { call, cause ->
        call.respondDbFailure(cause)
    }
}

/** The catch-all: a cancelled call answers nothing; anything else is a logged 500. */
private fun StatusPagesConfig.everythingElse() {
    exception<Throwable> { call, cause ->
        // A cancelled call is not a server fault and has no one left to answer: Netty's read timeout already wrote the 408
        // and cancelled the call with a CancellationException caused by ReadTimeoutException (`security.md` "Slow requests"),
        // and a client that hung up cancels it the same way. One INFO line for the timeout, DEBUG for the rest; no 500.
        // Only when the CALL itself is cancelled: a CancellationException thrown inside a live call (a timeout in a handler)
        // still answers the 500 below.
        if (cause is CancellationException && !currentCoroutineContext().isActive) {
            val request = "${call.request.local.method.value} ${call.request.path()}"
            if (cause.anyInChain { it is ReadTimeoutException }) {
                call.application.log.info("Request timed out waiting for bytes (408): $request")
            } else {
                call.application.log.debug("Call cancelled: $request")
            }
            return@exception
        }
        call.respondInternalError(cause)
    }
}
