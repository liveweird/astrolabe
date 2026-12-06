package ch.nokillswit.plugins

import ch.nokillswit.authz.caller
import ch.nokillswit.infra.config.requireConfigInt
import ch.nokillswit.infra.time.MILLIS_PER_SECOND
import io.ktor.http.HttpHeaders
import io.ktor.server.application.*
import io.ktor.server.plugins.origin
import io.ktor.server.plugins.ratelimit.RateLimit
import io.ktor.server.plugins.ratelimit.RateLimitName
import io.ktor.server.plugins.ratelimit.RateLimitProviderConfig
import io.ktor.server.plugins.ratelimit.RateLimiter
import io.ktor.util.AttributeKey
import java.util.concurrent.ConcurrentHashMap
import kotlin.time.Duration.Companion.seconds

/** The name of the bucket a call last rode, stamped by its `requestKey`; read by the 429 audit in ErrorHandling.kt. */
internal val RateLimitBucketKey = AttributeKey<String>("RateLimitBucket")

/**
 * The authenticated user id the PER-USER telemetry bucket keyed the call by, stamped by its `requestKey`;
 * absent on the per-IP buckets. The 429 audit carries it as `byUserId` and throttles per user: it is the server-minted JWT claim
 * of a verified token, never client-chosen text.
 */
internal val RateLimitUserKey = AttributeKey<UInt>("RateLimitUser")

/**
 * Coalesces the `rate_limit.exceeded` audit event (checkup 2C15): an unauthenticated flood must not write one audit line
 * per rejected request. At most ONE event per key per [intervalMs]; [admit] returns the number of rejections folded
 * into the previous window (the event's `suppressed` field) when the caller should emit now, or null when this rejection
 * is folded into the current window. The key is the bucket name for a per-IP bucket (a handful of fixed names, never the
 * client) and `bucket:userId` for a per-user bucket (only a verified, signed-in account can reach it, so the key space is the
 * number of accounts), so memory is bounded no matter who floods; thread-safe via [ConcurrentHashMap.compute]'s per-key atomicity.
 */
internal class RateLimitAuditThrottle(
    private val intervalMs: Long = DEFAULT_INTERVAL_MS,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private class Window(var lastEmitMs: Long, var suppressed: Long)

    private val windows = ConcurrentHashMap<String, Window>()

    fun admit(bucket: String): Long? {
        var emit: Long? = null
        windows.compute(bucket) { _, window ->
            val now = clock()
            when {
                window == null -> Window(now, 0).also { emit = 0 }
                now - window.lastEmitMs >= intervalMs -> window.also {
                    emit = it.suppressed
                    it.lastEmitMs = now
                    it.suppressed = 0
                }
                else -> window.also { it.suppressed++ }
            }
        }
        return emit
    }

    companion object {
        const val DEFAULT_INTERVAL_MS = 60_000L
    }
}

/**
 * Every token bucket the routes ride (per client IP, except [TELEMETRY], [JIRA_BIND], [JIRA_IMPORT], [PASSWORD_CHANGE], [SYNC_RUN],
 * [SCHEDULE_PROPOSAL_SAVE] and [SCHEDULE_PROPOSAL_RUN]: per signed-in user), named in one place so a feature module never has to
 * know another's constant (the auth module used to import the try-it bucket's name — a layering inversion the checkup removed). Route files
 * reference these names; only this plugin installs them.
 */
