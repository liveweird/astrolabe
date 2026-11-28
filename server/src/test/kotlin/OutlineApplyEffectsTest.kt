package ch.nokillswit

import ch.nokillswit.jira.JiraLevel
import ch.nokillswit.planning.DeviationKind
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.STALE_SCOPE_PROBLEM
import ch.nokillswit.planning.ScheduleProposal
import ch.nokillswit.planning.ScheduleProposalRequest
import ch.nokillswit.planning.TeamScheduleBatchItem
import ch.nokillswit.planning.TeamScheduleBatchRequest
import ch.nokillswit.plugins.ProblemDetail
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.statement.HttpResponse
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * What an apply does to the rest of the plan: a team's proposal made before it is refused once with `stale-scope` and no
 * `schedule_revision` moves, and a Jira-bound milestone keeps its binding and reads `RENAMED` on the deviations view. (The team order
 * left as it was is `OutlineApplyTest`'s.)
 */
class OutlineApplyEffectsTest {
    private val asOf = "2027-01-31"

    private suspend fun HttpClient.proposal(teamId: UInt): ScheduleProposal =
        postJson("/api/v1/teams/$teamId/schedule-proposal", ScheduleProposalRequest(asOf)).body()

    private suspend fun HttpClient.accept(teamId: UInt, proposal: ScheduleProposal): HttpResponse = postJson(
        "/api/v1/teams/$teamId/milestone-schedules",
        TeamScheduleBatchRequest(
            proposal.revision, proposal.moves.map { TeamScheduleBatchItem(it.milestoneId, it.to.start, it.to.end) }, proposal.scopeHash,
        ),
    )

    @Test
    fun `a proposal made before an apply is refused once with stale-scope, a fresh one is accepted`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oae", teams = true)
        val t = w.requireTeams()
        TestPlan.capacityPeriod(t.teamId, "2027-01-04", 10.0)
        val a = TestPlan.milestone(w.projectId, t.teamId, "eff-a", 2.0)
        val b = TestPlan.milestone(w.projectId, t.teamId, "eff-b", 2.0)
        val manager = t.manager.client
        val proposal = manager.proposal(t.teamId)
        assertTrue(proposal.moves.size >= 2)

        val linked = TestOutlines.linked(a)
        val fresh = TestOutlines.fresh("eff-new", t.teamId)
        val draft = w.projectOwner.client.saveOutline(
            w.projectId, listOf(linked, fresh),
            listOf(TestOutlines.node(1, "One", 3.0, OutlinePriority.MUST, linked), TestOutlines.node(1, "Two", 1.0, entry = fresh)),
        )
        fun scheduleRevisions() = TestPlan.scalar(
            "SELECT string_agg(schedule_revision::text, ',' ORDER BY id) FROM milestones WHERE id IN ($a, $b)",
        ) { it.getString(1) }
        val scheduleRevisionsBefore = scheduleRevisions()
        assertEquals(HttpStatusCode.OK, w.projectOwner.client.applyOutline(w.projectId, draft).status)
        assertEquals(
            scheduleRevisionsBefore,
            scheduleRevisions(),
            "an apply moves no schedule_revision, so no drag is staled",
        )

        val refused = manager.accept(t.teamId, proposal)
        assertEquals(HttpStatusCode.Conflict, refused.status)
        assertEquals(STALE_SCOPE_PROBLEM, refused.body<ProblemDetail>().type)
        for (id in listOf(a, b)) {
            assertEquals("-", TestOutlines.milestoneRow(id).split('|')[2], "nothing of the refused batch was written")
        }

        val fresher = manager.proposal(t.teamId)
        assertTrue(fresher.moves.any { it.name == "eff-new" }, "the new milestone is movable in the next proposal")
        assertEquals(HttpStatusCode.OK, manager.accept(t.teamId, fresher).status)
    }

    @Test
    fun `a bound milestone keeps its binding when the outline renames it and reads RENAMED`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oaj", teams = true)
        val t = w.requireTeams()
        val name = planName("bound")
        val bound = TestPlan.milestone(w.projectId, t.teamId, name, 3.0)
        TestPlan.schedule(bound, "2044-02-01", "2044-02-04")
        val connection = w.admin.client.dvConnection()
        val observed = DvObs(name, 1, start = "2044-02-01", end = "2044-02-04")
        val binding = dvBind(connection, JiraLevel.MILESTONE, bound, "9101", "ABC-9101", observed)
        suspend fun kinds() = w.admin.client.dvView("connectionId=$connection&all=true").byBinding()[binding]?.kindSet()
        assertEquals(emptySet(), kinds(), "aligned before the apply")

        val entry = TestOutlines.linked(bound, name = "$name renamed")
        val draft = w.projectOwner.client.saveOutline(w.projectId, listOf(entry), listOf(TestOutlines.node(1, "All", 3.0, entry = entry)))
        assertEquals(HttpStatusCode.OK, w.projectOwner.client.applyOutline(w.projectId, draft).status)

        assertEquals(setOf(DeviationKind.RENAMED), kinds())
        assertEquals(bound, TestPlan.scalar("SELECT milestone_id FROM jira_bindings WHERE id = $binding") { it.getInt(1) }.toUInt())
        assertEquals("$name renamed", TestOutlines.milestoneRow(bound).substringBefore('|'))
    }
}
