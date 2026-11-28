package ch.nokillswit

import ch.nokillswit.plugins.ProblemDetail
import ch.nokillswit.planning.ProjectCreateRequest
import ch.nokillswit.planning.ProjectService
import ch.nokillswit.planning.MilestonePageResponse
import ch.nokillswit.planning.MilestoneResponse
import ch.nokillswit.planning.PlanView
import ch.nokillswit.planning.ProjectPageResponse
import ch.nokillswit.planning.ProjectResponse
import ch.nokillswit.planning.ProjectView
import ch.nokillswit.planning.RoadmapView
import ch.nokillswit.planning.TeamView
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A project's pool and a milestone's override (`capacity-pools.md` "Project and milestone pools"): the optional `poolId` of the requests
 * (create omitted = the default, project PUT omitted = keep, milestone PUT a full replace), the unknown-pool 400 and 403 before it, one
 * revision bump a write, the `*.pool_changed` audit lines, the effective pool on every document and the view's validator moving.
 * The pool registry is GLOBAL: every test seeds its own pools under unique names and removes them in a `finally`.
 */
class PlanPoolTest {
    private val forbidden = HttpStatusCode.Forbidden

    private suspend fun HttpClient.rawPost(path: String, body: String): HttpResponse = post(path) {
        contentType(ContentType.Application.Json)
        setBody(body)
    }

    private suspend fun HttpClient.rawPut(path: String, body: String): HttpResponse = put(path) {
        contentType(ContentType.Application.Json)
        setBody(body)
    }

    private fun projectBody(owner: UInt, name: String = planName("pj"), pool: String? = null) =
        """{"name":"$name","ownerPersonId":$owner${pool?.let { ""","poolId":$it""" } ?: ""}}"""

    private fun milestoneBody(team: UInt, name: String = planName("ms"), pool: String? = null) =
        """{"name":"$name","teamId":$team,"estimateMd":3.0${pool?.let { ""","poolId":$it""" } ?: ""}}"""

    private suspend fun HttpResponse.detail(): String = body<ProblemDetail>().detail.orEmpty()

    private suspend fun HttpClient.project(id: UInt): ProjectResponse = get("/api/v1/projects/$id").body()

    private suspend fun HttpClient.milestone(id: UInt): MilestoneResponse = get("/api/v1/milestones/$id").body()

