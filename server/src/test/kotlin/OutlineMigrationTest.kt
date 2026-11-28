package ch.nokillswit

import kotlinx.coroutines.runBlocking
import java.sql.SQLException
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/**
 * V38 at the database: the frozen versions refuse UPDATE, DELETE and TRUNCATE, the unique number per project, the document and the
 * applied pair are CHECKed. Version rows can never be removed, so every row this test writes stays in the fork's throwaway container.
 */
class OutlineMigrationTest {
    private val emptyDocument = """{"entries":[],"nodes":[]}"""

    /** A throwaway project under a throwaway stream and program, through the services (no application needed). */
    private suspend fun project(prefix: String): UInt {
        val owner = TestPeople.seed(planName(prefix))
        return TestPlan.project(TestPlan.program(TestPlan.workStream(owner), owner), owner)
    }

    private fun exec(sql: String): Int = PostgresTestSupport.connect().use { c -> c.createStatement().use { it.executeUpdate(sql) } }

    private fun insertVersion(projectId: UInt, number: Int,
        document: String = emptyDocument): Int = PostgresTestSupport.connect().use { c ->
        c.createStatement().use { st ->
            st.executeQuery(
                "INSERT INTO outline_versions (project_id, number, outline_revision, plan_revision, format, document, node_count, " +
                    "leaf_count, entry_count, created_count, updated_count, total_md, wont_do_md, created_by_user_id, created_at) " +
                    "VALUES ($projectId, $number, 1, 5, 1, '$document'::jsonb, 0, 0, 0, 0, 0, 0, 0, NULL, 1) RETURNING id",
            ).use { rs ->
                rs.next()
                rs.getInt(1)
            }
        }
    }

    private fun insertDraft(projectId: UInt, appliedRevision: String, appliedVersion: String): Int = exec(
        "INSERT INTO project_outlines (project_id, revision, applied_revision, applied_version_id, format, document, node_count, " +
            "entry_count, created_at, updated_at, updated_by_user_id) " +
            "VALUES ($projectId, 2, $appliedRevision, $appliedVersion, 1, '$emptyDocument'::jsonb, 0, 0, 1, 1, NULL)",
    )

    @Test
    fun `a version is frozen at the database - UPDATE, DELETE and TRUNCATE are refused and its number is unique per project`() =
        runBlocking {
            PostgresTestSupport.ensureMigrated()
            val w = project("olm-frozen")
            val other = project("olm-frozen2")
            val id = insertVersion(w, 1)
            for ((sql, what) in listOf(
                "UPDATE outline_versions SET total_md = 99 WHERE id = $id" to "UPDATE on outline_versions",
                "DELETE FROM outline_versions WHERE id = $id" to "DELETE on outline_versions",
                // The FK of the draft stops a plain TRUNCATE before any trigger; CASCADE reaches the trigger.
                "TRUNCATE outline_versions CASCADE" to "TRUNCATE on outline_versions",
            )) {
                val failure = assertFailsWith<SQLException>(sql) { exec(sql) }
                assertContains(failure.message.orEmpty(), "outline versions are frozen", message = sql)
                assertContains(failure.message.orEmpty(), what, message = sql)
            }
            assertEquals(0.0, TestPlan.scalar("SELECT total_md FROM outline_versions WHERE id = $id") { it.getDouble(1) },
                "nothing changed")

            assertFailsWith<SQLException>("the same number twice in one project") { insertVersion(w, 1) }
            insertVersion(w, 2)
            insertVersion(other, 1)
            Unit
        }

    @Test
    fun `the document is an object, the numbers are positive and the applied pair is both or neither`() = runBlocking {
        PostgresTestSupport.ensureMigrated()
        val w = project("olm-checks")
        assertFailsWith<SQLException>("a document that is no object") { insertVersion(w, 1, document = "[]") }
        assertFailsWith<SQLException>("number 0") { insertVersion(w, 0) }

        assertFailsWith<SQLException>("an applied revision with no version") { insertDraft(w, "1", "NULL") }
        val version = insertVersion(w, 1)
        assertFailsWith<SQLException>("an applied version with no revision") { insertDraft(w, "NULL", "$version") }
        assertEquals(1, insertDraft(w, "1", "$version"))
        assertEquals(version,
            TestPlan.scalar("SELECT applied_version_id FROM project_outlines WHERE project_id = $w") { it.getInt(1) })
        assertFailsWith<SQLException>("a second draft for one project") { insertDraft(w, "NULL", "NULL") }
        // The applied version must be this project's own (composite foreign key).
        val other = project("olm-checks2")
        val foreign = insertVersion(other, 1)
        assertFailsWith<SQLException>("a version of another project") { insertDraft(other, "1", "$version") }
        assertEquals(1, insertDraft(other, "1", "$foreign"))
        Unit
    }
}