object RateLimits {
    const val LOGIN = "login"
    /**
     * `GET /api/v1/login/sso/start` and `POST /api/v1/login/sso/exchange`, per IP: 30/min in production, 1000/min in development
     * (the [LOGIN] idiom), pinnable via `security.rateLimit.ssoPerMinute`. A sign-in spends two tokens here and one in [SSO_CALLBACK].
     */
    const val SSO = "sso"
    /**
     * `GET /api/v1/login/sso/callback`, per IP, its OWN bucket (the redirect target is the route that costs an identity-provider round
     * trip): the [SSO] defaults, pinnable via `security.rateLimit.ssoCallbackPerMinute`.
     */
    const val SSO_CALLBACK = "sso-callback"
    const val REFRESH = "refresh"
    const val PASSWORD_RESET = "password-reset"
    const val MFA = "mfa"
    /** `POST /api/v1/password-reset/confirm` - the link's token exchange, 10/min per IP in every mode (the [MFA] idiom). */
    const val PASSWORD_RESET_CONFIRM = "password-reset-confirm"
    /**
     * Both Test-connection routes of the Jira sync (`POST /api/v1/integrations/jira/connections/test` and `…/{id}/test`) and Peek, per IP:
     * 10/min by default in every mode, pinnable within 1..100 via `security.rateLimit.jiraTestPerMinute` (the e2e stacks set 30). Each call
     * makes up to ~10 outbound requests with the stored token, so the bound is for a runaway client.
     */
    const val JIRA_TEST = "jira-test"
    /**
     * Both Test-connection routes of the Flow sync (`POST /api/v1/integrations/flow/connections/test` and `…/{id}/test`), per IP, its own
     * bucket (a Flow test never spends a Jira one): 10/min by default in every mode, pinnable within 1..100 via
     * `security.rateLimit.flowTestPerMinute` (the e2e stacks set 30). Each call makes two outbound requests with the token, so the
     * bound is for a runaway client.
     */
    const val FLOW_TEST = "flow-test"
    /** `GET /api/v1/ready` — the one anonymous route that takes a pooled DB connection per call (checkup D7-2, A16). */
    const val READY = "ready"
    /**
     * Both `GET /api/v1/telemetry/…` reads share ONE bucket per SIGNED-IN USER (the JWT's `userId`, never the client address: a NAT'd
     * office is not one bucket and changing IP buys nothing): 30/min in every mode. The panel polls `current` once a minute and
     * fetches a history per expanded section, a handful of calls a minute; the bound is for a runaway client, since each call is a
     * few `ops` aggregations.
     */
    const val TELEMETRY = "telemetry"
    /**
     * `POST /api/v1/integrations/jira/bindings` - 30/min per SIGNED-IN USER in every mode. A bind makes up to two outbound calls with the
     * connection's stored token on behalf of any node owner, so the shared Jira quota and the enumeration the pre-flight answers
     * (`authorization.md`) are bounded per account; a NAT'd office is not one bucket. A human links a handful of nodes a minute.
     */
    const val JIRA_BIND = "jira-bind"
    /**
     * `POST /api/v1/integrations/jira/connections/{id}/import-preview` (and, with the apply, `…/import`; `jira/JiraImportRoutes.kt`):
     * 5/min per SIGNED-IN USER in every mode, ONE bucket for both. Each call browses the connection's whole scope (up to 200 search
     * pages, plus up to 200 by-id parent reads under a filter) with the stored token on behalf of any plan-node owner, so the shared
     * Jira quota is bounded per account; it rides the route node, so it runs before the guard. It limits the RATE, not the concurrency:
     * see `security.md`.
     */
    const val JIRA_IMPORT = "jira-import"
    /**
     * `PUT /api/v1/users/{id}/password` (`users/UserSettingsRoutes.kt`): 10/min per SIGNED-IN USER in every mode, keyed by the CALLER
     * (the verified JWT `userId`), never the path id, so an admin resetting somebody else's password spends the
     * admin's own tokens and the target's attempts can never starve it. One bucket covers the self change and the admin reset
     * (the route cannot tell them apart before the guard); it rides the route node, so it runs before the lock preflight and
     * before the cost-12 bcrypt verify: a burst from one account stops paying CPU after ten requests instead of after the lock
     * trips. Ten because a human changing a password needs a few
     * tries (a typo in the current password, a refused new one) and the wrong-current lock (5 attempts) is the guess budget, not this.
     */
    const val PASSWORD_CHANGE = "password-change"
    /**
     * `POST /api/v1/integrations/sync/runs` (Refresh now, `sync/SyncRoutes.kt`): per SIGNED-IN USER in every mode, ONE bucket for both
     * kinds (a Flow press and a Jira press count together; the list GET and the scheduler ride none). 10 presses per fixed 60-second
     * window per account (Ktor refills the whole window at once, so a burst across a window edge can admit up to 20); each press is one
     * run, bounded by its page ceilings, the probe cap (100 by-id reads since 1.13) and the one-unfinished-run-per-connection claim (the
     * security audit's L1). It rides the route node, so it runs before the guard and a refused press spends a token too.
     */
    const val SYNC_RUN = "sync-run"
    /**
     * `POST /api/v1/saved-schedule-proposals` (`planning/SavedProposalRoutes.kt`): 10/min per SIGNED-IN USER in every mode. A save runs
     * the whole cross-team kernel (hundreds of milliseconds) under a table lock that every other save and delete waits for, and
     * any save evicts the globally oldest saved proposal, so one account is bounded. It rides the route node, so it runs before the
     * guard and a refused save spends a token too.
     */
    const val SCHEDULE_PROPOSAL_SAVE = "schedule-proposal-save"
    /**
     * `POST /api/v1/schedule-proposals` (the run) and `POST /api/v1/schedule-proposals/accept` (`planning/CrossTeamScheduleRoutes.kt`):
     * 30/min per SIGNED-IN USER in every mode, ONE bucket for the two (both run the cross-team kernel, the accept under the plan lock on
     * its look-again path). Since 1.33 any login may run any team set, so one account is bounded. The check rides none (debounced,
     * view-class cost). A bucket bounds the rate, not the concurrency (the kernel's permits do: `planning/ScheduleKernelGate.kt`). It rides
     * the route node: it runs before the guard and the body,
     * and a refused call spends a token too.
     */
    const val SCHEDULE_PROPOSAL_RUN = "schedule-proposal-run"

