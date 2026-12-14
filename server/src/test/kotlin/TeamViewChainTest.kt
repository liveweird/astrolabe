package ch.nokillswit

import ch.nokillswit.plugins.ProblemDetail
import ch.nokillswit.planning.DependencyType
import ch.nokillswit.planning.EndpointKind
import ch.nokillswit.planning.PlanActor
import ch.nokillswit.planning.ProjectView
import ch.nokillswit.planning.TeamView
import ch.nokillswit.planning.TeamViewService
import ch.nokillswit.planning.UNKNOWN_BASELINE_PROBLEM
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * `GET /views/team/{id}?criticalChain=true` (1.27): the critical chain through the team's milestones as ghost members of other teams.
 * The kernel's vectors are `CriticalChainKernelsTest`'s and the assembly's `TeamCriticalChainTest`'s; here the block is read through
 * the wire: the world is x1 (team X) -> y1 (team X) -> p1 (the viewed team P), with s1 (team X, the sibling of p1: it ends P too and
 * y1 drives it) beside it. 2027-02-01 is a Monday; the weeks are Feb 1-5, 8-12 and 15-19.
 */
class TeamViewChainTest {
    private fun path(teamId: UInt) = "/api/v1/views/team/$teamId"

    private fun chainPath(teamId: UInt) = "${path(teamId)}?criticalChain=true"

    private class Chain(
        val w: PlanWorld, val teamP: UInt, val teamX: UInt, val projectX: UInt, val projectY: UInt,
        val x1: UInt, val y1: UInt, val p1: UInt, val s1: UInt, val xy: UInt, val yp: UInt, val ys: UInt,
    )

    private suspend fun scheduled(project: UInt, team: UInt, name: String, week: Pair<String, String>): UInt =
        TestPlan.milestone(project, team, name).also { TestPlan.schedule(it, week.first, week.second) }

    private val week1 = "2027-02-01" to "2027-02-05"
    private val week2 = "2027-02-08" to "2027-02-12"
    private val week3 = "2027-02-15" to "2027-02-19"

    private suspend fun ApplicationTestBuilder.chain(prefix: String): Chain {
        val w = planWorld(prefix, teams = true)
        val t = w.requireTeams()
        val x = secondProject(w, "$prefix-x")
        val y = secondProject(w, "$prefix-y")
        val x1 = scheduled(x.projectId, t.otherTeamId, "x1", week1)
        val y1 = scheduled(y.projectId, t.otherTeamId, "y1", week2)
        val p1 = scheduled(w.projectId, t.teamId, "p1", week3)
        val s1 = scheduled(w.projectId, t.otherTeamId, "s1", week3)
        return Chain(
            w, t.teamId, t.otherTeamId, x.projectId, y.projectId, x1, y1, p1, s1,
            xy = TestPlan.dependency(milestoneRef(x1), milestoneRef(y1)),
            yp = TestPlan.dependency(milestoneRef(y1), milestoneRef(p1)),
            ys = TestPlan.dependency(milestoneRef(y1), milestoneRef(s1)),
        )
    }

    private suspend fun HttpClient.chainView(teamId: UInt): TeamView = get(chainPath(teamId)).body()

    @Test
    fun `the block lists the members of other teams nearest first, and the links between two of them only`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("tvch1")
        val view = c.w.admin.client.chainView(c.teamP)
        val block = assertNotNull(view.criticalChain)

        assertEquals(listOf(c.y1, c.x1), block.members.map { it.id })
        assertEquals(listOf(1, 2), block.members.map { it.hops })
        assertEquals(listOf(listOf(c.w.projectId), listOf(c.w.projectId)), block.members.map { it.chainOf })
        val y1 = block.members.first()
        assertEquals(EndpointKind.MILESTONE, y1.kind)
        assertEquals(listOf("y1", c.projectY, c.teamX), listOf(y1.name, y1.projectId, y1.teamId))
        assertEquals(c.w.admin.client.get(path(c.teamX)).body<TeamView>().team.name, y1.teamName)
        assertEquals("2027-02-08" to "2027-02-12", y1.startDate to y1.endDate)
        assertFalse(block.truncated)

