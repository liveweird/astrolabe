package ch.nokillswit

import ch.nokillswit.planning.OutlineApplyRequest
import ch.nokillswit.planning.OutlineEntryDoc
import ch.nokillswit.planning.OutlineNodeDoc
import ch.nokillswit.planning.ProjectOutline
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.statement.HttpResponse
import io.ktor.http.HttpStatusCode
import kotlin.test.assertEquals

/** Saves [entries] and [nodes] as the project's draft (read at its current revision) and reads the outline back with its verdict. */
suspend fun HttpClient.saveOutline(projectId: UInt, entries: List<OutlineEntryDoc>, nodes: List<OutlineNodeDoc>): ProjectOutline {
    val current = getOutline(projectId).body<ProjectOutline>()
    assertEquals(HttpStatusCode.OK, putOutline(projectId, TestOutlines.request(current.revision, entries, nodes)).status)
    return getOutline(projectId).body()
}

/** The apply of what [outline] says: its revision and the hash of its preview (each overridable to build a refusal). */
suspend fun HttpClient.applyOutline(
    projectId: UInt,
    outline: ProjectOutline,
    hash: String = outline.preview.hash,
    expected: Long = outline.revision,
): HttpResponse = postJson("/api/v1/projects/$projectId/outline/apply", OutlineApplyRequest(expected, hash))

suspend fun HttpClient.getOutlineVersions(projectId: UInt, query: String = ""): HttpResponse =
    get("/api/v1/projects/$projectId/outline/versions$query")

suspend fun HttpClient.getOutlineVersion(id: UInt): HttpResponse = get("/api/v1/outline-versions/$id")

suspend fun HttpClient.getOutlineChanges(id: UInt): HttpResponse = get("/api/v1/outline-versions/$id/changes")

/** A milestone as stored, one text line: name, estimate, dates, pin, schedule revision, team, pool, deleted flag, description. */
fun TestOutlines.milestoneRow(id: UInt): String = TestPlan.scalar(
    "SELECT concat_ws('|', name, estimate_md::text, coalesce(start_date::text, '-'), coalesce(end_date::text, '-'), pinned::text, " +
        "schedule_revision::text, team_id::text, coalesce(pool_id::text, '-'), marked_as_deleted::text, coalesce(description, '-')) " +
        "FROM milestones WHERE id = $id",
) { it.getString(1) }

/** The number of `outline_versions` rows of [projectId]. */
fun TestOutlines.versionCount(projectId: UInt): Int =
    TestPlan.scalar("SELECT count(*) FROM outline_versions WHERE project_id = $projectId") { it.getInt(1) }

/** The project's active milestone names, sorted: what an apply must leave unchanged when it refuses. */
fun TestOutlines.milestoneNames(projectId: UInt): List<String> = PostgresTestSupport.connect().use { c ->
    c.createStatement().use { st ->
        st.executeQuery("SELECT name FROM milestones WHERE project_id = $projectId AND NOT marked_as_deleted ORDER BY name").use { rs ->
            buildList { while (rs.next()) add(rs.getString(1)) }
        }
    }
}
