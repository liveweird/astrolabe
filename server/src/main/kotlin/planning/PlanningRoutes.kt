package ch.nokillswit.planning

import ch.nokillswit.authz.CallerPrincipal
import ch.nokillswit.authz.NotFoundException
import ch.nokillswit.authz.OwnerChain
import ch.nokillswit.authz.isAdmin
import ch.nokillswit.authz.orNotFound
import ch.nokillswit.authz.requireAncestorOwnerOrAdmin
import ch.nokillswit.authz.requireOwnerOrAdmin
import ch.nokillswit.authz.requireTargetWindowEditorOrAdmin
import ch.nokillswit.authz.requireTeamManagerOfAllOrAdmin
import ch.nokillswit.authz.requireTeamManagerOrAdmin
import ch.nokillswit.people.PersonService
import ch.nokillswit.people.PersonServiceKey
import ch.nokillswit.teams.TeamGuard
import ch.nokillswit.teams.TeamService
import ch.nokillswit.teams.TeamServiceKey
import ch.nokillswit.users.Permission
import ch.nokillswit.users.UserService
import ch.nokillswit.users.UserServiceKey
import io.ktor.server.application.*
import io.ktor.server.auth.authenticate
import io.ktor.server.routing.routing

/**
 * The planning REST surface (`/api/v1/work-streams`, `/programs`, `/projects`, `/milestones`, `/views/plan`, `/views/project/{id}`,
 * `/views/roadmap`, `/views/programs`, `/views/team/{id}`, `/views/baseline/{id}`, `/roadmap/ranking`, since V15 `/dependencies` with
 * `POST /projects/{id}/dependencies`, since V17 `PUT /teams/{id}/milestone-order` and since v0.8.0
 * `POST /teams/{id}/milestone-schedules` and `POST /teams/{id}/schedule-proposal`, since 1.8 the plan-scoped `/schedule-proposals`),
 * registered by this ONE
 * module function and split per entity (`WorkStreamRoutes.kt`, `ProgramRoutes.kt`, `ProjectRoutes.kt`, `MilestoneRoutes.kt`,
 * `DependencyRoutes.kt`, `PlanViewRoutes.kt`, `RoadmapRoutes.kt`, `TeamOrderRoutes.kt`, since V34 `PlanOrderRoutes.kt` (`PUT
 * /work-stream-order` and `PUT /work-streams/{id}/program-order`), `TeamScheduleRoutes.kt`,
 * `CrossTeamScheduleRoutes.kt`, since 1.26 `SavedProposalRoutes.kt` (`/saved-schedule-proposals`, not plan state), since V38
 * `OutlineRoutes.kt` (`/projects/{id}/outline`, the draft: not plan state), `OutlineApplyRoutes.kt` (its apply, a plan write) and
 * `OutlineVersionRoutes.kt` (the frozen versions, read-only), and since V19
 * `PublicHolidayRoutes.kt` - the ADMIN registry `/public-holidays`, guard-before-read, whose writes are plan writes, and since V20
 * `BaselineRoutes.kt` - the registry `/baselines`, written by ADMIN or a `ROADMAP_EDITOR`, guard-before-read like the ranking) — the first
 * deliberate exception to the one-routes-file template (`conventions.md`): twelve resources with different guards would blow the
 * 400-line file cap. Every node route is READ-BEFORE-GUARD (chain -> 404, guard -> 403, body -> 400, validate -> 400, write;
 * `authorization.md`): plan ids are sequential and every signed-in user reads the whole plan anyway, so existence is no secret.
 * The guard before the body is for ORDERING only: a request can be held open after it (a slow body), so the write RE-GUARDS under
 * the plan lock ([PlanRouteDeps.ownerGuard]/[PlanRouteDeps.windowGuard]) against a re-read chain, person link and grant. The ranking
 * PUT is the exception to read-before-guard: it addresses no node, so it is guard-before-read (`RoadmapRoutes.kt`).
 */