        // x1 -> y1 touches none of the team's milestones: only the block holds it. y1 -> p1 ends at the team's p1: it is a
        // dependencies[] row with critical true and is not repeated.
        assertEquals(listOf(c.xy), block.links.map { it.id })
        val link = block.links.single()
        assertEquals(milestoneRef(c.x1) to milestoneRef(c.y1), link.predecessor to link.successor)
        assertEquals(DependencyType.FS to 0, link.type to link.lagDays)
        assertEquals(listOf(c.yp), view.dependencies.map { it.id })
        assertTrue(view.dependencies.single().critical)
    }

    @Test
    fun `a sibling branch that p1 does not drive is left out, and so is the link into it`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("tvch2")
        val block = assertNotNull(c.w.admin.client.chainView(c.teamP).criticalChain)
        assertFalse(c.s1 in block.members.map { it.id }, "s1 ends P and y1 drives it, but no zero-slack path leads through p1 to it")
        assertFalse(c.ys in block.links.map { it.id })
        // Team X owns x1, y1 and s1: its chain through y1 reaches P's end by BOTH p1 and s1, and p1 is the one milestone of another team.
        val other = assertNotNull(c.w.admin.client.chainView(c.teamX).criticalChain)
        assertEquals(listOf(c.p1), other.members.map { it.id })
        assertEquals(emptyList(), other.links, "y1 -> p1 has an end among team X's milestones")
    }

    @Test
    fun `the team's own milestones are never members, whatever the chain through them`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("tvch3", teams = true)
        val t = w.requireTeams()
        val x = secondProject(w, "tvch3-x")
        val a1 = scheduled(x.projectId, t.otherTeamId, "a1", week1)
        val p1 = scheduled(w.projectId, t.teamId, "p1", week2)
        val p2 = scheduled(w.projectId, t.teamId, "p2", week3)
        val ap = TestPlan.dependency(milestoneRef(a1), milestoneRef(p1))
        val pp = TestPlan.dependency(milestoneRef(p1), milestoneRef(p2))
        val view = w.admin.client.chainView(t.teamId)
        val block = assertNotNull(view.criticalChain)
        assertEquals(listOf(a1), block.members.map { it.id })
        assertEquals(emptyList(), block.links, "both links have an end among the team's milestones")
        assertEquals(setOf(ap, pp), view.dependencies.map { it.id }.toSet())
        assertTrue(view.dependencies.all { it.critical })
    }

    @Test
    fun `a whole project named by a chain link is a member, and the milestone met only through containment is not`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("tvch4", teams = true)
        val t = w.requireTeams()
        val x = secondProject(w, "tvch4-x")
        val v = secondProject(w, "tvch4-v")
        val x1 = scheduled(x.projectId, t.otherTeamId, "x1", week1)
        val v1 = scheduled(v.projectId, t.otherTeamId, "v1", week2)
        val p1 = scheduled(w.projectId, t.teamId, "p1", week3)
        val intoProject = TestPlan.dependency(milestoneRef(x1), projectRef(v.projectId))
        val outOfProject = TestPlan.dependency(projectRef(v.projectId), milestoneRef(p1))
        val view = w.admin.client.chainView(t.teamId)
        val block = assertNotNull(view.criticalChain)

        assertEquals(listOf(EndpointKind.PROJECT to v.projectId, EndpointKind.MILESTONE to x1), block.members.map { it.kind to it.id })
        assertFalse(v1 in block.members.map { it.id })
        val project = block.members.first()
        assertEquals(listOf(1, 2), block.members.map { it.hops })
        assertEquals(listOf(v.projectId, null, null), listOf(project.projectId, project.teamId, project.teamName))
        assertEquals("2027-02-08" to "2027-02-12", project.startDate to project.endDate, "the project's derived span")
        assertEquals(listOf(intoProject), block.links.map { it.id })
        assertEquals(listOf(outOfProject), view.dependencies.map { it.id })
    }

    @Test
    fun `a member on the chains of two of the team's projects is one row naming both`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("tvch5", teams = true)
        val t = w.requireTeams()
        val b = secondProject(w, "tvch5-b")
        val x = secondProject(w, "tvch5-x")
        val a1 = scheduled(x.projectId, t.otherTeamId, "a1", week1)
        val pa = scheduled(w.projectId, t.teamId, "pa", week2)
        val pb = scheduled(b.projectId, t.teamId, "pb", week2)
        TestPlan.dependency(milestoneRef(a1), milestoneRef(pa))
        TestPlan.dependency(milestoneRef(a1), milestoneRef(pb))
        val block = assertNotNull(w.admin.client.chainView(t.teamId).criticalChain)
        val member = block.members.single()
        assertEquals(listOf(a1, 1), listOf(member.id, member.hops))
        assertEquals(listOf(w.projectId, b.projectId).sorted(), member.chainOf)
        assertEquals(emptyList(), block.links, "each link ends at one of the team's milestones")
    }

    @Test
    fun `a small cap cuts the far end and says so, and the links that lost an end go with it`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("tvch6")
        val admin = PlanActor(isAdmin = true, personId = null, roadmapEditor = false, managedTeamIds = emptySet())
        val one = assertNotNull(TeamViewService(sharedDatabaseForTests(), maxChainMembers = 1).view(c.teamP, admin, criticalChain = true))
        val cutMembers = assertNotNull(one.criticalChain)
        assertEquals(listOf(c.y1), cutMembers.members.map { it.id })
        assertEquals(emptyList(), cutMembers.links, "x1 -> y1 lost x1")
        assertTrue(cutMembers.truncated)
        val noLinks = assertNotNull(TeamViewService(sharedDatabaseForTests(), maxChainLinks = 0).view(c.teamP, admin, criticalChain = true))
        assertEquals(listOf(c.y1, c.x1), noLinks.criticalChain?.members?.map { it.id })
        assertEquals(emptyList(), noLinks.criticalChain?.links)
        assertEquals(true, noLinks.criticalChain?.truncated)
        val plain = assertNotNull(TeamViewService(sharedDatabaseForTests(), maxChainMembers = 1).view(c.teamP, admin))
        assertNull(plain.criticalChain, "no parameter, no block, whatever the caps")
    }

    @Test
    fun `without the parameter the document has no criticalChain key, and with it the document is the same plus that key`() =
        testApplication {
            usePostgresTestcontainer()
            val c = chain("tvch7")
            val client = c.w.admin.client
            val plain = client.get(path(c.teamP)).bodyAsText()
            assertFalse(plain.contains("criticalChain"))
            for (same in listOf("false", "")) {
                val answer = client.get("${path(c.teamP)}?criticalChain=$same").bodyAsText()
                assertEquals(plain, answer, "?criticalChain=$same is the plain document")
            }
            val with = client.rawJson(chainPath(c.teamP)).jsonObject
            assertEquals(client.rawJson(path(c.teamP)), JsonObject(with.filterKeys { it != "criticalChain" }))
            assertTrue("criticalChain" in with)
        }

    @Test
    fun `the block is the same for every caller`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("tvch8")
        val t = c.w.requireTeams()
        val callers = listOf(c.w.admin, c.w.stranger, c.w.personless, c.w.editor, t.manager, t.otherManager, c.w.projectOwner)
        val blocks = callers.map { it.client.rawJson(chainPath(c.teamP)).jsonObject.getValue("criticalChain") }
        assertEquals(1, blocks.distinct().size, "no member of the block depends on who asks")
    }

    @Test
    fun `with a baseline the document holds both blocks, and the chain block does not change`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("tvch9")
        val client = c.w.admin.client
        val baselineId = TestPlan.baseline()
        try {
            val chainOnly = client.rawJson(chainPath(c.teamP))
            val both = client.rawJson("${chainPath(c.teamP)}&baseline=$baselineId")
            assertTrue(both.hasBaselineKey() && "criticalChain" in both.jsonObject)
            assertEquals(chainOnly, both.withoutBaseline(), "the baseline adds its own keys and nothing else")
        } finally {
            TestPlan.deleteBaseline(baselineId)
        }
    }

    @Test
    fun `a team with no milestones answers an empty block`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("tvch10")
        val empty = TestTeams.seed(planName("tvch10-empty"), null)
        val block = assertNotNull(w.admin.client.chainView(empty).criticalChain)
        assertEquals(emptyList(), block.members)
        assertEquals(emptyList(), block.links)
        assertFalse(block.truncated)
    }

    @Test
    fun `the parameter is strict, read before the team's 404 and the baseline, after the 401`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("tvch11")
        val client = c.w.admin.client
        for (bad in listOf("maybe", "1", "TRUE", "yes", "true&criticalChain=true", "true&criticalChain=false")) {
            val response = client.get("${path(c.teamP)}?criticalChain=$bad")
            assertEquals(HttpStatusCode.BadRequest, response.status, "?criticalChain=$bad")
            assertEquals("about:blank", response.body<ProblemDetail>().type, "?criticalChain=$bad is a plain 400")
        }
        val gone = client.get("${path(MISSING_TEAM)}?criticalChain=maybe")
        assertEquals(HttpStatusCode.BadRequest, gone.status, "the parameter before the 404")
        assertEquals(HttpStatusCode.NotFound, client.get("${path(MISSING_TEAM)}?criticalChain=true").status)
        val unknownBaseline = client.get("${chainPath(c.teamP)}&baseline=$MISSING_TEAM")
        assertEquals(HttpStatusCode.BadRequest, unknownBaseline.status)
        assertEquals(UNKNOWN_BASELINE_PROBLEM, unknownBaseline.body<ProblemDetail>().type, "a valid chain parameter, an unknown baseline")
        val both = client.get("${path(c.teamP)}?criticalChain=maybe&baseline=$MISSING_TEAM")
        assertEquals("about:blank", both.body<ProblemDetail>().type, "the malformed chain parameter comes first")
        assertEquals(HttpStatusCode.Unauthorized, jsonClient().get("${path(c.teamP)}?criticalChain=maybe").status)
    }

    private suspend fun HttpClient.projectName(projectId: UInt): String =
        get("/api/v1/views/project/$projectId").body<ProjectView>().project.name

    @Test
    fun `the block names the other projects whose end the team's milestones drive, whether or not the team works in them`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("tvdr1", teams = true)
            val t = w.requireTeams()
            val x = secondProject(w, "tvdr1-x")
            val y = secondProject(w, "tvdr1-y")
            val x1 = scheduled(x.projectId, t.otherTeamId, "x1", week1)
            val y1 = scheduled(y.projectId, t.otherTeamId, "y1", week2)
            val p1 = scheduled(w.projectId, t.teamId, "p1", week3)
            TestPlan.dependency(milestoneRef(x1), milestoneRef(y1))
            TestPlan.dependency(milestoneRef(y1), milestoneRef(p1))
            val client = w.admin.client
            // Team X has no milestone in P: y1 still drives P's end, x1 drives it through y1 and drives Y's end through its link.
            val block = assertNotNull(client.chainView(t.otherTeamId).criticalChain)
            val driven = assertNotNull(block.drivenProjects)
            assertEquals(
                mapOf(w.projectId to listOf(x1, y1), y.projectId to listOf(x1)),
                driven.associate { it.projectId to it.milestoneIds },
            )
            assertEquals(driven.map { it.projectName }.sortedBy { it.lowercase() }, driven.map { it.projectName })
            assertEquals(client.projectName(w.projectId), driven.single { it.projectId == w.projectId }.projectName)
            assertNull(block.drivenTruncated)
            // Team P's p1 ends P and drives nothing beyond it: no driven projects at all.
            val own = assertNotNull(client.chainView(t.teamId).criticalChain)
            assertNull(own.drivenProjects)
            assertNull(own.drivenTruncated)
        }

    @Test
    fun `the keys exist only when there is something to say, in the team view and in the project view`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("tvdr2")
        val client = c.w.admin.client
        val quiet = client.rawJson(chainPath(c.teamP)).jsonObject.getValue("criticalChain").jsonObject
        assertEquals(setOf("members", "links", "truncated"), quiet.keys, "p1 drives only its own project's end")
        val busy = client.rawJson(chainPath(c.teamX)).jsonObject.getValue("criticalChain").jsonObject
        assertEquals(
            setOf("members", "links", "truncated", "drivenProjects"), busy.keys,
            "not cut: no drivenTruncated; team X works on every project it drives, so no drivenChain",
        )
        val project = client.rawJson("/api/v1/views/project/${c.w.projectId}").jsonObject.getValue("criticalChain").jsonObject
        assertEquals(setOf("members", "links", "truncated"), project.keys, "P's own milestones drive nothing beyond P")
        val drives = client.rawJson("/api/v1/views/project/${c.projectX}").jsonObject.getValue("criticalChain").jsonObject
        assertEquals(
            setOf("members", "links", "truncated", "drivenProjects", "drivenChain"), drives.keys,
            "since 2.6.0 the project view has the driven projects, since 2.9.0 the way to their ends",
        )
        assertFalse(client.get(path(c.teamX)).bodyAsText().contains("driven"), "the plain document is unchanged")
    }

    @Test
    fun `the driven projects are the same for every caller`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("tvdr3")
        val t = c.w.requireTeams()
        val callers = listOf(c.w.admin, c.w.stranger, c.w.personless, c.w.editor, t.manager, t.otherManager, c.w.projectOwner)
        val driven = callers.map { it.client.rawJson(chainPath(c.teamX)).jsonObject.getValue("criticalChain").jsonObject["drivenProjects"] }
        assertEquals(1, driven.distinct().size)
        assertNotNull(driven.first())
    }

    @Test
    fun `a small cap cuts the driven list in order and says so, and exactly the cap is no cut`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("tvdr4")
        val admin = PlanActor(isAdmin = true, personId = null, roadmapEditor = false, managedTeamIds = emptySet())
        val db = sharedDatabaseForTests()
        val all = assertNotNull(assertNotNull(TeamViewService(db).view(c.teamX, admin, criticalChain = true)).criticalChain)
        assertEquals(setOf(c.projectY, c.w.projectId), all.drivenProjects?.map { it.projectId }?.toSet())
        val first = all.drivenProjects.orEmpty().first().projectId
        val one = assertNotNull(TeamViewService(db, maxDrivenProjects = 1).view(c.teamX, admin, criticalChain = true)?.criticalChain)
        assertEquals(listOf(first), one.drivenProjects?.map { it.projectId })
        assertEquals(true, one.drivenTruncated)
        assertFalse(one.truncated, "the chain's own flag is its own")
        val exact = assertNotNull(TeamViewService(db, maxDrivenProjects = 2).view(c.teamX, admin, criticalChain = true)?.criticalChain)
        assertEquals(2, exact.drivenProjects?.size)
        assertNull(exact.drivenTruncated)
        val pairs = assertNotNull(TeamViewService(db, maxDrivenPairs = 1).view(c.teamX, admin, criticalChain = true)?.criticalChain)
        assertEquals(1, pairs.drivenProjects?.sumOf { it.milestoneIds.size })
        assertEquals(true, pairs.drivenTruncated)
    }

    /** Team A (the page) has a1 (week 1) in the world's project; team B has y1 (project Y, week 2) and z1 (project Z, week 3). */
    private class Drive(
        val w: PlanWorld, val teamA: UInt, val teamB: UInt, val y: UInt, val z: UInt, val a1: UInt, val y1: UInt, val z1: UInt,
    )

    private suspend fun ApplicationTestBuilder.drive(prefix: String): Drive {
        val w = planWorld(prefix, teams = true)
        val t = w.requireTeams()
        val y = secondProject(w, "$prefix-y").projectId
        val z = secondProject(w, "$prefix-z").projectId
        return Drive(
            w, t.teamId, t.otherTeamId, y, z,
            a1 = scheduled(w.projectId, t.teamId, "a1", week1),
            y1 = scheduled(y, t.otherTeamId, "y1", week2),
            z1 = scheduled(z, t.otherTeamId, "z1", week3),
        )
    }

    @Test
    fun `the way to a driven end - the members between, the link between two of them, the team's own link by id`() = testApplication {
        usePostgresTestcontainer()
        val d = drive("tvdc1")
        val ay = TestPlan.dependency(milestoneRef(d.a1), milestoneRef(d.y1))
        val yz = TestPlan.dependency(milestoneRef(d.y1), milestoneRef(d.z1))
        val view = d.w.admin.client.chainView(d.teamA)
        val block = assertNotNull(view.criticalChain)
        assertEquals(setOf(d.y, d.z), block.drivenProjects?.map { it.projectId }?.toSet())
        val chain = assertNotNull(block.drivenChain)
        assertEquals(listOf(d.y1, d.z1), chain.members.map { it.id })
        assertEquals(listOf(1, 2), chain.members.map { it.hops })
        assertEquals(listOf(listOf(d.y, d.z).sorted(), listOf(d.z)), chain.members.map { it.chainOf })
        assertEquals(listOf("y1", d.teamB), chain.members.first().let { listOf(it.name, it.teamId) })
        assertEquals(listOf(yz), chain.links.map { it.id })
        assertEquals(listOf(ay), chain.dependencyIds, "a1 -> y1 has an end among the team's milestones: a dependencies[] row")
        assertEquals(listOf(ay), view.dependencies.map { it.id })
        assertFalse(chain.truncated)
        assertTrue(block.members.isEmpty(), "the chain block is untouched: nothing feeds the team's own project ends")
    }

    @Test
    fun `a project the team works on is left out of the driven chain, and with nothing else the key is absent`() = testApplication {
        usePostgresTestcontainer()
        val d = drive("tvdc2")
        TestPlan.dependency(milestoneRef(d.a1), milestoneRef(d.y1))
        TestPlan.dependency(milestoneRef(d.y1), milestoneRef(d.z1))
        scheduled(d.z, d.teamA, "a2", week3)
        val block = assertNotNull(d.w.admin.client.chainView(d.teamA).criticalChain)
        assertEquals(setOf(d.y, d.z), block.drivenProjects?.map { it.projectId }?.toSet(), "Z is still a driven project")
        val chain = assertNotNull(block.drivenChain)
        assertEquals(listOf(d.y1), chain.members.map { it.id }, "only the way to Y: Z is the team's own, its path is the chain's")
        assertEquals(listOf(listOf(d.y)), chain.members.map { it.chainOf })
        assertEquals(emptyList(), chain.links)
        // Y too becomes the team's own: nothing is left to draw.
        scheduled(d.y, d.teamA, "a3", week2)
        val none = d.w.admin.client.rawJson(chainPath(d.teamA)).jsonObject.getValue("criticalChain").jsonObject
        assertFalse("drivenChain" in none.keys, "absent, never empty: ${none.keys}")
    }

    @Test
    fun `without the parameter the plain document has no drivenChain, and a baseline leaves the live chain alone`() = testApplication {
        usePostgresTestcontainer()
        val d = drive("tvdc3")
        TestPlan.dependency(milestoneRef(d.a1), milestoneRef(d.y1))
        TestPlan.dependency(milestoneRef(d.y1), milestoneRef(d.z1))
        val client = d.w.admin.client
        assertFalse(client.get(path(d.teamA)).bodyAsText().contains("drivenChain"))
        val baselineId = TestPlan.baseline()
        try {
            val live = client.rawJson(chainPath(d.teamA))
            val both = client.rawJson("${chainPath(d.teamA)}&baseline=$baselineId")
            assertTrue("drivenChain" in both.jsonObject.getValue("criticalChain").jsonObject)
            assertEquals(live, both.withoutBaseline())
        } finally {
            TestPlan.deleteBaseline(baselineId)
        }
    }

    @Test
    fun `the driven chain is the same for every caller`() = testApplication {
        usePostgresTestcontainer()
        val d = drive("tvdc4")
        TestPlan.dependency(milestoneRef(d.a1), milestoneRef(d.y1))
        TestPlan.dependency(milestoneRef(d.y1), milestoneRef(d.z1))
        val t = d.w.requireTeams()
        val callers = listOf(d.w.admin, d.w.stranger, d.w.personless, d.w.editor, t.manager, t.otherManager, d.w.projectOwner)
        val chains = callers.map { it.client.rawJson(chainPath(d.teamA)).jsonObject.getValue("criticalChain").jsonObject["drivenChain"] }
        assertEquals(1, chains.distinct().size)
        assertNotNull(chains.first())
    }

    private companion object {
        /** An id no row of the shared database reaches (the sequences are far below it). */
        const val MISSING_TEAM = 999_999_999u
    }

    @Test
    fun `a project's start driving another end leaves the team view's block alone - the project page says so`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("tvdr3")
        val client = c.w.admin.client
        val r = secondProject(c.w, "tvdr3-r")
        val r1 = scheduled(r.projectId, c.teamX, "r1", week3)
        // P's start (week 3, p1's and s1's) drives r1's start and so R's end; no milestone of P is a seed of that.
        TestPlan.dependency(projectRef(c.w.projectId), milestoneRef(r1), DependencyType.SS)
        val project = client.rawJson("/api/v1/views/project/${c.w.projectId}").jsonObject.getValue("criticalChain").jsonObject
        val row = project.getValue("drivenProjects").jsonArray.single().jsonObject
        assertEquals(r.projectId.toString(), row.getValue("projectId").toString())
        assertEquals("true", row.getValue("drivenByStart").toString())
        for (team in listOf(c.teamP, c.teamX)) {
            val raw = client.get(chainPath(team)).bodyAsText()
            assertFalse(raw.contains("drivenByStart"), "the team page (team $team) is unchanged")
        }
    }
}
