package ch.nokillswit

import ch.nokillswit.planning.DependencyType
import ch.nokillswit.planning.EndpointKind
import ch.nokillswit.planning.PlanActor
import ch.nokillswit.planning.ProjectView
import ch.nokillswit.planning.ProjectViewService
import ch.nokillswit.planning.TeamView
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * `GET /views/project/{id}`'s `criticalChain` (2.4.0): the whole zero-slack chain toward the project's end, at any distance, as the
 * team view's block shape. The assembly is `TeamCriticalChainTest`'s and `ProjectCriticalChainTest`'s; here the block is read through
 * the wire: x1 (project X) -> y1 (project Y) -> p1 (the viewed project P), with q1 (P's own, alone), z1 (project Z) feeding p1 with
 * slack, and a second, slack-carrying link between x1 and y1. 2027-02-01 is a Monday; the weeks are Feb 1-5, 8-12 and 15-19.
 */
class ProjectViewChainTest {
    private fun path(projectId: UInt) = "/api/v1/views/project/$projectId"

    private class Chain(
        val w: PlanWorld, val projectX: UInt, val projectY: UInt, val projectZ: UInt,
        val x1: UInt, val y1: UInt, val y2: UInt, val p1: UInt, val q1: UInt, val z1: UInt,
        val xy: UInt, val xySlack: UInt, val yp: UInt, val yp2: UInt, val zp: UInt,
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
        val z = secondProject(w, "$prefix-z")
        val x1 = scheduled(x.projectId, t.otherTeamId, "x1", week1)
        val y1 = scheduled(y.projectId, t.otherTeamId, "y1", week2)
        val y2 = scheduled(y.projectId, t.otherTeamId, "y2", week2)
        val p1 = scheduled(w.projectId, t.teamId, "p1", week3)
        val q1 = scheduled(w.projectId, t.teamId, "q1", week1)
        val z1 = scheduled(z.projectId, t.otherTeamId, "z1", week1)
        return Chain(
            w, x.projectId, y.projectId, z.projectId, x1, y1, y2, p1, q1, z1,
            xy = TestPlan.dependency(milestoneRef(x1), milestoneRef(y1)),
            xySlack = TestPlan.dependency(milestoneRef(x1), milestoneRef(y2), DependencyType.SS),
            yp = TestPlan.dependency(milestoneRef(y1), milestoneRef(p1)),
            yp2 = TestPlan.dependency(milestoneRef(y2), milestoneRef(p1)),
            zp = TestPlan.dependency(milestoneRef(z1), milestoneRef(p1)),
        )
    }

    private suspend fun HttpClient.projectView(projectId: UInt, query: String = ""): ProjectView = get("${path(projectId)}$query").body()

    @Test
    fun `the block lists every critical upstream entity at any distance nearest first, and the links between two of them`() =
        testApplication {
            usePostgresTestcontainer()
            val c = chain("pvch1")
            val view = c.w.admin.client.projectView(c.w.projectId)
            val block = view.criticalChain

            assertEquals(listOf(c.y1, c.y2, c.x1), block.members.map { it.id }, "the direct neighbours, then the member two links away")
            assertEquals(listOf(1, 1, 2), block.members.map { it.hops })
            assertEquals(List(3) { listOf(c.w.projectId) }, block.members.map { it.chainOf })
            val y1 = block.members.first()
            val t = c.w.requireTeams()
            assertEquals(EndpointKind.MILESTONE, y1.kind)
            assertEquals(listOf("y1", c.projectY, t.otherTeamId), listOf(y1.name, y1.projectId, y1.teamId))
            val otherTeam = c.w.admin.client.get("/api/v1/views/team/${t.otherTeamId}").body<TeamView>().team
            assertEquals(otherTeam.name, y1.teamName)
            assertEquals("2027-02-08" to "2027-02-12", y1.startDate to y1.endDate)
            assertFalse(block.truncated)

            // x1 -> y1 joins two members: only the block holds it. y1 -> p1 ends at P's own p1: a critical dependencies[] row.
            // x1 -> y2 (SS) joins two members too but has slack: not a critical link.
            assertEquals(listOf(c.xy), block.links.map { it.id })
            val link = block.links.single()
            assertEquals(milestoneRef(c.x1) to milestoneRef(c.y1), link.predecessor to link.successor)
            assertEquals(DependencyType.FS to 0, link.type to link.lagDays)
            assertTrue(view.dependencies.single { it.id == c.yp }.critical)
            assertTrue(view.dependencies.single { it.id == c.yp2 }.critical)
        }

    @Test
    fun `only zero-slack members and links are listed, and the project's own milestones never are`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("pvch2")
        val view = c.w.admin.client.projectView(c.w.projectId)
        val block = view.criticalChain

        val upstream = view.criticalPath.upstream.associateBy { it.id }
        val z1 = upstream.getValue(c.z1)
        assertFalse(z1.critical, "z1 reaches p1 with slack: upstream, not on the chain")
        assertFalse(c.z1 in block.members.map { it.id })
        assertFalse(c.zp in block.links.map { it.id })
        assertFalse(c.xySlack in block.links.map { it.id }, "a link with slack between two members is not a critical link")
        assertEquals(
            view.criticalPath.upstream.filter { it.critical }.map { it.kind to it.id }.toSet(),
            block.members.map { it.kind to it.id }.toSet(),
            "the members are exactly the critical upstream entries",
        )
        assertTrue(block.members.none { it.id == c.p1 || it.id == c.q1 }, "P's own milestones are never members")
        assertTrue(block.members.none { it.projectId == c.w.projectId })
    }

    @Test
    fun `a whole project named by a chain link is a member beside the milestone that ends it`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("pvch3", teams = true)
        val t = w.requireTeams()
        val x = secondProject(w, "pvch3-x")
        val v = secondProject(w, "pvch3-v")
        val x1 = scheduled(x.projectId, t.otherTeamId, "x1", week1)
        val v1 = scheduled(v.projectId, t.otherTeamId, "v1", week2)
        val p1 = scheduled(w.projectId, t.teamId, "p1", week3)
        val intoProject = TestPlan.dependency(milestoneRef(x1), projectRef(v.projectId))
        val outOfProject = TestPlan.dependency(projectRef(v.projectId), milestoneRef(p1))
        val view = w.admin.client.projectView(w.projectId)
        val block = view.criticalChain

        assertEquals(
            setOf(EndpointKind.PROJECT to v.projectId, EndpointKind.MILESTONE to v1, EndpointKind.MILESTONE to x1),
            block.members.map { it.kind to it.id }.toSet(),
            "v1 ends project V, which drives p1: critical upstream like the section's list",
        )
        val project = block.members.single { it.kind == EndpointKind.PROJECT }
        assertEquals(listOf(v.projectId, null, null, 1), listOf(project.projectId, project.teamId, project.teamName, project.hops))
        assertEquals("2027-02-08" to "2027-02-12", project.startDate to project.endDate, "the project's derived span")
        assertEquals(listOf(intoProject), block.links.map { it.id })
        assertEquals(listOf(outOfProject), view.dependencies.map { it.id })
    }

    @Test
    fun `a project with no upstream answers an empty block, present`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("pvch4")
        val raw = c.w.admin.client.rawJson(path(c.projectZ)).jsonObject
        val block = assertNotNull(raw["criticalChain"], "always present")
        assertEquals("""{"members":[],"links":[],"truncated":false}""", block.toString(), "z1 reaches p1 with slack: drives nothing")
        val empty = TestPlan.project(c.w.programId, c.w.projectOwner.personId!!)
        assertEquals(emptyList(), c.w.admin.client.projectView(empty).criticalChain.members, "nothing scheduled")
    }

    @Test
    fun `a small cap cuts the far end and says so, and the links that lost an end go with it`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("pvch5")
        val admin = PlanActor(isAdmin = true, personId = null, roadmapEditor = false, managedTeamIds = emptySet())
        val one = assertNotNull(ProjectViewService(sharedDatabaseForTests(), maxChainMembers = 1).view(c.w.projectId, admin)).criticalChain
        assertEquals(listOf(c.y1), one.members.map { it.id })
        assertEquals(emptyList(), one.links, "x1 -> y1 lost x1")
        assertTrue(one.truncated)
        val noLinks = assertNotNull(
            ProjectViewService(sharedDatabaseForTests(), maxChainLinks = 0).view(c.w.projectId, admin),
        ).criticalChain
        assertEquals(listOf(c.y1, c.y2, c.x1), noLinks.members.map { it.id })
        assertEquals(emptyList(), noLinks.links)
        assertTrue(noLinks.truncated)
    }

    @Test
    fun `the block is the same for every caller`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("pvch6")
        val t = c.w.requireTeams()
        val callers = listOf(c.w.admin, c.w.stranger, c.w.personless, c.w.editor, t.manager, t.otherManager, c.w.projectOwner)
        val blocks = callers.map { it.client.rawJson(path(c.w.projectId)).jsonObject.getValue("criticalChain") }
        assertEquals(1, blocks.distinct().size, "no member of the block depends on who asks")
    }

    @Test
    fun `with a baseline the chain is the live one, and the overlay only adds its own keys`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("pvch7")
        val client = c.w.admin.client
        val baselineId = TestPlan.baseline()
        try {
            val drivenBefore = assertNotNull(client.projectView(c.projectX).criticalChain.drivenProjects)
            assertEquals(
                drivenBefore,
                client.projectView(c.projectX, "?baseline=$baselineId").criticalChain.drivenProjects,
                "?baseline=N does not change drivenProjects",
            )
            val plain = client.rawJson(path(c.w.projectId)).jsonObject.getValue("criticalChain")
            // The chain moves after the baseline: the block follows the live plan, as `criticalPath` does.
            TestPlan.schedule(c.x1, "2027-01-25", "2027-01-29")
            val live = client.rawJson(path(c.w.projectId)).jsonObject.getValue("criticalChain")
            val overlay = client.rawJson("${path(c.w.projectId)}?baseline=$baselineId").jsonObject
            assertEquals(live, overlay.getValue("criticalChain"), "?baseline=N does not change the block")
            assertTrue(overlay.hasBaselineKey(projectView = true))
            assertEquals(
                client.rawJson(path(c.w.projectId)),
                overlay.withoutBaseline(projectView = true),
                "the overlay adds baseline keys and nothing else",
            )
            assertTrue(live.toString() != plain.toString(), "x1's dates are part of the live block")
        } finally {
            TestPlan.deleteBaseline(baselineId)
        }
    }

    private val admin = PlanActor(isAdmin = true, personId = null, roadmapEditor = false, managedTeamIds = emptySet())

    @Test
    fun `the block names the other projects whose end the project's milestones drive, at any distance`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("pvdr1")
        val client = c.w.admin.client
        // X's x1 ends before y1 starts (project Y) and, through y1, before p1 starts (project P, two links away).
        val x = assertNotNull(client.projectView(c.projectX).criticalChain.drivenProjects)
        assertEquals(mapOf(c.projectY to listOf(c.x1), c.w.projectId to listOf(c.x1)), x.associate { it.projectId to it.milestoneIds })
        assertEquals(x.map { client.projectView(it.projectId).project.name }, x.map { it.projectName })
        assertEquals(x.map { it.projectName }.sortedBy { it.lowercase() }, x.map { it.projectName }, "by name")
        // Y's y1 and y2 both reach p1 over zero slack: P only.
        val y = assertNotNull(client.projectView(c.projectY).criticalChain.drivenProjects)
        assertEquals(mapOf(c.w.projectId to listOf(c.y1, c.y2)), y.associate { it.projectId to it.milestoneIds })
        assertNull(client.projectView(c.projectX).criticalChain.drivenTruncated)
    }

    @Test
    fun `a deleted project is no longer listed as driven`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("pvdr3")
        val client = c.w.admin.client
        assertTrue(assertNotNull(client.projectView(c.projectX).criticalChain.drivenProjects).any { it.projectId == c.projectY })
        assertEquals(HttpStatusCode.NoContent, client.delete("/api/v1/projects/${c.projectY}").status)
        val after = client.projectView(c.projectX).criticalChain.drivenProjects.orEmpty()
        assertTrue(after.none { it.projectId == c.projectY }, "the soft-deleted project drops out: $after")
    }

    @Test
    fun `the keys are absent when nothing is driven, and the driven project's own view lists those milestones as critical members`() =
        testApplication {
            usePostgresTestcontainer()
            val c = chain("pvdr2")
            val client = c.w.admin.client
            suspend fun keys(id: UInt) = client.rawJson(path(id)).jsonObject.getValue("criticalChain").jsonObject.keys
            assertEquals(setOf("members", "links", "truncated"), keys(c.w.projectId), "P ends the chain")
            assertEquals(setOf("members", "links", "truncated"), keys(c.projectZ), "z1 reaches p1 with slack")
            assertEquals(setOf("members", "links", "truncated", "drivenProjects", "drivenChain"), keys(c.projectX))
            for (source in listOf(c.projectX, c.projectY)) {
                for (driven in assertNotNull(client.projectView(source).criticalChain.drivenProjects)) {
                    val theirs = client.projectView(driven.projectId)
                    val critical = theirs.criticalPath.upstream.filter { it.critical && it.kind == EndpointKind.MILESTONE }.map { it.id }
                    val members = theirs.criticalChain.members.filter { it.kind == EndpointKind.MILESTONE }.map { it.id }
                    assertTrue(critical.containsAll(driven.milestoneIds), "${driven.projectName} lists ${driven.milestoneIds} as critical")
                    assertTrue(members.containsAll(driven.milestoneIds), "and as chain members")
                }
            }
        }

    @Test
    fun `small caps cut the driven list through the service, and exactly the cap is no cut`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("pvdr3")
        val db = sharedDatabaseForTests()
        val all = assertNotNull(assertNotNull(ProjectViewService(db).view(c.projectX, admin)).criticalChain.drivenProjects)
        assertEquals(2, all.size)
        val one = assertNotNull(ProjectViewService(db, maxDrivenProjects = 1).view(c.projectX, admin)).criticalChain
        assertEquals(listOf(all.first().projectId), one.drivenProjects?.map { it.projectId })
        assertEquals(true, one.drivenTruncated)
        assertFalse(one.truncated, "the chain's own flag is its own")
        val exact = assertNotNull(ProjectViewService(db, maxDrivenProjects = 2).view(c.projectX, admin)).criticalChain
        assertEquals(2, exact.drivenProjects?.size)
        assertNull(exact.drivenTruncated)
        val pairs = assertNotNull(ProjectViewService(db, maxDrivenPairs = 1).view(c.projectX, admin)).criticalChain
        assertEquals(1, pairs.drivenProjects?.sumOf { it.milestoneIds.size })
        assertEquals(true, pairs.drivenTruncated)
    }

    /** V (the world's project) with v1 in week 1 and, in a second project Q, q1 in [week]; returns Q and q1. */
    private suspend fun ApplicationTestBuilder.startWorld(prefix: String, qWeek: Pair<String, String>): Triple<PlanWorld, UInt, UInt> {
        val w = planWorld(prefix, teams = true)
        val t = w.requireTeams()
        val q = secondProject(w, "$prefix-q")
        scheduled(w.projectId, t.teamId, "v1", week1)
        return Triple(w, q.projectId, scheduled(q.projectId, t.otherTeamId, "q1", qWeek))
    }

    private suspend fun assertStartDrives(w: PlanWorld, q: UInt) {
        val mine = w.admin.client.projectView(w.projectId).criticalChain.drivenProjects
        assertEquals(1, mine?.size, "Q, driven by V's start alone: $mine")
        val row = assertNotNull(mine).single()
        assertEquals(q, row.projectId)
        assertEquals(emptyList(), row.milestoneIds, "no milestone of V is a seed")
        assertEquals(true, row.drivenByStart)
        val theirs = w.admin.client.projectView(q)
        assertTrue(
            theirs.criticalChain.members.any { it.kind == EndpointKind.PROJECT && it.id == w.projectId },
            "Q's own page lists project V as critical upstream, the mirror of the row",
        )
        assertNull(theirs.criticalChain.drivenProjects, "Q drives nothing")
        val raw = w.admin.client.rawJson(path(w.projectId)).jsonObject.getValue("criticalChain").jsonObject
        assertEquals(
            setOf("projectId", "projectName", "milestoneIds", "drivenByStart"),
            raw.getValue("drivenProjects").jsonArray.single().jsonObject.keys,
        )
    }

    @Test
    fun `a project-level start-to-start link out of the project names the driven project, by its start`() = testApplication {
        usePostgresTestcontainer()
        val (w, q, q1) = startWorld("pvdr4", week1)
        // V's start drives q1's start and so Q's end, but the project's start is no milestone's start.
        TestPlan.dependency(projectRef(w.projectId), milestoneRef(q1), DependencyType.SS)
        assertStartDrives(w, q)
    }

    @Test
    fun `a project-level start-to-finish link with a lag names the driven project, by its start`() = testApplication {
        usePostgresTestcontainer()
        val (w, q, q1) = startWorld("pvdr5", week2)
        // S(V) = k, E(q1) = k + 10: lag 10 is met exactly.
        TestPlan.dependency(projectRef(w.projectId), milestoneRef(q1), DependencyType.SF, lag = 10)
        assertStartDrives(w, q)
    }

    @Test
    fun `a start with a day of slack drives nothing, and the same project driven both ways is one row with both`() = testApplication {
        usePostgresTestcontainer()
        val (w, q, q1) = startWorld("pvdr6", "2027-02-02" to "2027-02-05")
        TestPlan.dependency(projectRef(w.projectId), milestoneRef(q1), DependencyType.SS)
        assertNull(w.admin.client.projectView(w.projectId).criticalChain.drivenProjects, "q1 starts a working day after V")
        TestPlan.schedule(q1, week1.first, week1.second)
        assertEquals(listOf(q), w.admin.client.projectView(w.projectId).criticalChain.drivenProjects?.map { it.projectId })
        // q2 follows q1 back to back and ends Q (the start now reaches Q's end through it); v1 (V's milestone) drives q2 as well.
        val v1 = w.admin.client.projectView(w.projectId).scheduled.single().id
        val q2 = scheduled(q, w.requireTeams().otherTeamId, "q2", week2)
        TestPlan.dependency(milestoneRef(q1), milestoneRef(q2))
        TestPlan.dependency(milestoneRef(v1), milestoneRef(q2))
        val both = assertNotNull(w.admin.client.projectView(w.projectId).criticalChain.drivenProjects).single()
        assertEquals(listOf(v1), both.milestoneIds)
        assertEquals(true, both.drivenByStart)
    }

    @Test
    fun `small caps count the start as one pair and keep it first`() = testApplication {
        usePostgresTestcontainer()
        val (w, q, q1) = startWorld("pvdr7", week1)
        TestPlan.dependency(projectRef(w.projectId), milestoneRef(q1), DependencyType.SS)
        val v1 = w.admin.client.projectView(w.projectId).scheduled.single().id
        val q2 = scheduled(q, w.requireTeams().otherTeamId, "q2", week2)
        TestPlan.dependency(milestoneRef(q1), milestoneRef(q2))
        TestPlan.dependency(milestoneRef(v1), milestoneRef(q2))
        val db = sharedDatabaseForTests()
        val all = assertNotNull(ProjectViewService(db).view(w.projectId, admin)).criticalChain
        assertEquals(listOf(listOf(v1)), all.drivenProjects?.map { it.milestoneIds })
        assertEquals(listOf(true), all.drivenProjects?.map { it.drivenByStart })
        assertNull(all.drivenTruncated)
        val exact = assertNotNull(ProjectViewService(db, maxDrivenPairs = 2).view(w.projectId, admin)).criticalChain
        assertEquals(all.drivenProjects, exact.drivenProjects, "two pairs, exactly the cap")
        assertNull(exact.drivenTruncated)
        val one = assertNotNull(ProjectViewService(db, maxDrivenPairs = 1).view(w.projectId, admin)).criticalChain
        assertEquals(listOf(emptyList()), one.drivenProjects?.map { it.milestoneIds }, "the start took the one pair")
        assertEquals(listOf(true), one.drivenProjects?.map { it.drivenByStart })
        assertEquals(true, one.drivenTruncated)
    }

    @Test
    fun `the way from X's milestone to the ends it drives - the entities between, the links between two of them, the own link by id`() =
        testApplication {
            usePostgresTestcontainer()
            val c = chain("pvdc1")
            val client = c.w.admin.client
            val block = client.projectView(c.projectX).criticalChain
            assertEquals(setOf(c.projectY, c.w.projectId), block.drivenProjects?.map { it.projectId }?.toSet())
            val way = assertNotNull(block.drivenChain)
            // x1 -> y1 -> p1 (P's end); y2 (x1 -SS-> y2 has slack) and z1 (feeds p1, not driven by x1) are not on it.
            assertEquals(listOf(c.y1, c.p1), way.members.map { it.id })
            assertEquals(listOf(1, 2), way.members.map { it.hops })
            assertEquals(listOf(listOf(c.projectY, c.w.projectId).sorted(), listOf(c.w.projectId)), way.members.map { it.chainOf })
            assertEquals(listOf(c.yp), way.links.map { it.id })
            assertEquals(listOf(c.xy), way.dependencyIds, "x1 -> y1 has an end in X itself")
            assertFalse(way.truncated)
            // The chain block is untouched by the way.
            assertTrue(block.members.isEmpty())
        }

    @Test
    fun `a project that drives nothing has no drivenChain, and a baseline leaves the live one alone`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("pvdc2")
        val client = c.w.admin.client
        assertNull(client.projectView(c.w.projectId).criticalChain.drivenChain)
        val baselineId = TestPlan.baseline()
        try {
            val live = client.rawJson(path(c.projectX)).jsonObject.getValue("criticalChain")
            val with = client.rawJson("${path(c.projectX)}?baseline=$baselineId").jsonObject.getValue("criticalChain")
            assertEquals(live, with, "the block, the way included, is live")
            assertTrue("drivenChain" in with.jsonObject)
        } finally {
            TestPlan.deleteBaseline(baselineId)
        }
    }

    @Test
    fun `the project's own start is a driver - the way starts at the first link out of the project`() = testApplication {
        usePostgresTestcontainer()
        val (w, q, q1) = startWorld("pvdc3", week1)
        // V's start drives q1's start; q1 -> q2 (week 2) ends Q.
        val q2 = scheduled(q, w.requireTeams().otherTeamId, "q2", week2)
        val link = TestPlan.dependency(projectRef(w.projectId), milestoneRef(q1), DependencyType.SS)
        val next = TestPlan.dependency(milestoneRef(q1), milestoneRef(q2))
        val block = w.admin.client.projectView(w.projectId).criticalChain
        assertEquals(true, block.drivenProjects?.single()?.drivenByStart)
        val way = assertNotNull(block.drivenChain)
        assertEquals(listOf(q1, q2), way.members.map { it.id })
        assertEquals(listOf(1, 2), way.members.map { it.hops })
        assertEquals(listOf(next), way.links.map { it.id })
        assertEquals(listOf(link), way.dependencyIds, "a link out of the project itself is one of its dependencies")
    }

    @Test
    fun `small caps cut the way on its own and say so, whatever the chain block says`() = testApplication {
        usePostgresTestcontainer()
        val c = chain("pvdc4")
        val db = sharedDatabaseForTests()
        val members = assertNotNull(ProjectViewService(db, maxChainMembers = 1).view(c.projectX, admin)).criticalChain
        assertEquals(listOf(c.y1), members.drivenChain?.members?.map { it.id })
        assertEquals(emptyList(), members.drivenChain?.links, "y1 -> p1 lost p1")
        assertEquals(true, members.drivenChain?.truncated)
        assertEquals(listOf(c.xy), members.drivenChain?.dependencyIds, "an own link whose other end is listed stays")
        val links = assertNotNull(ProjectViewService(db, maxChainLinks = 0).view(c.projectX, admin)).criticalChain
        assertEquals(listOf(c.y1, c.p1), links.drivenChain?.members?.map { it.id })
        assertEquals(emptyList(), links.drivenChain?.links)
        assertEquals(true, links.drivenChain?.truncated)
        val exact = assertNotNull(ProjectViewService(db, maxChainMembers = 2, maxChainLinks = 1).view(c.projectX, admin)).criticalChain
        assertEquals(false, exact.drivenChain?.truncated, "exactly the caps is no cut")
    }
}