    const val DEFAULT_REFRESH_PER_MINUTE = 30
    /**
     * 60/min per IP: the kubelet probes `/ready` every 5 s per container (12/min, `k8s/app-deployment.yaml`; the e2e global setup
     * polls every 2 s = 30/min), so real probers stay at a fifth to a half
     * of it, while one host can no longer hold the 20-connection pool busy with a flood of anonymous round trips.
     */
    const val DEFAULT_READY_PER_MINUTE = 60
    private const val MAX_LIMIT_PER_MINUTE = 1_000_000
    private const val TELEMETRY_PER_MINUTE = 30
    private const val JIRA_BIND_PER_MINUTE = 30
    private const val JIRA_IMPORT_PER_MINUTE = 5
    private const val PASSWORD_CHANGE_PER_MINUTE = 10
    private const val SYNC_RUN_PER_MINUTE = 10
    private const val SCHEDULE_PROPOSAL_SAVE_PER_MINUTE = 10
    private const val SCHEDULE_PROPOSAL_RUN_PER_MINUTE = 30
    private const val MFA_PER_MINUTE = 10
    private const val PASSWORD_RESET_CONFIRM_PER_MINUTE = 10
    private const val JIRA_TEST_PER_MINUTE = 10
    private const val JIRA_TEST_MAX_PER_MINUTE = 100
    private const val FLOW_TEST_PER_MINUTE = 10
    private const val FLOW_TEST_MAX_PER_MINUTE = 100
    private const val LOGIN_PER_MINUTE_PRODUCTION = 10
    private const val LOGIN_PER_MINUTE_DEVELOPMENT = 1000
    private const val SSO_PER_MINUTE_PRODUCTION = 30
    private const val RESET_PER_MINUTE_PRODUCTION = 5
    private const val RESET_PER_MINUTE_DEVELOPMENT = 100

    /** Blank follows the mode; a number pins the bucket in either mode (the `http.exposeOpenApi` idiom). */
    internal fun Application.configuredLimit(key: String, default: Int, max: Int = MAX_LIMIT_PER_MINUTE): Int =
        if (environment.config.propertyOrNull(key)?.getString().isNullOrBlank()) {
            default
        } else {
            // Boot-validated: a non-numeric or non-positive limit (0 blocks every request) refuses startup.
            requireConfigInt(environment.config, key, min = 1, max = max)
        }

