package ch.nokillswit

import ch.nokillswit.planning.OutlineEntryDoc
import ch.nokillswit.planning.OutlineNodeDoc
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.OutlineSaveRequest
import ch.nokillswit.planning.StoredOutlineEntry
import ch.nokillswit.planning.StoredOutlineNode
import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.statement.HttpResponse
import java.util.UUID

/** The outline's wire and stored builders (keys are fresh lower-case UUIDs unless one is given) and its raw rows. */
object TestOutlines {
    fun key(): String = UUID.randomUUID().toString()

    fun linked(milestoneId: UInt, name: String? = null, key: String = key()) = OutlineEntryDoc(key, milestoneId = milestoneId, name = name)

    fun fresh(name: String, teamId: UInt? = null, key: String = key()) = OutlineEntryDoc(key, name = name, teamId = teamId)

    /** A node with the leaf fields it is given (a parent passes none). */
    fun node(
        level: Int,
        name: String,
        estimate: Double? = null,
        priority: OutlinePriority? = null,
        entry: OutlineEntryDoc? = null,
        wontDo: Boolean = false,
        key: String = key(),
    ) = OutlineNodeDoc(key, level, name, null, estimate, priority, entry?.key, wontDo)

    fun request(expected: Long, entries: List<OutlineEntryDoc>, nodes: List<OutlineNodeDoc>) = OutlineSaveRequest(expected, entries, nodes)

    /** The stored twins, with the estimate in hundredths, for the pure kernel tests. */
    fun storedEntry(key: String, milestoneId: UInt? = null, name: String? = null, teamId: UInt? = null) =
        StoredOutlineEntry(key, milestoneId, name, teamId)

    fun storedNode(
        level: Int,
        name: String,
        centi: Long? = null,
        priority: OutlinePriority? = null,
        entryKey: String? = null,
        wontDo: Boolean = false,
        key: String = key(),
    ) = StoredOutlineNode(key, level, name, null, centi, priority, entryKey, wontDo.takeIf { it })

    /** One raw `project_outlines` row as (revision, updated_at, updated_by_user_id, node_count, entry_count, format), or null. */
    fun row(projectId: UInt): List<Any?>? = PostgresTestSupport.connect().use { c ->
        c.createStatement().use { st ->
            st.executeQuery(
                "SELECT revision, updated_at, updated_by_user_id, node_count, entry_count, format " +
                    "FROM project_outlines WHERE project_id = $projectId",
            ).use { rs ->
                if (rs.next()) listOf(rs.getLong(1), rs.getLong(2), rs.getObject(3), rs.getInt(4), rs.getInt(5), rs.getShort(6)) else null
            }
        }
    }

    /** The raw stored `document` text of the project's draft. */
    fun document(projectId: UInt): String =
        TestPlan.scalar("SELECT document::text FROM project_outlines WHERE project_id = $projectId") { it.getString(1) }
}

suspend fun HttpClient.getOutline(projectId: UInt): HttpResponse = get("/api/v1/projects/$projectId/outline")

suspend fun HttpClient.putOutline(projectId: UInt, request: OutlineSaveRequest): HttpResponse =
    putJson("/api/v1/projects/$projectId/outline", request)