fun Application.configurePlanningRoutes() {
    val deps = PlanRouteDeps(
        people = attributes[PersonServiceKey],
        users = attributes[UserServiceKey],
        teams = attributes[TeamServiceKey],
        roadmap = attributes[RoadmapServiceKey],
        structure = PlanStructureServices(
            workStreams = attributes[WorkStreamServiceKey],
            programs = attributes[ProgramServiceKey],
            projects = attributes[ProjectServiceKey],
            milestones = attributes[MilestoneServiceKey],
            dependencies = attributes[DependencyServiceKey],
        ),
        views = PlanViewServices(
            plan = attributes[PlanViewServiceKey],
            project = attributes[ProjectViewServiceKey],
            team = attributes[TeamViewServiceKey],
            roadmap = attributes[RoadmapViewServiceKey],
            programs = attributes[ProgramsViewServiceKey],
            baseline = attributes[BaselineViewServiceKey],
            home = attributes[HomeViewServiceKey],
            teamLoad = attributes[TeamLoadViewServiceKey],
            dependencyList = attributes[DependencyListViewServiceKey],
        ),
        scheduling = PlanSchedulingServices(
            teamOrder = attributes[TeamOrderServiceKey],
            teamSchedule = attributes[TeamScheduleServiceKey],
            proposal = attributes[ScheduleProposalServiceKey],
            crossTeam = attributes[CrossTeamProposalServiceKey],
        ),
    )
    // Not in PlanRouteDeps: the registries, the plan order and the outlines, each read by ONE route file (the baselines', the saved
    // proposals', the plan order's and the outlines' routes take the deps for the caller's flags and guards).
    val holidays = attributes[PublicHolidayServiceKey]
    val baselines = attributes[BaselineServiceKey]
    val savedProposals = attributes[SavedProposalServiceKey]
    val planOrder = attributes[PlanOrderServiceKey]
    val outlines = attributes[OutlineServiceKey]
    val outlineVersions = attributes[OutlineVersionServiceKey]
    routing {
        authenticate {
            workStreamRoutes(deps)
            programRoutes(deps)
            projectRoutes(deps)
            milestoneRoutes(deps)
            dependencyRoutes(deps)
            planViewRoutes(deps)
            roadmapRoutes(deps)
            teamOrderRoutes(deps)
            planOrderRoutes(deps, planOrder)
            teamScheduleRoutes(deps)
            crossTeamScheduleRoutes(deps)
            publicHolidayRoutes(holidays)
            baselineRoutes(deps, baselines)
            savedProposalRoutes(deps, savedProposals)
            outlineRoutes(deps, outlines)
            outlineApplyRoutes(deps, outlines)
            outlineVersionRoutes(outlineVersions)
        }
    }
}

/** The entity services of the plan hierarchy (`PlanRouteDeps.structure`): one per level, work stream down to dependency. */
internal class PlanStructureServices(
    val workStreams: WorkStreamService,
    val programs: ProgramService,
    val projects: ProjectService,
    val milestones: MilestoneService,
    val dependencies: DependencyService,
)

/**
 * The read-only view services (`PlanRouteDeps.views`): the plan, project, team, roadmap, programs, baseline, home, team-load and
 * dependency-list documents.
 */
internal class PlanViewServices(
    val plan: PlanViewService,
    val project: ProjectViewService,
    val team: TeamViewService,
    val roadmap: RoadmapViewService,
    val programs: ProgramsViewService,
    val baseline: BaselineViewService,
    val home: HomeViewService,
    val teamLoad: TeamLoadViewService,
    val dependencyList: DependencyListViewService,
)

/** The team-scheduling services (`PlanRouteDeps.scheduling`): the team order, the batch accept, the proposal and the cross-team run. */
internal class PlanSchedulingServices(
    val teamOrder: TeamOrderService,
    val teamSchedule: TeamScheduleService,
    val proposal: ScheduleProposalService,
    val crossTeam: CrossTeamProposalService,
)

/**
 * Everything the planning routes share, in coherent groups ([structure], [views], [scheduling]) beside the services the guards and
 * the per-request caller resolution read ([people], [users], [teams]) and the ranking ([roadmap]), plus that resolution itself. Seven
 * constructor parameters, well under detekt's 12-parameter ceiling: a new service joins its group rather than the constructor. The two
 * registries (public holidays, baselines) stay out: one route file each reads them.
 */