    internal fun Application.loginLimit() = configuredLimit(
        "security.rateLimit.loginPerMinute",
        if (developmentMode) LOGIN_PER_MINUTE_DEVELOPMENT else LOGIN_PER_MINUTE_PRODUCTION,
    )
    internal fun Application.ssoLimit() = configuredLimit(
        "security.rateLimit.ssoPerMinute",
        if (developmentMode) LOGIN_PER_MINUTE_DEVELOPMENT else SSO_PER_MINUTE_PRODUCTION,
    )
    internal fun Application.ssoCallbackLimit() = configuredLimit(
        "security.rateLimit.ssoCallbackPerMinute",
        if (developmentMode) LOGIN_PER_MINUTE_DEVELOPMENT else SSO_PER_MINUTE_PRODUCTION,
    )
    internal fun Application.refreshLimit() = configuredLimit("security.rateLimit.refreshPerMinute", DEFAULT_REFRESH_PER_MINUTE)
    internal fun Application.readyLimit() = configuredLimit("security.rateLimit.readyPerMinute", DEFAULT_READY_PER_MINUTE)
    internal fun Application.passwordResetLimit() = configuredLimit(
        "security.rateLimit.passwordResetPerMinute",
        if (developmentMode) RESET_PER_MINUTE_DEVELOPMENT else RESET_PER_MINUTE_PRODUCTION,
    )
    internal fun telemetryLimit() = TELEMETRY_PER_MINUTE
    internal fun jiraBindLimit() = JIRA_BIND_PER_MINUTE
    internal fun jiraImportLimit() = JIRA_IMPORT_PER_MINUTE
    internal fun passwordChangeLimit() = PASSWORD_CHANGE_PER_MINUTE
    internal fun syncRunLimit() = SYNC_RUN_PER_MINUTE
    internal fun scheduleProposalSaveLimit() = SCHEDULE_PROPOSAL_SAVE_PER_MINUTE
    internal fun scheduleProposalRunLimit() = SCHEDULE_PROPOSAL_RUN_PER_MINUTE
    internal fun mfaLimit() = MFA_PER_MINUTE
    internal fun passwordResetConfirmLimit() = PASSWORD_RESET_CONFIRM_PER_MINUTE
    /** The shipped manifests keep 10; the e2e stacks (compose, the OrbStack overlay) pin 30. Capped at 100: each call fans out to Jira. */
    internal fun Application.jiraTestLimit() =
        configuredLimit("security.rateLimit.jiraTestPerMinute", JIRA_TEST_PER_MINUTE, max = JIRA_TEST_MAX_PER_MINUTE)

    /** The `jiraTestLimit` idiom for Flow: the shipped manifests keep 10, the e2e stacks pin 30; capped at 100. */
    internal fun Application.flowTestLimit() =
        configuredLimit("security.rateLimit.flowTestPerMinute", FLOW_TEST_PER_MINUTE, max = FLOW_TEST_MAX_PER_MINUTE)
}

/**
 * The buckets (see application.yaml `security.rateLimit` and security.md): per IP, except the per-USER buckets (telemetry,
 * jira-bind, jira-import, password-change, sync-run, schedule-proposal-save). Login and password-reset follow the mode — production
 * keeps them tight, development lifts them so one host driving the e2e suite is not throttled (the per-account lockout and the
 * per-email throttle are the abuse defences in both modes); refresh, ready, MFA and the password-reset confirm are the same in
 * every mode. Installed here, before the feature modules, so any route may ride any bucket regardless of module order.
 */
