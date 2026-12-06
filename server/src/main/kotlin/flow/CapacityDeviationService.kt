package ch.nokillswit.flow

import ch.nokillswit.infra.db.active
import ch.nokillswit.infra.db.nowMillis
import ch.nokillswit.infra.time.WorkingCalendar
import ch.nokillswit.planning.DeviationSeverity
import ch.nokillswit.planning.creatorsOf
import ch.nokillswit.planning.loadWorkingCalendar
import ch.nokillswit.sync.SyncKind
import ch.nokillswit.sync.SyncRunService
import ch.nokillswit.sync.statusesInTransaction
import ch.nokillswit.teams.CapacityPeriodRow
import ch.nokillswit.teams.TeamCapacityService
import io.ktor.util.AttributeKey
import io.r2dbc.spi.IsolationLevel
import kotlinx.coroutines.flow.toList
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.r2dbc.*
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction
import java.time.Instant
import java.time.ZoneOffset

val CapacityDeviationServiceKey = AttributeKey<CapacityDeviationService>("CapacityDeviationService")

/**
 * The filters of `GET /views/capacity-deviations` (each null = unrestricted). [severity] and [kind] narrow the ROWS of a team, not only
 * the team: the unit of this view is a sprint, so "warnings only" must list only the warning sprints. [acknowledged] and [all] are the
 * Jira deviations view's rule over rows: by default only the OPEN rows (not currently acknowledged); [acknowledged] true lists the
 * currently acknowledged rows, false the open ones; [includeAll] (`all`, which `teamId` implies unless `all=false`) keeps every state.
 */
data class CapacityDeviationFilter(
    val connectionId: UInt? = null,
    val teamId: UInt? = null,
    val severity: DeviationSeverity? = null,
    val kind: CapacityDeviationKind? = null,
    val acknowledged: Boolean? = null,
    val all: Boolean? = null,
) {
    val includeAll: Boolean get() = all ?: (teamId != null)

    /**
     * Whether a team whose sprint snapshot is incomplete is COUNTED as pending (no rows): it has no row to match a [severity] or a [kind],
     * so those filters leave it out. The acknowledgement state does not matter here (the totals ignore it, so a Home card reading
     * `acknowledged=true` still sees the teams waiting for a complete refresh).
     */
    val countsPending: Boolean get() = severity == null && kind == null

    /** Whether such a team is LISTED: also not under `acknowledged=true` (it has no acknowledged row); the open/all states list it. */
    val listsPending: Boolean get() = countsPending && acknowledged != true

    /** Whether a row is listed (it already matches every other filter). */
    fun lists(row: CapacityDeviation): Boolean = when (acknowledged) {
        true -> !row.isOpen
        false -> row.isOpen
        null -> includeAll || row.isOpen
    }
}

/**
 * The caller of the view, resolved once per request by the route: [admin], and the ids of the teams the caller ACTIVELY manages (empty
 * for an ADMIN, who needs none). It feeds only each item's `can.acknowledge`, the capacity import's arithmetic.
 */
class CapacityDeviationActor(val admin: Boolean, val managedTeamIds: Set<UInt>) {
    fun mayAcknowledge(teamId: UInt): Boolean = admin || teamId in managedTeamIds
}

/**
 * One team's rows with their acknowledgement state, whether its connection is enabled and whether its sprint snapshot is complete (the
 * team view's flag source reads all three; an incomplete one has no rows and is PENDING, never "in line").
 */
internal class TeamCapacityFacts(val enabled: Boolean, val deviations: List<CapacityDeviation>, val sprintsComplete: Boolean)

/** One binding's computed rows plus the exact mirror snapshot they were derived from, so acknowledgement pruning never re-reads it. */
internal class BindingCapacityFacts(
    val deviations: List<CapacityDeviation>,
    val mirror: FlowMirrorTeamSprints?,
)