internal class PlanRouteDeps(
    val people: PersonService,
    val users: UserService,
    val teams: TeamService,
    val roadmap: RoadmapService,
    val structure: PlanStructureServices,
    val views: PlanViewServices,
    val scheduling: PlanSchedulingServices,
) {
    /** `UserService.hasPermission` as the guards' injected lookup (a database read per request, never a token claim). */
    val hasPermission: suspend (userId: UInt, permission: Permission) -> Boolean = users::hasPermission

    /** The caller's ACTIVE person, or null — not looked up for an ADMIN, who needs no ownership. */
    suspend fun callerPersonId(caller: CallerPrincipal): UInt? =
        if (caller.isAdmin()) null else people.activePersonIdOf(caller.userId)

    /**
     * The read-before-guard preamble of a node route: a missing [chain] is the 404 for [resource], then the caller must own the
     * node or anything above it (or be ADMIN) — a 403 otherwise.
     */
    suspend fun requireOwner(caller: CallerPrincipal, chain: OwnerChain?, resource: String) {
        val resolved = chain.orNotFound(resource)
        requireOwnerOrAdmin(caller, callerPersonId(caller), resolved)
    }

    /**
     * The SOURCE half of a move, read-before-guard: a missing [chain] is the 404 for [resource], then the caller must be ADMIN or own
     * something ABOVE the node ([requireAncestorOwnerOrAdmin]) — the node's own owner is not enough. Returns the caller's person (null
     * for an ADMIN or a person-less login) for [requireMoveTarget], so it is resolved once.
     */
    suspend fun requireMoveSource(caller: CallerPrincipal, chain: OwnerChain?, resource: String): UInt? {
        val resolved = chain.orNotFound(resource)
        val person = callerPersonId(caller)
        requireAncestorOwnerOrAdmin(caller, person, resolved)
        return person
    }

    /**
     * The TARGET half of a move, after [requireMoveSource] and the body: a missing [chain] is a 400 on the body field
     * ("Unknown or deleted [kind] ids: [id]"), then the caller ([person], as [requireMoveSource] resolved it) must own the target chain
     * too (or be ADMIN) — the same rule as creating a child there.
     */
    fun requireMoveTarget(caller: CallerPrincipal, person: UInt?, chain: OwnerChain?, kind: String, id: UInt) {
        requireOwnerOrAdmin(caller, person, chain ?: unknownMoveTarget(kind, id))
    }

    /** The two guards a move re-runs inside the plan lock ([MoveGuards]), sharing one `FOR SHARE` lookup of the caller's person. */
    fun moveGuards(caller: CallerPrincipal): MoveGuards {
        var resolved = false
        var person: UInt? = null
        val lockedPerson: suspend () -> UInt? = {
            if (!resolved) {
                person = lockedCallerPersonId(caller)
                resolved = true
            }
            person
        }
        return MoveGuards(
            source = { chain -> requireAncestorOwnerOrAdmin(caller, lockedPerson(), chain) },
            target = { chain -> requireOwnerOrAdmin(caller, lockedPerson(), chain) },
        )
    }

    /**
     * The guard the services re-run INSIDE the plan lock (see [PlanGuard]): the same `requireOwnerOrAdmin`, against the chain re-read
     * there and the caller's person re-resolved `FOR SHARE` in the same transaction. ADMIN short-circuits without a lookup.
     */
    fun ownerGuard(caller: CallerPrincipal): PlanGuard = { chain ->
        requireOwnerOrAdmin(caller, lockedCallerPersonId(caller), chain)
    }

    /** [ownerGuard] for the target window: also re-reads the `ROADMAP_EDITOR` grant in the same transaction. */
    fun windowGuard(caller: CallerPrincipal): PlanGuard = { chain ->
        requireTargetWindowEditorOrAdmin(caller, lockedCallerPersonId(caller), chain, hasPermission)
    }

    /**
     * The read-before-guard preamble of the schedule write: a missing [chain] is the 404, then the caller must be ADMIN or the ACTIVE
     * manager of the milestone's STORED team (`requireTeamManagerOrAdmin`, asked of the database per request). The project's owner is
     * deliberately NOT enough. Returns the resolved chain.
     */
    suspend fun requireManager(caller: CallerPrincipal, chain: MilestoneChain?): MilestoneChain {
        val resolved = chain.orNotFound("Milestone")
        requireTeamManagerOrAdmin(caller, resolved.teamId, teams::isActiveManager)
        return resolved
    }

    /**
     * The guard the schedule write re-runs INSIDE the plan lock (see [ScheduleGuard]): the same `requireTeamManagerOrAdmin`, against the
     * team of the chain re-read there, with the manager lookup locking the team and the manager's person `FOR SHARE`
     * ([TeamService.lockedIsActiveManager]). ADMIN short-circuits without a lookup.
     */
    fun managerGuard(caller: CallerPrincipal): ScheduleGuard = { chain ->
        requireTeamManagerOrAdmin(caller, chain.teamId, teams::lockedIsActiveManager)
    }

    /**
     * The read-before-guard preamble of a team-scoped write (the team order): a missing or deleted team is the 404, then the caller must
     * be ADMIN or the ACTIVE manager of THAT team (`requireTeamManagerOrAdmin`, asked of the database per request).
     */
    suspend fun requireTeamManager(caller: CallerPrincipal, teamId: UInt) {
        if (!teams.exists(teamId)) throw NotFoundException("Team not found")
        requireTeamManagerOrAdmin(caller, teamId, teams::isActiveManager)
    }

    /**
     * The read-before-guard half every body-listed team SET shares: every id must name an ACTIVE team else a `404` for EVERY caller (it
     * names the missing ids: ids are sequential and no secret). [teamIds] are already shape-validated (`validateTeamIds`).
     */
    suspend fun requireActiveTeams(teamIds: List<UInt>) {
        val active = teams.activeNamesAmong(teamIds).keys
        val missing = teamIds.filter { it !in active }
        if (missing.isNotEmpty()) throw NotFoundException("Team not found: ${missing.joinToString(", ")}")
    }

    /**
     * The read-before-guard preamble of a write whose team SET is in the body (the cross-team save and accept): [requireActiveTeams]
     * over [teamIds] (the 404 outranks the 403 whatever the caller manages), then the caller must be ADMIN or the ACTIVE manager of
     * EVERY team of [managed] (`requireTeamManagerOfAllOrAdmin`, one `activeManagedTeamIds` query) else a `403`. [managed] is the
     * whole set, except for the accept, which guards only the teams it writes.
     */
    suspend fun requireTeamManagers(caller: CallerPrincipal, teamIds: List<UInt>, managed: List<UInt> = teamIds) {
        requireActiveTeams(teamIds)
        requireTeamManagerOfAllOrAdmin(caller, managed, teams::activeManagedTeamIds)
    }

    /**
     * The guard the team-order write re-runs INSIDE the plan lock (see [TeamGuard]): the same `requireTeamManagerOrAdmin` against the
     * team, with the manager lookup locking the team and the manager's person `FOR SHARE` ([TeamService.lockedIsActiveManager]).
     */
    fun teamManagerGuard(caller: CallerPrincipal): TeamGuard = { teamId ->
        requireTeamManagerOrAdmin(caller, teamId, teams::lockedIsActiveManager)
    }

    private suspend fun lockedCallerPersonId(caller: CallerPrincipal): UInt? =
        if (caller.isAdmin()) null else people.lockedActivePersonIdOf(caller.userId)

    /**
     * The views' actor: the ADMIN flag, the caller's person and (for a non-admin) the roadmap-editor grant, each resolved once per
     * request. The teams the caller manages are looked up only when [withManagedTeams] (the project view's `can.schedule` flags);
     * the other views never read them, so they stay an empty set there.
     */
    suspend fun actor(caller: CallerPrincipal, withManagedTeams: Boolean = false): PlanActor {
        val admin = caller.isAdmin()
        return PlanActor(
            isAdmin = admin,
            personId = callerPersonId(caller),
            roadmapEditor = !admin && hasPermission(caller.userId, Permission.ROADMAP_EDITOR),
            managedTeamIds = if (admin || !withManagedTeams) emptySet() else teams.activeManagedTeamIds(caller.userId),
        )
    }
}
