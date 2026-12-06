package ch.nokillswit.flow

import ch.nokillswit.infra.config.requireConfigInt
import ch.nokillswit.infra.fetch.OutboundPermits
import ch.nokillswit.infra.fetch.TransportBounds
import ch.nokillswit.infra.fetch.readTransportConfig
import ch.nokillswit.infra.outbound.FlowOrigins
import ch.nokillswit.infra.outbound.TlsTrust
import ch.nokillswit.infra.outbound.guardedKtorClient
import ch.nokillswit.infra.outbound.guardedOkHttpClient
import ch.nokillswit.infra.outbound.loadCaBundleTrust
import ch.nokillswit.infra.outbound.parseFlowInsecureOrigins
import ch.nokillswit.infra.outbound.parseSelfManagedHosts
import ch.nokillswit.infra.time.MILLIS_PER_SECOND
import ch.nokillswit.sync.SyncConnectorsKey
import ch.nokillswit.planning.HolidayWriteListener
import ch.nokillswit.planning.HolidayWriteListenersKey
import ch.nokillswit.planning.HolidayWriteTrail
import ch.nokillswit.teams.CapacityWriteListener
import ch.nokillswit.teams.CapacityWriteListenersKey
import ch.nokillswit.teams.CapacityWriteTrail
import io.ktor.client.HttpClient
import io.ktor.server.application.*
import io.ktor.util.AttributeKey
import okhttp3.EventListener
import org.slf4j.LoggerFactory
import java.net.InetAddress

private val log = LoggerFactory.getLogger("ch.nokillswit.flow")

val FlowConnectorKey = AttributeKey<FlowConnector>("FlowConnector")

/** The operator's origin rule: published so the registry's `baseUrl` check (composition root) and the tests read what the client uses. */
val FlowOriginsKey = AttributeKey<FlowOrigins>("FlowOrigins")

/** The shared guarded client - published so a test can assert it is closed on [ApplicationStopped] and drive it through the guard. */
val FlowHttpClientKey = AttributeKey<HttpClient>("FlowHttpClient")

/**
 * Wires the Flow HTTP stack (`.claude/docs/security.md` "The Flow consumer"): ONE guarded `HttpClient(OkHttp)` shared by every connection,
 * its allow-list the operator's [FlowOrigins] (`flow.allowedHosts`, `flow.allowedCidrs`, `flow.caBundle`, and in development mode ONLY
 * `flow.insecureOrigins`). A non-blank `flow.insecureOrigins` outside development mode refuses startup (fail-closed, the shape of
 * `jira.stubBaseUrl` in `jira/Jira.kt`), naming the key and never the value. Registered in `application.yaml` after the Jira wiring,
 * before the sync registry (`FlowObserver`, the run, registers its connector there).
 *
 * Flow's in-flight budget is NOT sized by a second heap-fit check: the bounds are tight enough that no configuration can exceed the 96 MiB
 * reserve `jira/JiraHeapFit.kt` keeps for what is not Jira's. At most `flow.maxConcurrentRequests` (1..2) bodies of at most
 * `flow.maxResponseBytes` (64 KiB..1 MiB, the transport's big-parse threshold, so no Flow body takes the big-parse lock) are parsed at
 * once, each tree at most 112 B x (1 MiB / 8 B) = 14 MiB: worst case 2 x (1 MiB + 14 MiB) = 30 MiB (`security.md` "The Flow consumer").
 */