/**
 * The capacity deviation document (`GET /views/capacity-deviations`): ONE `READ ONLY REPEATABLE READ` transaction (the capacity import
 * preview's protocol) that reads, in this order: the public-holiday calendar ([loadWorkingCalendar]); every ACTIVE Flow connection (the
 * view's `connections`, at most [MAX_PANEL_CONNECTIONS], enabled or not) with the status derived from its newest runs; the ACTIVE bindings
 * of ACTIVE teams on them ([FlowTeamBindingService.activeBindingsWithTeams]); the ACTIVE capacity periods of every bound team in one
 * statement ([TeamCapacityService.importRowsOfTeams]); then, per binding, the Flow team and its sprints from ONE statement
 * ([FlowMirrorStore.teamSprintsOf]). The pure [CapacityDeviationKernels] over [CapacityImportKernels.plan] decides each team.
 *
 * A binding whose connection has never mirrored a document (`teamsAt` null) is not a deviation (nothing to compare); one whose
 * connection has and whose Flow team is absent from the mirror is `TEAM_GONE` (the panel's rule, [FlowTeamService.panel]). A present
 * team with incomplete sprint coverage contributes no rows (even a carried sprint's claim can depend on an omitted earlier sprint) but
 * is still LISTED, with `sprintsComplete` false: pending a complete Flow refresh, never "in line". A
 * DISABLED, FAILED or STALE connection's teams are computed from its latest mirror when sprint coverage is complete; the connection's
 * status qualifies them. Nothing is stored, locked, audited or sent to Flow, and there is no `revision`: capacity periods are team data
 * and no plan revision moves with
 * them. The stored acknowledgements are read in the same snapshot, in one statement
 * ([CapacityAcknowledgeService.Acknowledgements.storedOf]), and the acknowledging logins' names in one more ([creatorsOf]). [now] is the
 * view's clock (`asOf` is its UTC date; each connection's "today" is the same instant in its own zone) and [maxItems] the cap on the
 * teams LISTED (a team whose rows are all acknowledged is not listed, so it takes no slot); a test injects both.
 */