fun Application.configureRateLimits() {
    val buckets = perIpBuckets()
    val perUserBuckets = perUserBuckets()
    install(RateLimit) {
        buckets.forEach { (name, limit) ->
            register(RateLimitName(name)) {
                rateLimiter(limit = limit, refillPeriod = 60.seconds)
                retryAfterOnly()
                requestKey { call ->
                    // The plugin gives its 429 no handle on the bucket, but it computes this key right before
                    // rejecting, so the name stamped here is the rejecting bucket's (the `rate_limit.exceeded` audit).
                    call.attributes.put(RateLimitBucketKey, name)
                    call.request.origin.remoteHost
                }
            }
        }
        // The per-USER buckets (telemetry, jira-bind, jira-import, password-change, sync-run, schedule-proposal-save). The routes mount
        // them INSIDE `authenticate {}` (telemetry/TelemetryRoutes.kt, jira/JiraBindingRoutes.kt, users/UserSettingsRoutes.kt,
        // sync/SyncRoutes.kt, planning/SavedProposalRoutes.kt), so this key
        // runs only for a verified token: an anonymous call is a 401 that never reaches it
        // and never creates a limiter. The plugin keeps one limiter per key and drops it after its refill period, so memory is
        // bounded by the accounts active within a minute.
        perUserBuckets.forEach { (name, limit) ->
            register(RateLimitName(name)) {
                rateLimiter(limit = limit, refillPeriod = 60.seconds)
                retryAfterOnly()
                requestKey { call ->
                    call.attributes.put(RateLimitBucketKey, name)
                    val userId = call.caller().userId
                    call.attributes.put(RateLimitUserKey, userId)
                    userId
                }
            }
        }
    }
}

/** The per-IP buckets and their per-minute limits: ONE list, read by [configureRateLimits] and by the tests that walk every bucket. */
internal fun Application.perIpBuckets(): Map<String, Int> = with(RateLimits) {
    mapOf(
        LOGIN to loginLimit(),
        SSO to ssoLimit(),
        SSO_CALLBACK to ssoCallbackLimit(),
        REFRESH to refreshLimit(),
        PASSWORD_RESET to passwordResetLimit(),
        MFA to mfaLimit(),
        PASSWORD_RESET_CONFIRM to passwordResetConfirmLimit(),
        JIRA_TEST to jiraTestLimit(),
        FLOW_TEST to flowTestLimit(),
        READY to readyLimit(),
    )
}

/** The per-USER buckets and their per-minute limits (the [perIpBuckets] twin). */
internal fun Application.perUserBuckets(): Map<String, Int> = with(RateLimits) {
    mapOf(
        TELEMETRY to telemetryLimit(),
        JIRA_BIND to jiraBindLimit(),
        JIRA_IMPORT to jiraImportLimit(),
        PASSWORD_CHANGE to passwordChangeLimit(),
        SYNC_RUN to syncRunLimit(),
        SCHEDULE_PROPOSAL_SAVE to scheduleProposalSaveLimit(),
        SCHEDULE_PROPOSAL_RUN to scheduleProposalRunLimit(),
    )
}

/**
 * The ONE response policy of every bucket, applied by both registration loops of [configureRateLimits] so a new bucket inherits it.
 * Ktor's default `modifyResponse` adds `X-RateLimit-Limit/-Remaining/-Reset` to every admitted answer and `Retry-After` to a refusal;
 * the API speaks no budget headers (API-RATE-001; the spec declares none), so an admitted answer is left untouched and the refusal
 * keeps exactly the default's `Retry-After`: the wait ROUNDED UP to whole seconds ([retryAfterSeconds]), set only if nothing set it first.
 */
private fun RateLimitProviderConfig.retryAfterOnly() = modifyResponse { call, state ->
    if (state is RateLimiter.State.Exhausted && !call.response.headers.contains(HttpHeaders.RetryAfter)) {
        call.response.headers.append(HttpHeaders.RetryAfter, retryAfterSeconds(state.toWait.inWholeMilliseconds).toString())
    }
}

/**
 * Ktor 3.6's own `formatHeaderSeconds`: a wait of 1..60,000 ms answers 1..60, never 0 (a client honouring `Retry-After: 0` would retry
 * at once into the same refusal).
 */
internal fun retryAfterSeconds(waitMillis: Long): Long = (waitMillis + MILLIS_PER_SECOND - 1) / MILLIS_PER_SECOND
