package ch.nokillswit

import ch.nokillswit.planning.OUTLINE_NOT_READY_PROBLEM
import ch.nokillswit.planning.OutlineBlockerKind
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.ProjectOutline
import ch.nokillswit.planning.STALE_OUTLINE_PREVIEW_PROBLEM
import ch.nokillswit.planning.STALE_REVISION_PROBLEM
import ch.nokillswit.plugins.ProblemDetail
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.delete
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The order and the refusals of `POST /projects/{id}/outline/apply`: 404 before 403 before 400, the guard again under the plan lock
 * (an owner removed, a project deleted while the request is held), and the three 409s (`stale-revision`, `stale-outline-preview`,
 * `outline-not-ready`). Every refusal writes nothing: no plan revision, no version, no milestone, the draft as it was.
 */
class OutlineApplyGuardsTest {
    private val hash = "0".repeat(64)

    private suspend fun HttpClient.rawApply(projectId: UInt, json: String): HttpResponse =
        post("/api/v1/projects/$projectId/outline/apply") {
            contentType(ContentType.Application.Json)
            setBody(json)
        }

    private suspend fun HttpResponse.assertProblem(status: HttpStatusCode, type: String) {
        assertEquals(status, this.status)
        assertEquals(type, body<ProblemDetail>().type)
    }

    /** Asserts a refused apply left the plan alone: the revision, the versions, the draft and the milestones. */
    private class Untouched(private val projectId: UInt) {
        private val plan = TestPlan.revision()
        private val draft = TestOutlines.row(projectId)
        private val names = TestOutlines.milestoneNames(projectId)

        fun assertHolds() {
            assertEquals(plan, TestPlan.revision(), "a refusal moves no plan revision")
            assertEquals(0, TestOutlines.versionCount(projectId))
            assertEquals(draft, TestOutlines.row(projectId))
            assertEquals(names, TestOutlines.milestoneNames(projectId))
        }
    }

    @Test
    fun `404 before 403 before 400, and the ancestors of the chain may apply`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oag", teams = true)
        val t = w.requireTeams()
        val entry = TestOutlines.fresh("New", t.teamId)
        val draft = w.projectOwner.client.saveOutline(w.projectId, listOf(entry), listOf(TestOutlines.node(1, "Leaf", 1.0, entry = entry)))
        val untouched = Untouched(w.projectId)