class CapacityDeviationService(
    private val database: R2dbcDatabase,
    private val bindings: FlowTeamBindingService,
    private val mirror: FlowMirrorStore,
    private val capacity: TeamCapacityService,
    private val runs: SyncRunService,
    private val now: () -> Long = ::nowMillis,
    private val maxItems: Int = MAX_CAPACITY_DEVIATION_ITEMS,
) {
    /** [actor] null = an anonymous reader (every `can.acknowledge` false); the route resolves it once per request. */
    suspend fun view(filter: CapacityDeviationFilter, actor: CapacityDeviationActor? = null): CapacityDeviationView =
        suspendTransaction(database, IsolationLevel.REPEATABLE_READ, readOnly = true) {
            val at = now()
            val calendar = loadWorkingCalendar()
            val registry = connectionsOf(filter.connectionId)
            val bound = bindings.activeBindingsWithTeams(registry.map { it.wire.id }, filter.teamId)
            val periods = capacity.importRowsOfTeams(bound.map { it.binding.teamId }.distinct())
            val byConnection = registry.associateBy { it.wire.id }
            val computed = bound.mapNotNull { row ->
                val connection = checkNotNull(byConnection[row.binding.connectionId])
                itemOf(row, connection, periods[row.binding.teamId].orEmpty(), calendar, at, actor)
            }
            val states = withAcknowledgements(computed.associate { it.bindingId to it.deviations })
            // Every filter but the acknowledgement state: what the totals count over, so "N open" survives `acknowledged=true`.
            val inScope = computed.map { it.copy(deviations = states.getValue(it.bindingId)).narrowedTo(filter) }
                .filter { it.deviations.isNotEmpty() || (!it.sprintsComplete && filter.listsPending) }
            val items = inScope.map { it.copy(deviations = it.deviations.filter(filter::lists)) }
                .filter { it.deviations.isNotEmpty() || !it.sprintsComplete }.sortedWith(ITEM_ORDER)
            val open = inScope.flatMap { it.deviations }.filter { it.isOpen }
            CapacityDeviationView(
                asOf = Instant.ofEpochMilli(at).atOffset(ZoneOffset.UTC).toLocalDate().toString(),
                connections = registry.map { it.wire },
                totals = CapacityDeviationTotals(
                    warnings = open.count { it.severity == DeviationSeverity.WARNING },
                    infos = open.count { it.severity == DeviationSeverity.INFO },
                    gone = open.count { it.kind == CapacityDeviationKind.TEAM_GONE },
                    acknowledged = inScope.sumOf { item -> item.deviations.count { !it.isOpen } },
                    teams = items.count { it.sprintsComplete },
                    // Like the other totals, ignores the acknowledgement state: `acknowledged=true` lists no pending team but counts them.
                    pending = if (filter.countsPending) computed.count { !it.sprintsComplete } else 0,
                ),
                items = items.take(maxItems),
                truncated = items.size > maxItems,
            )
        }

    /**
     * The ACTIVE binding of [teamId] with its rows and their acknowledgement state, computed INSIDE the caller's transaction (the team
     * view's flag source: its snapshot, its calendar, [at] its clock). Null = nothing to compare: the team is not linked, or its
     * connection has never mirrored a document. The connection's `enabled` flag rides along (a DISABLED connection raises no flag).
     */
    internal suspend fun computeTeamInTransaction(teamId: UInt, calendar: WorkingCalendar, at: Long = now()): TeamCapacityFacts? {
        val registry = FlowConnectionService.Connections
        val connections = registry.select(registry.id, registry.enabled, registry.timeZone, registry.teamsAt)
            .where { registry.active() }.limit(MAX_PANEL_CONNECTIONS).toList().associateBy { it[registry.id].value }
        val binding = bindings.activeBindingsWithTeams(connections.keys, teamId).firstOrNull()?.binding ?: return null
        val connection = connections.getValue(binding.connectionId)
        val periods = capacity.importRowsOfTeams(listOf(teamId))[teamId].orEmpty()
        val computed = computeOf(binding, connection[registry.timeZone], connection[registry.teamsAt], periods, calendar, at) ?: return null
        val rows = withAcknowledgements(mapOf(binding.id to computed.deviations)).getValue(binding.id)
        return TeamCapacityFacts(connection[registry.enabled], rows, computed.sprintsComplete)
    }

    /**
     * [computeTeamInTransaction] for EVERY team in five statements, whatever the number of teams (the roadmap loader's every-team flag,
     * inside its snapshot): the ACTIVE connections (the single path's own select; the ENABLED ones are kept - a DISABLED connection
     * raises no flag, so its teams are not read at all), their bindings of ACTIVE teams, those teams' capacity periods, the bound Flow
     * teams with their sprints ([FlowMirrorStore.teamsSprintsOf]) and the stored acknowledgements. The acknowledging logins' names are
     * not read ([isOpen] needs only the fingerprint). The map holds exactly the teams the single path would give facts for through an
     * enabled connection (a team with nothing to compare has no entry), by team id.
     */
    internal suspend fun computeEveryTeamInTransaction(calendar: WorkingCalendar, at: Long = now()): Map<UInt, TeamCapacityFacts> {
        val registry = FlowConnectionService.Connections
        val connections = registry.select(registry.id, registry.enabled, registry.timeZone, registry.teamsAt)
            .where { registry.active() }.limit(MAX_PANEL_CONNECTIONS).toList().associateBy { it[registry.id].value }
            .filterValues { it[registry.enabled] }
        val bound = bindings.activeBindingsWithTeams(connections.keys, null).map { it.binding }
        if (bound.isEmpty()) return emptyMap()
        val periods = capacity.importRowsOfTeams(bound.map { it.teamId }.distinct())
        val teams = mirror.teamsSprintsOf(bound.map { it.connectionId to it.flowTeamId })
        val computed = bound.mapNotNull { binding ->
            val connection = connections.getValue(binding.connectionId)
            val team = teams[binding.connectionId to binding.flowTeamId]
            computeFrom(team, connection[registry.timeZone], connection[registry.teamsAt], periods[binding.teamId].orEmpty(), calendar, at)
                ?.let { binding to it }
        }
        val rows = withAcknowledgements(computed.associate { (binding, c) -> binding.id to c.deviations }, withNames = false)
        return computed.associate { (binding, c) ->
            binding.teamId to TeamCapacityFacts(true, rows.getValue(binding.id), c.sprintsComplete)
        }
    }

    /**
     * Each binding's rows with their stored acknowledgement: ONE read of the table and ONE of the acknowledging logins' names
     * ([withNames] false skips it: the every-team flag needs only whether a row is open, never who acknowledged it).
     */
    private suspend fun withAcknowledgements(
        rows: Map<UInt, List<CapacityDeviation>>,
        withNames: Boolean = true,
    ): Map<UInt, List<CapacityDeviation>> {
        val stored = CapacityAcknowledgeService.Acknowledgements.storedOf(rows.filterValues { it.isNotEmpty() }.keys)
        val names = if (withNames) creatorsOf(stored.values.map { it.byUserId }.distinct()) else emptyMap()
        return rows.mapValues { (bindingId, deviations) ->
            deviations.map { row ->
                val ack = stored[bindingId to row.detail.sprintId]
                val stamped = ack?.let {
                    val by = names[it.byUserId]
                    CapacityDeviationAcknowledgement(it.at, by?.name, by?.personId, current = it.fingerprint == row.fingerprint)
                }
                row.copy(acknowledgement = stamped)
            }
        }
    }

    /**
     * The team's item, or null when there is nothing to compare (the connection never mirrored a document) or nothing deviates. A team
     * whose sprint snapshot is incomplete is NOT "nothing deviates": it is kept, with no rows and `sprintsComplete` false (pending).
     */
    private suspend fun itemOf(
        row: FlowTeamBindingWithTeam,
        connection: ConnectionFacts,
        periods: List<CapacityPeriodRow>,
        calendar: WorkingCalendar,
        at: Long,
        actor: CapacityDeviationActor?,
    ): CapacityDeviationItem? {
        val binding = row.binding
        val computed = computeOf(binding, connection.timeZone, connection.wire.teamsAt, periods, calendar, at) ?: return null
        if (computed.deviations.isEmpty() && computed.sprintsComplete) return null
        return CapacityDeviationItem(
            bindingId = binding.id,
            connectionId = binding.connectionId,
            team = CapacityDeviationTeam(binding.teamId, row.teamName),
            flowTeam = CapacityDeviationFlowTeam(binding.flowTeamId, binding.flowTeamName),
            observedAt = computed.observedAt,
            zone = connection.timeZone,
            can = CapacityDeviationCan(acknowledge = actor?.mayAcknowledge(binding.teamId) == true),
            sprintsComplete = computed.sprintsComplete,
            deviations = computed.deviations,
        )
    }

    /**
     * ONE binding's deviation rows as the view computes them, for the acknowledge's write (it recomputes the row it is told about INSIDE
     * its locked transaction, so a figure that moved since the client read the view is a `409`). Nests into the caller's transaction like
     * the view's helper reads. Null when there is nothing to compare: the connection is gone, or has never mirrored a document. The
     * connection's `enabled` flag and status do not matter here (a DISABLED connection's rows are listed and acknowledgeable). A null
     * [calendar] loads the public-holiday dictionary (a suspend read cannot be a default value).
     */
    internal suspend fun computeBindingInTransaction(
        binding: FlowTeamBindingRow,
        calendar: WorkingCalendar? = null,
        at: Long = now(),
    ): BindingCapacityFacts? {
        val registry = FlowConnectionService.Connections
        val connection = registry.select(registry.timeZone, registry.teamsAt)
            .where { (registry.id eq binding.connectionId) and registry.active() }.toList().singleOrNull() ?: return null
        val periods = capacity.importRowsOfTeams(listOf(binding.teamId))[binding.teamId].orEmpty()
        val working = calendar ?: loadWorkingCalendar()
        val mirrored = mirror.teamSprintsOf(binding.connectionId, binding.flowTeamId)
        val computed = computeFrom(
            mirrored, connection[registry.timeZone], connection[registry.teamsAt], periods, working, at,
        ) ?: return null
        return BindingCapacityFacts(computed.deviations, mirrored)
    }

    /**
     * [computeBindingInTransaction] for many [rows] in three statements (the connections' zones, the teams' periods, the mirrored teams
     * with their sprints), for a writer that holds a lock meanwhile. A binding with nothing to compare has no entry.
     */
    internal suspend fun computeBindingsInTransaction(
        rows: List<FlowTeamBindingRow>,
        calendar: WorkingCalendar,
        at: Long = now(),
    ): Map<UInt, BindingCapacityFacts> {
        if (rows.isEmpty()) return emptyMap()
        val registry = FlowConnectionService.Connections
        val connections = registry.select(registry.id, registry.timeZone, registry.teamsAt)
            .where { (registry.id inList rows.map { it.connectionId }.distinct()) and registry.active() }
            .toList().associateBy { it[registry.id].value }
        val periods = capacity.importRowsOfTeams(rows.map { it.teamId }.distinct())
        val teams = mirror.teamsSprintsOf(rows.map { it.connectionId to it.flowTeamId })
        return rows.mapNotNull { binding ->
            val connection = connections[binding.connectionId] ?: return@mapNotNull null
            val mirrored = teams[binding.connectionId to binding.flowTeamId]
            val computed = computeFrom(
                mirrored, connection[registry.timeZone], connection[registry.teamsAt], periods[binding.teamId].orEmpty(), calendar, at,
            ) ?: return@mapNotNull null
            binding.id to BindingCapacityFacts(computed.deviations, mirrored)
        }.toMap()
    }

    /** The rows of [binding] and when the mirror last saw its Flow team; null = nothing to compare (no document was ever mirrored). */
    private suspend fun computeOf(
        binding: FlowTeamBindingRow,
        timeZone: String,
        teamsAt: Long?,
        periods: List<CapacityPeriodRow>,
        calendar: WorkingCalendar,
        at: Long,
    ): Computed? = computeFrom(mirror.teamSprintsOf(binding.connectionId, binding.flowTeamId), timeZone, teamsAt, periods, calendar, at)

    /**
     * [computeOf]'s arithmetic over a [team] the caller already read (null = absent from the mirror), the ONE function the single-team
     * and the every-team paths share, so the two cannot word a team differently. An incomplete present team returns a known empty result:
     * no sprint row is safe to publish or acknowledge, while callers can still distinguish it from a gone team by [Computed.observedAt].
     */
    private fun computeFrom(
        team: FlowMirrorTeamSprints?,
        timeZone: String,
        teamsAt: Long?,
        periods: List<CapacityPeriodRow>,
        calendar: WorkingCalendar,
        at: Long,
    ): Computed? {
        if (team == null && teamsAt == null) return null
        val deviations = if (team == null) {
            CapacityDeviationKernels.deviations(CapacityPlan(emptyList(), emptyList()), periods, calendar, gone = true)
        } else if (!team.sprintsComplete) {
            // A partial list can change a carried sprint's effectiveFrom and divisor when an earlier overlapping sprint was omitted.
            // It is therefore unavailable evidence, not merely a shorter list: publish and acknowledge no possibly false rows.
            emptyList()
        } else {
            val zone = zoneOrUtc(timeZone)
            val plan = CapacityImportKernels.plan(
                sprints = team.sprints,
                zone = zone,
                calendar = calendar,
                today = Instant.ofEpochMilli(at).atZone(zone).toLocalDate(),
                existingPeriods = periods,
                from = null,
                includeClosed = false,
            )
            CapacityDeviationKernels.deviations(plan, periods, calendar, gone = false)
        }
        return Computed(deviations, team?.observedAt, team?.sprintsComplete != false)
    }

    /** The ACTIVE connections (or the one asked for) by name then id with their derived status; only the columns the status needs. */
    private suspend fun connectionsOf(connectionId: UInt?): List<ConnectionFacts> {
        val registry = FlowConnectionService.Connections
        val rows = registry.select(
            registry.id, registry.name, registry.enabled, registry.timeZone, registry.pollIntervalMinutes,
            registry.lastTestOk, registry.teamsAt, registry.updatedAt, registry.lastTestedAt,
        ).where { registry.active() and (connectionId?.let { registry.id eq it } ?: Op.TRUE) }
            .orderBy(registry.name.lowerCase() to SortOrder.ASC, registry.id to SortOrder.ASC)
            .limit(MAX_PANEL_CONNECTIONS).toList()
        val statuses = runs.statusesInTransaction(SyncKind.FLOW, rows.map { it.toConnectorConnection() })
        return rows.zip(statuses) { row, status ->
            ConnectionFacts(
                CapacityDeviationConnection(
                    row[registry.id].value, row[registry.name], row[registry.enabled], status, row[registry.teamsAt],
                ),
                row[registry.timeZone],
            )
        }
    }

    private fun CapacityDeviationItem.narrowedTo(filter: CapacityDeviationFilter): CapacityDeviationItem =
        copy(
            deviations = deviations.filter {
                (filter.severity == null || it.severity == filter.severity) && (filter.kind == null || it.kind == filter.kind)
            },
        )
}

/**
 * A binding's rows with the instant its Flow team was last seen in the mirror (null = gone) and whether its sprint snapshot is complete
 * (false = pending: no row can be judged; a gone team is complete).
 */
private class Computed(val deviations: List<CapacityDeviation>, val observedAt: Long?, val sprintsComplete: Boolean)

/** What a connection row adds to the wire shape: its IANA zone id (the sprint dates' zone), which the wire connection never carries. */
private class ConnectionFacts(val wire: CapacityDeviationConnection, val timeZone: String)

/** A team with an OPEN WARNING first (an acknowledged one asks for nothing), then by team name (lowercase), then binding id. */
private val ITEM_ORDER: Comparator<CapacityDeviationItem> = compareBy<CapacityDeviationItem>(
    { item -> if (item.deviations.any { it.severity == DeviationSeverity.WARNING && it.isOpen }) 0 else 1 },
    { it.team.name.lowercase() },
    { it.bindingId },
)