    @Test
    fun `a project created without a pool takes the default and with one takes it, on every read`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("pjc")
        val owner = w.projectOwner.personId!!
        val pool = TestPools.seed(TestPools.name("pjc"))
        try {
            val revision = TestPlan.revision()
            val omitted = w.admin.client.rawPost("/api/v1/programs/${w.programId}/projects", projectBody(owner))
            assertEquals(HttpStatusCode.Created, omitted.status)
            val plain = omitted.body<ProjectResponse>()
            assertEquals(TestPools.defaultId(), plain.poolId, "an omitted poolId is the default pool")
            assertEquals(revision + 1, TestPlan.revision(), "one bump")

            val explicitNull = w.programOwner.client.rawPost("/api/v1/programs/${w.programId}/projects", projectBody(owner, pool = "null"))
            assertEquals(HttpStatusCode.Created, explicitNull.status)
            assertEquals(TestPools.defaultId(), explicitNull.body<ProjectResponse>().poolId, "an explicit null is the default too")

            val own = w.admin.client.rawPost("/api/v1/programs/${w.programId}/projects", projectBody(owner, pool = "$pool"))
            assertEquals(HttpStatusCode.Created, own.status)
            val chosen = own.body<ProjectResponse>()
            assertEquals(pool, chosen.poolId)
            assertEquals(chosen, w.stranger.client.project(chosen.id), "the read answers what the create did")

            val listed = w.stranger.client.get("/api/v1/projects?pageSize=100&name=${chosen.name}").body<ProjectPageResponse>()
            assertEquals(pool, listed.items.single { it.id == chosen.id }.poolId)
            val plan = w.stranger.client.get("/api/v1/views/plan").body<PlanView>()
            val inPlan = plan.workStreams.flatMap { it.programs }.flatMap { it.projects }.single { it.id == chosen.id }
            assertEquals(pool, inPlan.poolId)
            val roadmap = w.stranger.client.get("/api/v1/views/roadmap").body<RoadmapView>()
            val onRoadmap = (roadmap.ranked.map { it.project } + roadmap.unranked).single { it.id == chosen.id }
            assertEquals(pool, onRoadmap.poolId)
            assertEquals(pool, w.stranger.client.get("/api/v1/views/project/${chosen.id}").body<ProjectView>().project.poolId)
        } finally {
            TestPools.remove(pool)
        }
    }

    @Test
    fun `a project write naming an unknown or deleted pool is 400 and writes nothing, and a non-owner gets 403 first`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("pjv")
        val owner = w.projectOwner.personId!!
        val gone = TestPools.seed(TestPools.name("pjv"))
        TestPools.remove(gone)
        try {
            val path = "/api/v1/projects/${w.projectId}"
            val before = w.admin.client.project(w.projectId)
            val revision = TestPlan.revision()
            for ((label, pool) in listOf("unknown" to "999999", "deleted" to "$gone")) {
                val create = w.admin.client.rawPost("/api/v1/programs/${w.programId}/projects", projectBody(owner, pool = pool))
                assertEquals(HttpStatusCode.BadRequest, create.status, "create, $label")
                assertEquals("Unknown or deleted pool ids: $pool", create.detail())
                val update = w.admin.client.rawPut(path, projectBody(owner, before.name, pool))
                assertEquals(HttpStatusCode.BadRequest, update.status, "update, $label")
                assertEquals("Unknown or deleted pool ids: $pool", update.detail())
                val details = w.admin.client.rawPut(
                    "$path/details",
                    """{"name":"${before.name}","ownerPersonId":$owner,"targetStart":null,"targetEnd":null,"poolId":$pool}""",
                )
                assertEquals(HttpStatusCode.BadRequest, details.status, "details, $label")
            }
            assertEquals(before, w.admin.client.project(w.projectId), "nothing was written")
            assertEquals(revision, TestPlan.revision(), "a refused write moves no revision")

            for ((label, caller) in w.outsiders) {
                assertEquals(forbidden, caller.client.rawPut(path, projectBody(owner, pool = "999999")).status, "$label: 403 before 400")
                assertEquals(forbidden, caller.client.rawPut(path, "{ not json").status, "$label: a malformed body stays 403")
                assertEquals(
                    forbidden,
                    caller.client.rawPost("/api/v1/programs/${w.programId}/projects", projectBody(owner, pool = "999999")).status,
                    "$label: create",
                )
            }
        } finally {
            TestPools.remove(gone)
        }
    }

    @Test
    fun `a project PUT keeps an omitted pool, changes a named one with one bump and audits project pool_changed per change`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("pju")
            val owner = w.projectOwner.personId!!
            val pool = TestPools.seed(TestPools.name("pju"))
            val path = "/api/v1/projects/${w.projectId}"
            try {
                val general = TestPools.defaultId()
                val name = w.admin.client.project(w.projectId).name
                withAuditCapture { capture ->
                    val revision = TestPlan.revision()
                    assertEquals(HttpStatusCode.NoContent, w.projectOwner.client.rawPut(path, projectBody(owner, name, "$pool")).status)
                    assertEquals(revision + 1, TestPlan.revision(), "one bump")
                    assertEquals(pool, w.admin.client.project(w.projectId).poolId)
                    val change = assertNotNull(
                        capture.awaitEvent { it.message == "project.pool_changed" && it.hasKeyValue("projectId", w.projectId.toLong()) },
                    )
                    assertTrue(change.hasKeyValue("poolFrom", general.toLong()) && change.hasKeyValue("poolTo", pool.toLong()))
                    assertTrue(change.hasKeyValue("byUserId", w.projectOwner.userId.toLong()))

                    // Omitted keeps the pool and audits no pool line; naming the stored pool again is no change either.
                    assertEquals(HttpStatusCode.NoContent, w.projectOwner.client.rawPut(path, projectBody(owner, name)).status)
                    assertEquals(pool, w.admin.client.project(w.projectId).poolId, "an omitted poolId keeps the stored pool")
                    assertEquals(HttpStatusCode.NoContent, w.projectOwner.client.rawPut(path, projectBody(owner, name, "$pool")).status)
                    assertEquals(HttpStatusCode.NoContent, w.projectOwner.client.rawPut(path, projectBody(owner, name, "null")).status)
                    assertEquals(pool, w.admin.client.project(w.projectId).poolId, "an explicit null keeps it too")

                    // The details PUT carries the same member, its own line.
                    val details = """{"name":"$name","ownerPersonId":$owner,"targetStart":null,"targetEnd":null,"poolId":$general}"""
                    assertEquals(HttpStatusCode.NoContent, w.admin.client.rawPut("$path/details", details).status)
                    assertEquals(general, w.admin.client.project(w.projectId).poolId)
                    assertEquals(
                        2,
                        capture.events.count { it.message == "project.pool_changed" && it.hasKeyValue("projectId", w.projectId.toLong()) },
                        "each change its own line, no-ops none",
                    )
                    val back = capture.events.last { it.message == "project.pool_changed" }
                    assertTrue(back.hasKeyValue("poolFrom", pool.toLong()) && back.hasKeyValue("poolTo", general.toLong()))
                }
            } finally {
                TestPools.remove(pool)
            }
        }

    @Test
    fun `a milestone override is optional, kept as given and replaced in full, and the effective pool follows the project`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("msp", teams = true)
            val t = w.requireTeams()
            val owner = w.projectOwner.personId!!
            val pool = TestPools.seed(TestPools.name("msp"))
            val path = "/api/v1/projects/${w.projectId}/milestones"
            try {
                val general = TestPools.defaultId()
                val revision = TestPlan.revision()
                val inherit = w.projectOwner.client.rawPost(path, milestoneBody(t.teamId))
                assertEquals(HttpStatusCode.Created, inherit.status)
                val plain = inherit.body<MilestoneResponse>()
                assertNull(plain.poolId)
                assertEquals(general, plain.effectivePoolId, "no override: the project's pool")
                assertEquals(revision + 1, TestPlan.revision(), "one bump")

                // An override equal to the project's pool is kept as given.
                val same = w.admin.client.rawPost(path, milestoneBody(t.teamId, pool = "$general")).body<MilestoneResponse>()
                assertEquals(general, same.poolId)
                val other = w.admin.client.rawPost(path, milestoneBody(t.teamId, pool = "$pool")).body<MilestoneResponse>()
                assertEquals(pool, other.poolId)
                assertEquals(pool, other.effectivePoolId)
                assertEquals(other, w.stranger.client.milestone(other.id))
                val explicitNull = w.admin.client.rawPost(path, milestoneBody(t.teamId, pool = "null")).body<MilestoneResponse>()
                assertNull(explicitNull.poolId)

                // Moving the project's pool moves the inheriting milestones' effective pool, never an override.
                val move = w.admin.client.rawPut("/api/v1/projects/${w.projectId}", projectBody(owner, pool = "$pool"))
                assertEquals(HttpStatusCode.NoContent, move.status)
                assertEquals(pool, w.stranger.client.milestone(plain.id).effectivePoolId)
                assertNull(w.stranger.client.milestone(plain.id).poolId)
                assertEquals(general, w.stranger.client.milestone(same.id).effectivePoolId, "the override survived the project's change")

                // PUT is a full replace: omitted or null clears the override, a pool sets it, with one bump and one line each.
                withAuditCapture { capture ->
                    val put = "/api/v1/milestones/${other.id}"
                    val before = TestPlan.revision()
                    assertEquals(HttpStatusCode.NoContent, w.projectOwner.client.rawPut(put, milestoneBody(t.teamId, other.name)).status)
                    assertEquals(before + 1, TestPlan.revision(), "one bump")
                    val cleared = w.admin.client.milestone(other.id)
                    assertNull(cleared.poolId, "omitted clears the override")
                    assertEquals(pool, cleared.effectivePoolId, "now the project's pool")
                    val clear = assertNotNull(
                        capture.awaitEvent { it.message == "milestone.pool_changed" && it.hasKeyValue("milestoneId", other.id.toLong()) },
                    )
                    assertTrue(clear.hasKeyValue("poolFrom", pool.toLong()) && clear.hasKeyValue("poolTo", null))
                    assertTrue(clear.hasKeyValue("byUserId", w.projectOwner.userId.toLong()))

                    // Naming the same override as stored, or leaving it null, is no change.
                    assertEquals(HttpStatusCode.NoContent, w.admin.client.rawPut(put, milestoneBody(t.teamId, other.name, "null")).status)
                    val named = milestoneBody(t.teamId, other.name, "$general")
                    assertEquals(HttpStatusCode.NoContent, w.admin.client.rawPut(put, named).status)
                    assertEquals(HttpStatusCode.NoContent, w.admin.client.rawPut(put, named).status)
                    val set = w.admin.client.milestone(other.id)
                    assertEquals(general, set.poolId)
                    assertEquals(general, set.effectivePoolId)
                    assertEquals(
                        2,
                        capture.events.count { it.message == "milestone.pool_changed" && it.hasKeyValue("milestoneId", other.id.toLong()) },
                        "null to General is a change, General to General none",
                    )
                    assertTrue(
                        capture.events.last { it.message == "milestone.pool_changed" }.let {
                            it.hasKeyValue("poolFrom", null) && it.hasKeyValue("poolTo", general.toLong())
                        },
                    )
                }

                val listed = w.stranger.client.get("/api/v1/milestones?pageSize=100&projectId=${w.projectId}").body<MilestonePageResponse>()
                assertEquals(pool, listed.items.single { it.id == plain.id }.effectivePoolId)
                assertNull(listed.items.single { it.id == plain.id }.poolId)
                assertEquals(general, listed.items.single { it.id == same.id }.poolId)
                val view = w.stranger.client.get("/api/v1/views/project/${w.projectId}").body<ProjectView>()
                val rows = (view.scheduled + view.unscheduled).associateBy { it.id }
                assertEquals(pool, rows.getValue(plain.id).effectivePoolId)
                assertNull(rows.getValue(plain.id).poolId)
                assertEquals(general, rows.getValue(same.id).poolId)
                val team = w.stranger.client.get("/api/v1/views/team/${t.teamId}").body<TeamView>()
                val onTeam = (team.scheduled + team.unscheduled).associateBy { it.id }
                assertEquals(pool, onTeam.getValue(plain.id).effectivePoolId)
                assertEquals(general, onTeam.getValue(same.id).effectivePoolId)
                assertEquals(general, onTeam.getValue(same.id).poolId)
            } finally {
                TestPools.remove(pool)
            }
        }

    @Test
    fun `a milestone write naming an unknown or deleted pool is 400 and writes nothing, and a non-owner gets 403 first`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("msv", teams = true)
            val t = w.requireTeams()
            val gone = TestPools.seed(TestPools.name("msv"))
            TestPools.remove(gone)
            try {
                val id = TestPlan.milestone(w.projectId, t.teamId)
                val path = "/api/v1/milestones/$id"
                val before = w.admin.client.milestone(id)
                val revision = TestPlan.revision()
                for ((label, pool) in listOf("unknown" to "999999", "deleted" to "$gone")) {
                    val create = w.admin.client.rawPost("/api/v1/projects/${w.projectId}/milestones", milestoneBody(t.teamId, pool = pool))
                    assertEquals(HttpStatusCode.BadRequest, create.status, "create, $label")
                    assertEquals("Unknown or deleted pool ids: $pool", create.detail())
                    val update = w.admin.client.rawPut(path, milestoneBody(t.teamId, before.name, pool))
                    assertEquals(HttpStatusCode.BadRequest, update.status, "update, $label")
                    assertEquals("Unknown or deleted pool ids: $pool", update.detail())
                }
                assertEquals(before, w.admin.client.milestone(id), "nothing was written")
                assertEquals(revision, TestPlan.revision(), "a refused write moves no revision")
                // The manager of the milestone's team owns nothing on the chain: the owner guard answers first.
                val callers = w.outsiders + ("team manager" to t.manager)
                for ((label, caller) in callers) {
                    assertEquals(forbidden, caller.client.rawPut(path, milestoneBody(t.teamId, pool = "999999")).status, "$label: update")
                    assertEquals(forbidden, caller.client.rawPut(path, "{ not json").status, "$label: a malformed body stays 403")
                    val body = milestoneBody(t.teamId, pool = "999999")
                    val created = caller.client.rawPost("/api/v1/projects/${w.projectId}/milestones", body)
                    assertEquals(forbidden, created.status, "$label: create")
                }
            } finally {
                TestPools.remove(gone)
            }
        }

    @Test
    fun `a pool change is a plan write, so the view's validator moves while a repeat read stays 304`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("pet")
        val owner = w.projectOwner.personId!!
        val pool = TestPools.seed(TestPools.name("pet"))
        try {
            val path = "/api/v1/views/project/${w.projectId}"
            val first = w.stranger.client.get(path)
            val tag = assertNotNull(first.headers[HttpHeaders.ETag])
            val name = w.admin.client.project(w.projectId).name
            assertEquals(HttpStatusCode.NotModified, w.stranger.client.get(path) { header(HttpHeaders.IfNoneMatch, tag) }.status)
            val move = w.admin.client.rawPut("/api/v1/projects/${w.projectId}", projectBody(owner, name, "$pool"))
            assertEquals(HttpStatusCode.NoContent, move.status)
            val after = w.stranger.client.get(path) { header(HttpHeaders.IfNoneMatch, tag) }
            assertEquals(HttpStatusCode.OK, after.status, "the pool is in the document, so the tag moved")
            assertTrue(assertNotNull(after.headers[HttpHeaders.ETag]) != tag)
            assertEquals(pool, after.body<ProjectView>().project.poolId)
        } finally {
            TestPools.remove(pool)
        }
    }

    @Test
    fun `a project create naming a pool whose delete is in flight is refused 400 once the delete commits, never an orphan`() =
        runBlocking<Unit> {
            PostgresTestSupport.ensureMigrated()
            val pool = TestPools.seed()
            val later = TestPools.seed() // a higher id: the delete locks it after `pool`, so holding it parks the delete in flight
            val owner = TestPeople.seed(planName("race-owner"))
            val programId = TestPlan.program(TestPlan.workStream(owner), owner)
            val name = planName("race-pj")
            PostgresTestSupport.connect().use { raw ->
                raw.autoCommit = false
                try {
                    raw.createStatement().use { it.executeQuery("SELECT id FROM capacity_pools WHERE id = $later FOR SHARE").close() }
                    val refusal = coroutineScope {
                        val deleter = async { TestPools.service.delete(pool) }
                        awaitLockWait("capacity_pools")
                        val creating = async {
                            runCatching {
                                ProjectService(sharedDatabaseForTests())
                                    .create(programId, ProjectCreateRequest(name = name, ownerPersonId = owner, poolId = pool)) { }
                            }
                        }
                        awaitLockWait("capacity_pools", 2)
                        assertTrue(!deleter.isCompleted && !creating.isCompleted, "the delete and the create are both held")
                        raw.commit()
                        assertEquals(1, deleter.await(), "the unused pool is deleted")
                        creating.await().exceptionOrNull()
                    }
                    assertTrue(refusal is BadRequestException, "the pool reads deleted once the delete committed: $refusal")
                    assertEquals(
                        0,
                        jbScalar("SELECT count(*) FROM projects WHERE program_id = ? AND NOT marked_as_deleted", programId.toInt()) {
                            it.getInt(1)
                        },
                        "no project was written",
                    )
                } finally {
                    raw.rollback()
                    TestPools.remove(pool)
                    TestPools.remove(later)
                }
            }
        }

    @Test
    fun `a project create parked at the plan lock while its pool is deleted is refused 400, and one on a used pool wins the 409`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("rcp")
            val owner = w.projectOwner.personId!!
            val gone = TestPools.seed()
            val used = TestPools.seed()
            try {
                val create = { pool: UInt ->
                    suspend { w.admin.client.rawPost("/api/v1/programs/${w.programId}/projects", projectBody(owner, pool = "$pool")) }
                }
                val delete = "UPDATE capacity_pools SET marked_as_deleted = TRUE WHERE id = ?"
                val refused = requestHeldAtPlanLock(create(gone)) { it.exec(delete, gone.toInt()) }
                assertEquals(HttpStatusCode.BadRequest, refused.status)
                assertEquals("Unknown or deleted pool ids: $gone", refused.detail())

                // The create commits first: the pool is now used, so its delete is the one refused.
                val created = w.admin.client.rawPost("/api/v1/programs/${w.programId}/projects", projectBody(owner, pool = "$used"))
                assertEquals(HttpStatusCode.Created, created.status)
                val admin = seededClient("rcp-ad", ch.nokillswit.users.UserRole.ADMIN)
                assertEquals(HttpStatusCode.Conflict, admin.delete("/api/v1/capacity-pools/$used").status)
            } finally {
                TestPools.remove(gone)
                TestPools.remove(used)
            }
        }
}