        assertEquals(HttpStatusCode.NotFound, w.stranger.client.rawApply(999_999u, "not json").status, "404 outranks everything")
        for ((label, who) in w.outsiders) {
            assertEquals(HttpStatusCode.Forbidden, who.client.applyOutline(w.projectId, draft).status, label)
            assertEquals(HttpStatusCode.Forbidden, who.client.rawApply(w.projectId, "{").status, "$label: 403 before the body")
        }
        val owner = w.projectOwner.client
        for (body in listOf(
            "{", """{"expectedRevision":-1,"previewHash":"$hash"}""", """{"expectedRevision":1,"previewHash":"short"}""",
            """{"expectedRevision":1,"previewHash":"${hash.uppercase().replace('0', 'A')}"}""", """{"expectedRevision":1}""",
        )) {
            assertEquals(HttpStatusCode.BadRequest, owner.rawApply(w.projectId, body).status, body)
        }
        untouched.assertHolds()
        assertTrue(w.streamOwner.client.getOutline(w.projectId).body<ProjectOutline>().can.apply)
        assertEquals(HttpStatusCode.OK, w.streamOwner.client.applyOutline(w.projectId, draft).status, "an ancestor owner applies")
    }

    @Test
    fun `the three conflicts each write nothing`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oac", teams = true)
        val t = w.requireTeams()
        val owner = w.projectOwner.client
        val design = TestPlan.milestone(w.projectId, t.teamId, "Design", 5.0)
        val entry = TestOutlines.linked(design)
        val ready = owner.saveOutline(w.projectId, listOf(entry), listOf(TestOutlines.node(1, "Leaf", 2.0, entry = entry)))
        val untouched = Untouched(w.projectId)

        // stale-revision, both directions: the draft moved (below) or the client claims one that was never stored (above).
        owner.applyOutline(w.projectId, ready, expected = ready.revision - 1).assertProblem(HttpStatusCode.Conflict, STALE_REVISION_PROBLEM)
        owner.applyOutline(w.projectId, ready, expected = ready.revision + 1).assertProblem(HttpStatusCode.Conflict, STALE_REVISION_PROBLEM)
        // stale-outline-preview: a hash that is not the plan's, and a milestone added after the preview was read.
        owner.applyOutline(w.projectId, ready, hash = hash).assertProblem(HttpStatusCode.Conflict, STALE_OUTLINE_PREVIEW_PROBLEM)
        untouched.assertHolds()
        TestPlan.milestone(w.projectId, t.teamId, "Added later", 1.0)
        val afterAdd = Untouched(w.projectId)
        owner.applyOutline(w.projectId, ready).assertProblem(HttpStatusCode.Conflict, STALE_OUTLINE_PREVIEW_PROBLEM)
        afterAdd.assertHolds()

        // outline-not-ready: an unassigned leaf blocks, whatever hash the client sends (the blocked preview's own is the right one).
        val withOpenLeaf = listOf(TestOutlines.node(1, "Leaf", 2.0, entry = entry), TestOutlines.node(1, "Open"))
        val blocked = owner.saveOutline(w.projectId, listOf(entry), withOpenLeaf)
        assertEquals(listOf(OutlineBlockerKind.LEAF_UNASSIGNED), blocked.preview.blockers.map { it.kind })
        val beforeBlocked = Untouched(w.projectId)
        owner.applyOutline(w.projectId, blocked).assertProblem(HttpStatusCode.Conflict, OUTLINE_NOT_READY_PROBLEM)
        beforeBlocked.assertHolds()
    }

    @Test
    fun `a project never saved has nothing to apply`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oan", teams = true)
        TestPlan.milestone(w.projectId, w.requireTeams().teamId, "Design", 5.0)
        val owner = w.projectOwner.client
        val none = owner.getOutline(w.projectId).body<ProjectOutline>()
        assertEquals(0L, none.revision)
        assertEquals(listOf(OutlineBlockerKind.OUTLINE_EMPTY), none.preview.blockers.map { it.kind })
        val untouched = Untouched(w.projectId)
        owner.applyOutline(w.projectId, none).assertProblem(HttpStatusCode.Conflict, OUTLINE_NOT_READY_PROBLEM)
        owner.applyOutline(w.projectId, none, expected = 3).assertProblem(HttpStatusCode.Conflict, STALE_REVISION_PROBLEM)
        untouched.assertHolds()
        assertEquals("Design", TestOutlines.milestoneNames(w.projectId).single())
    }

    @Test
    fun `a deleted linked milestone blocks the apply and nothing deletes or recreates it`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oad", teams = true)
        val design = TestPlan.milestone(w.projectId, w.requireTeams().teamId, "Design", 5.0)
        val entry = TestOutlines.linked(design)
        val owner = w.projectOwner.client
        owner.saveOutline(w.projectId, listOf(entry), listOf(TestOutlines.node(1, "Leaf", 2.0, OutlinePriority.COULD, entry)))
        assertEquals(HttpStatusCode.NoContent, w.admin.client.delete("/api/v1/milestones/$design").status)
        val gone = owner.getOutline(w.projectId).body<ProjectOutline>()
        assertEquals(listOf(OutlineBlockerKind.ENTRY_MILESTONE_GONE), gone.preview.blockers.map { it.kind })
        val untouched = Untouched(w.projectId)
        owner.applyOutline(w.projectId, gone).assertProblem(HttpStatusCode.Conflict, OUTLINE_NOT_READY_PROBLEM)
        untouched.assertHolds()
    }

    @Test
    fun `the guard and the plan are judged again under the plan lock`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oah", teams = true)
        val t = w.requireTeams()
        val owner = w.projectOwner.client
        val design = TestPlan.milestone(w.projectId, t.teamId, "Design", 5.0)
        val linked = TestOutlines.linked(design)
        val fresh = TestOutlines.fresh("Fresh", t.teamId)
        val draft = owner.saveOutline(
            w.projectId, listOf(linked, fresh),
            listOf(TestOutlines.node(1, "One", 2.0, entry = linked), TestOutlines.node(1, "Two", 1.0, entry = fresh)),
        )
        val untouched = Untouched(w.projectId)

        val demoted = requestHeldAtPlanLock({ owner.applyOutline(w.projectId, draft) }) { raw ->
            raw.exec("UPDATE projects SET owner_person_id = ? WHERE id = ?", w.stranger.personId!!.toInt(), w.projectId.toInt())
        }
        assertEquals(HttpStatusCode.Forbidden, demoted.status, "an owner removed while the request waited")
        untouched.assertHolds()

        val renamed = requestHeldAtPlanLock({ w.admin.client.applyOutline(w.projectId, draft) }) { raw ->
            raw.exec("UPDATE milestones SET name = 'Renamed meanwhile' WHERE id = ?", design.toInt())
        }
        renamed.assertProblem(HttpStatusCode.Conflict, STALE_OUTLINE_PREVIEW_PROBLEM)
        assertEquals(0, TestOutlines.versionCount(w.projectId))

        val teamGone = requestHeldAtPlanLock({ w.admin.client.applyOutline(w.projectId, draft) }) { raw ->
            raw.exec("UPDATE teams SET marked_as_deleted = true WHERE id = ?", t.teamId.toInt())
        }
        teamGone.assertProblem(HttpStatusCode.Conflict, STALE_OUTLINE_PREVIEW_PROBLEM)
        assertEquals(0, TestOutlines.versionCount(w.projectId))

        val projectGone = requestHeldAtPlanLock({ w.admin.client.applyOutline(w.projectId, draft) }) { raw ->
            raw.exec("UPDATE projects SET marked_as_deleted = true WHERE id = ?", w.projectId.toInt())
        }
        assertEquals(HttpStatusCode.NotFound, projectGone.status, "a project deleted while the request waited")
        assertEquals(0, TestOutlines.versionCount(w.projectId))
    }
}