fun Application.configureFlow() {
    val config = environment.config
    fun text(key: String): String = config.propertyOrNull(key)?.getString()?.trim().orEmpty()
    if (!developmentMode && text("flow.insecureOrigins").isNotEmpty()) {
        error("Config \"flow.insecureOrigins\" must be blank outside development mode (production never reaches a plain-http Flow)")
    }
    val transport = readTransportConfig(
        config, "flow",
        TransportBounds(
            requestTimeoutSeconds = MIN_TIMEOUT_SECONDS..MAX_TIMEOUT_SECONDS,
            requestDeadlineSeconds = MIN_DEADLINE_SECONDS..MAX_DEADLINE_SECONDS,
            maxResponseBytes = MIN_RESPONSE_BYTES..MAX_RESPONSE_BYTES,
            maxConcurrentRequests = MIN_CONCURRENCY..MAX_CONCURRENCY,
            maxRetries = MIN_RETRIES..MAX_RETRIES,
        ),
    )
    val sprintsSinceDays = requireConfigInt(config, "flow.sprintsSinceDays", MIN_SPRINTS_SINCE_DAYS, MAX_SPRINTS_SINCE_DAYS)
    val hosts = parseSelfManagedHosts(text("flow.allowedHosts"), text("flow.allowedCidrs"), "flow.allowedHosts", "flow.allowedCidrs")
    val insecure = parseFlowInsecureOrigins(text("flow.insecureOrigins"), "flow.insecureOrigins")
    val tls = text("flow.caBundle").takeIf { it.isNotEmpty() }?.let { loadCaBundleTrust(it, "flow.caBundle") }
    val origins = FlowOrigins(hosts, insecure, developmentMode)
    attributes.put(FlowOriginsKey, origins)

    val httpClient = buildGuardedFlowHttpClient(origins, tls, requestTimeoutSeconds = transport.requestTimeoutSeconds)
    // ONE long-lived client for the app's whole life: closing it on ApplicationStopped releases the OkHttp dispatcher/connection-pool
    // threads (a stopped Application otherwise leaks them - the test suite starts and stops hundreds).
    attributes.put(FlowHttpClientKey, httpClient)
    monitor.subscribe(ApplicationStopped) { httpClient.close() }
    // Flow's own permit pool (not Jira's): a slow Flow can never hold a Jira call behind it, nor the reverse.
    val flowHttp = createFlowHttp(
        httpClient, transport.maxRetries, transport.maxResponseBytes, transport.maxConcurrentRequests,
        requestDeadlineMillis = transport.requestDeadlineSeconds * MILLIS_PER_SECOND,
        permits = OutboundPermits(transport.maxConcurrentRequests),
    )
    val connector = FlowConnector({ baseUrl, token -> HttpFlowClient(flowHttp, baseUrl, token) }, sprintsSinceDays)
    attributes.put(FlowConnectorKey, connector)
    // The run: the Flow connector of the sync registry (`sync/`), registered here and started by `configureSync`'s routes and scheduler.
    // The services it reads were published by `configureDatabase`, which runs before this module.
    val observer = FlowObserver(
        connector, attributes[FlowConnectionServiceKey], attributes[FlowMirrorStoreKey], attributes[FlowTeamBindingServiceKey],
        attributes[CapacityAcknowledgeServiceKey],
    )
    attributes.put(FlowObserverKey, observer)
    attributes[SyncConnectorsKey].register(observer)
    // A capacity write (a manual period, the import) takes the team's binding row BEFORE the team row and clears the acknowledgements of
    // the sprints it brought in line INSIDE its own transaction (`teams/` names nothing of `flow/`; this is the seam). The audit line of
    // what went is queued for after the commit.
    val acknowledgements = attributes[CapacityAcknowledgeServiceKey]
    attributes[CapacityWriteListenersKey].register(
        object : CapacityWriteListener {
            override suspend fun lockBeforeTeam(teamId: UInt) = acknowledgements.lockBindingsBeforeCapacityWrite(teamId)

            override suspend fun settle(teamId: UInt, locked: List<UInt>, trail: CapacityWriteTrail) =
                acknowledgements.pruneInCapacityWrite(teamId, locked, trail)
        },
    )
    // A holiday write feeds the same comparison: it ends the acknowledgements it brought in line, connection-wide, inside its own
    // transaction (`planning/` names nothing of `flow/`; the audit lines go after the commit, `via=holiday`).
    attributes[HolidayWriteListenersKey].register(
        object : HolidayWriteListener {
            override suspend fun settle(trail: HolidayWriteTrail) {
                val cleared = acknowledgements.pruneAfterComparisonChange(null)
                if (cleared.isEmpty()) return
                trail.afterCommit { byUserId ->
                    for (row in cleared) {
                        auditCapacityAcksCleared(row.bindingId, row.sprintIds, row.connectionId, byUserId, via = "holiday")
                    }
                }
            }
        },
    )
    // Counts only: never a host, an origin or a path.
    log.info(
        "Flow outbound wired ({} allowed host(s), {} development origin(s), {})",
        hosts.origins().size, insecure.size, if (tls != null) "extra CA bundle" else "default trust",
    )
}

/**
 * Builds EXACTLY the guarded Ktor `HttpClient(OkHttp)` [configureFlow] wires into production - factored out so a test can build the SAME
 * client (not a hand-rolled approximation that could silently drift if the guard were ever unwired) and drive it against the loopback
 * Flow stub. [tls] is the operator's extra CA bundle (alongside the JVM defaults); there is no way to skip verification.
 */
fun buildGuardedFlowHttpClient(
    origins: FlowOrigins,
    tls: TlsTrust? = null,
    resolver: (String) -> List<InetAddress> = { InetAddress.getAllByName(it).toList() },
    eventListener: EventListener = EventListener.NONE,
    requestTimeoutSeconds: Long,
): HttpClient {
    val okHttpClient = guardedOkHttpClient(
        allowedHost = origins::hostAllowed,
        resolver = resolver,
        timeoutSeconds = requestTimeoutSeconds,
        addressAllowed = origins::addressAllowed,
        schemeFor = origins::schemeFor,
        eventListener = eventListener,
        sslSocketFactory = tls?.sslSocketFactory,
        trustManager = tls?.trustManager,
        originAllowed = origins::originAllowed,
    )
    return guardedKtorClient(okHttpClient, requestTimeoutSeconds)
}

private const val MIN_TIMEOUT_SECONDS = 5L
private const val MAX_TIMEOUT_SECONDS = 120L
private const val MIN_DEADLINE_SECONDS = 10L
private const val MAX_DEADLINE_SECONDS = 600L
private const val MIN_RESPONSE_BYTES = 65_536L
private const val MAX_RESPONSE_BYTES = 1024L * 1024
private const val MIN_CONCURRENCY = 1
private const val MAX_CONCURRENCY = 2
private const val MIN_RETRIES = 0
private const val MAX_RETRIES = 8
private const val MIN_SPRINTS_SINCE_DAYS = 30
private const val MAX_SPRINTS_SINCE_DAYS = 1_095
