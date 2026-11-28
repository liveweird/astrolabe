package ch.nokillswit

import org.flywaydb.core.Flyway
import java.sql.Connection
import java.sql.SQLException
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

/**
 * V36's data rewrite and V37's additive columns (`capacity-pools.md` "Storage") on a database that holds V35-era data: the shared
 * container migrates an EMPTY database, so this builds a scratch one (the `TeamColourMigrationTest` pattern), migrates it to V35, seeds
 * active AND soft-deleted teams, projects, milestones and capacity periods plus a baseline with its frozen rows, applies the rest and
 * reads back what the migration predicted:
 *
 * - one pool, "General", active and the default; every project (deleted ones too) on it; every capacity period (deleted ones too) split
 *   `{"<General's id>": 100}`; every milestone NULL (it inherits); the baseline's frozen rows untouched, the new columns NULL;
 * - the three SQL functions, also under the EMPTY search_path a pg_restore runs with; the CHECK, the NOT NULLs, the foreign keys and the
 *   two partial unique indexes; the defaults that keep a build without the columns inserting.
 */
class CapacityPoolMigrationTest {
    private fun flyway(database: String, target: String?): Flyway = Flyway.configure()
        .dataSource(PostgresTestSupport.jdbcUrlFor(database), PostgresTestSupport.user, PostgresTestSupport.password)
        .locations("classpath:db/migration")
        .apply { if (target != null) target(target) }
        .load()

    private fun Connection.scalarInt(sql: String, vararg params: Any): Int = prepareStatement(sql).use { st ->
        params.forEachIndexed { i, p -> st.setObject(i + 1, p) }
        st.executeQuery().use { rs ->
            rs.next()
            rs.getInt(1)
        }
    }

    private fun Connection.scalarText(sql: String, vararg params: Any): String? = prepareStatement(sql).use { st ->
        params.forEachIndexed { i, p -> st.setObject(i + 1, p) }
        st.executeQuery().use { rs ->
            rs.next()
            rs.getString(1)
        }
    }

    private fun Connection.column(sql: String): List<String?> = createStatement().use { st ->
        st.executeQuery(sql).use { rs -> buildList { while (rs.next()) add(rs.getString(1)) } }
    }

    private fun Connection.exec(sql: String) = createStatement().use { it.execute(sql) }

    private fun Connection.insertReturningId(sql: String): Int = createStatement().use { st ->
        st.executeQuery("$sql RETURNING id").use { rs ->
            rs.next()
            rs.getInt(1)
        }
    }

    private fun sqlState(block: () -> Unit): String? = assertFailsWith<SQLException> { block() }.sqlState

    /** The V35 world: ids of what was seeded, each flagged active or deleted. */
    private class World(
        val projects: Map<Int, Boolean>,
        val milestones: Map<Int, Boolean>,
        val periods: Map<Int, Boolean>,
        val baselineId: Int,
    )

    private fun Connection.seedV35(): World {
        val person = insertReturningId("INSERT INTO people (\"name\", created_at, updated_at) VALUES ('Owner', 1, 1)")
        val stream = insertReturningId(
            "INSERT INTO work_streams (\"name\", owner_person_id, start_date, created_at, updated_at) " +
                "VALUES ('WS', $person, '2026-01-01', 1, 1)",
        )
        val program = insertReturningId(
            "INSERT INTO programs (work_stream_id, \"name\", owner_person_id, created_at, updated_at) " +
                "VALUES ($stream, 'PG', $person, 1, 1)",
        )
        fun project(name: String, deleted: Boolean) = insertReturningId(
            "INSERT INTO projects (program_id, \"name\", owner_person_id, created_at, updated_at, marked_as_deleted) " +
                "VALUES ($program, '$name', $person, 1, 1, $deleted)",
        )
        val activeProject = project("Active", deleted = false)
        val deletedProject = project("Deleted", deleted = true)
        fun team(name: String, deleted: Boolean) = insertReturningId(
            "INSERT INTO teams (\"name\", created_at, updated_at, marked_as_deleted) VALUES ('$name', 1, 1, $deleted)",
        )
        val activeTeam = team("Active team", deleted = false)
        val deletedTeam = team("Deleted team", deleted = true)
        fun milestone(project: Int, team: Int, name: String, deleted: Boolean) = insertReturningId(
            "INSERT INTO milestones (project_id, team_id, \"name\", estimate_md, schedule_revision, created_at, updated_at, " +
                "marked_as_deleted) VALUES ($project, $team, '$name', 3, 0, 1, 1, $deleted)",
        )
        val activeMilestone = milestone(activeProject, activeTeam, "M1", deleted = false)
        val deletedMilestone = milestone(deletedProject, deletedTeam, "M2", deleted = true)
        fun period(team: Int, from: String, deleted: Boolean) = insertReturningId(
            "INSERT INTO team_capacity_periods (team_id, effective_from, md_per_week, created_at, updated_at, marked_as_deleted) " +
                "VALUES ($team, '$from', 10, 1, 1, $deleted)",
        )
        val periods = mapOf(
            period(activeTeam, "2026-01-05", deleted = false) to true,
            period(activeTeam, "2026-03-02", deleted = true) to false, // a deleted period of an active team
            period(deletedTeam, "2026-01-05", deleted = true) to false, // a team's delete cascaded to it
        )
        val baseline = insertReturningId(
            "INSERT INTO baselines (\"name\", plan_revision, milestone_count, project_count, dependency_count, " +
                "capacity_period_count, created_at, updated_at) VALUES ('Frozen', 0, 1, 1, 0, 1, 1, 1)",
        )
        exec(
            "INSERT INTO baseline_projects (baseline_id, project_id, program_id, work_stream_id, name, program_name, work_stream_name) " +
                "VALUES ($baseline, $activeProject, $program, $stream, 'Active', 'PG', 'WS')",
        )
        exec(
            "INSERT INTO baseline_milestones (baseline_id, milestone_id, project_id, team_id, name, estimate_md) " +
                "VALUES ($baseline, $activeMilestone, $activeProject, $activeTeam, 'M1', 3)",
        )
        exec(
            "INSERT INTO baseline_capacity_periods (baseline_id, period_id, team_id, effective_from, md_per_week) " +
                "VALUES ($baseline, ${periods.keys.first()}, $activeTeam, '2026-01-05', 10)",
        )
        return World(
            projects = mapOf(activeProject to true, deletedProject to false),
            milestones = mapOf(activeMilestone to true, deletedMilestone to false),
            periods = periods,
            baselineId = baseline,
        )
    }

    private fun withScratch(block: (Connection, World) -> Unit) {
        val database = "v36_pools_${UUID.randomUUID().toString().replace("-", "").take(12)}"
        PostgresTestSupport.connect().use { it.createStatement().execute("CREATE DATABASE $database") }
        try {
            flyway(database, target = "35").migrate()
            val world = PostgresTestSupport.connect(database).use { it.seedV35() }
            flyway(database, target = null).migrate()
            PostgresTestSupport.connect(database).use { block(it, world) }
        } finally {
            PostgresTestSupport.connect().use { it.createStatement().execute("DROP DATABASE IF EXISTS $database WITH (FORCE)") }
        }
    }

    @Test
    fun `V36 seeds one default pool and puts every project, active or deleted, and every period in it`() = withScratch { c, world ->
        assertEquals(listOf("General"), c.column("SELECT \"name\" FROM capacity_pools"), "exactly the seeded pool")
        val general = c.scalarInt("SELECT id FROM capacity_pools")
        assertEquals(
            1,
            c.scalarInt("SELECT count(*) FROM capacity_pools WHERE is_default AND NOT marked_as_deleted"),
            "active and the default",
        )
        assertNull(c.scalarText("SELECT description FROM capacity_pools"))
        assertEquals(general, c.scalarInt("SELECT default_capacity_pool_id()"))
        assertEquals("""{"$general": 100}""", c.scalarText("SELECT default_capacity_split()::text"))

        for ((id, active) in world.projects) {
            assertEquals(general, c.scalarInt("SELECT pool_id FROM projects WHERE id = ?", id), "project $id (active=$active)")
        }
        assertEquals(world.projects.size, c.scalarInt("SELECT count(*) FROM projects WHERE pool_id = ?", general), "no project missed")

        for ((id, active) in world.milestones) {
            assertNull(c.scalarText("SELECT pool_id FROM milestones WHERE id = ?", id), "milestone $id (active=$active) inherits")
        }

        for ((id, active) in world.periods) {
            assertEquals(
                """{"$general": 100}""",
                c.scalarText("SELECT pool_split::text FROM team_capacity_periods WHERE id = ?", id),
                "period $id (active=$active)",
            )
        }
        assertEquals(
            world.periods.size,
            c.scalarInt("SELECT count(*) FROM team_capacity_periods WHERE capacity_split_total(pool_split) = 100"),
        )
    }

    @Test
    fun `V37 adds three nullable columns and the frozen baseline rows stay as they were`() = withScratch { c, world ->
        for ((table, column) in listOf(
            "baseline_capacity_periods" to "pool_split",
            "baseline_milestones" to "pool_id",
            "baseline_projects" to "pool_id",
        )) {
            assertNull(
                c.scalarText("SELECT $column FROM $table WHERE baseline_id = ?", world.baselineId),
                "$table.$column: not captured, never General",
            )
            assertEquals(
                "YES",
                c.scalarText("SELECT is_nullable FROM information_schema.columns WHERE table_name = '$table' AND column_name = '$column'"),
            )
        }
        assertEquals(
            0,
            c.scalarInt(
                "SELECT count(*) FROM pg_constraint WHERE conrelid IN ('baseline_projects'::regclass, " +
                    "'baseline_milestones'::regclass) AND contype = 'f' AND confrelid = 'capacity_pools'::regclass",
            ),
            "a frozen copy names no foreign key to a pool",
        )
        // The captured split of a frozen period totals 100 (V37's CHECK mirrors the live one); NULL stays "not captured".
        fun frozenPeriod(split: String) = c.exec(
            "INSERT INTO baseline_capacity_periods (baseline_id, period_id, team_id, effective_from, md_per_week, pool_split) " +
                "VALUES (${world.baselineId}, 900000, 1, '2026-01-05', 10, $split)",
        )
        assertEquals("23514", sqlState { frozenPeriod("""'{"1": 60}'""") }, "ck_baseline_capacity_periods_pool_split")
        frozenPeriod("""'{"1": 100}'""")
        // The V20 and V33 triggers still freeze the rows: ADD COLUMN touched none of them.
        assertFailsWith<SQLException>("baseline_projects stays frozen") { c.exec("UPDATE baseline_projects SET pool_id = 1") }
        assertFailsWith<SQLException>("baseline_capacity_periods stays frozen") { c.exec("DELETE FROM baseline_capacity_periods") }
    }

    @Test
    fun `the three functions give their answers, also under the empty search_path of a restore`() = withScratch { c, _ ->
        val general = c.scalarInt("SELECT id FROM capacity_pools")
        c.exec("SET search_path TO ''")
        assertEquals(general, c.scalarInt("SELECT public.default_capacity_pool_id()"))
        assertEquals("""{"$general": 100}""", c.scalarText("SELECT public.default_capacity_split()::text"))
        val cases = mapOf(
            """{"1": 100}""" to 100,
            """{"1": 60, "2": 40}""" to 100,
            """{"1": 60, "2": 50}""" to 110,
            """{"12": 1, "3": 99}""" to 100,
            """{"123456789": 100}""" to 100,
            """{"1234567890": 100}""" to -1,
            "{}" to 0,
            "[]" to -1,
            "\"100\"" to -1,
            "null" to -1,
            """{"a": 100}""" to -1,
            """{"01": 100}""" to -1,
            """{"0": 100}""" to -1,
            """{"1": 0}""" to -1,
            """{"1": 101}""" to -1,
            """{"1": -5}""" to -1,
            """{"1": 100.0}""" to -1,
            """{"1": 50.5, "2": 49.5}""" to -1,
            """{"1": "100"}""" to -1,
            """{"1": null}""" to -1,
            """{"1": true}""" to -1,
            """{"1": [100]}""" to -1,
        )
        for ((json, total) in cases) {
            assertEquals(total, c.scalarInt("SELECT public.capacity_split_total(?::jsonb)", json), json)
        }
        c.exec("RESET search_path")
    }

    @Test
    fun `the CHECK, the NOT NULLs, the keys and the indexes hold, and a build that knows nothing of the columns still inserts`() =
        withScratch { c, world ->
            val general = c.scalarInt("SELECT id FROM capacity_pools")
            val period = world.periods.keys.first()
            val project = world.projects.keys.first()

            fun setSplit(value: String) = c.exec("UPDATE team_capacity_periods SET pool_split = $value WHERE id = $period")
            assertEquals("23514", sqlState { setSplit("""'{"$general": 60}'""") }, "sum 60")
            assertEquals("23514", sqlState { setSplit("'{}'") }, "empty")
            assertEquals("23514", sqlState { setSplit("""'{"x": 100}'""") }, "key")
            assertEquals("23502", sqlState { setSplit("NULL") }, "NOT NULL")
            assertEquals("23502", sqlState { c.exec("UPDATE projects SET pool_id = NULL WHERE id = $project") }, "NOT NULL")
            assertEquals("23503", sqlState { c.exec("UPDATE projects SET pool_id = 999999 WHERE id = $project") }, "foreign key")
            assertEquals("23503", sqlState { c.exec("UPDATE milestones SET pool_id = 999999") }, "foreign key of an override")
            setSplit("""'{"$general": 70, "${general + 1}": 30}'""")

            // The partial unique indexes and the default-is-active CHECK.
            c.exec("INSERT INTO capacity_pools (\"name\", created_at, updated_at) VALUES ('Maintenance', 1, 1)")
            assertEquals(
                "23505",
                sqlState { c.exec("INSERT INTO capacity_pools (\"name\", created_at, updated_at) VALUES ('MAINTENANCE', 1, 1)") },
                "uq_capacity_pools_name_active",
            )
            assertEquals(
                "23505",
                sqlState {
                    c.exec("INSERT INTO capacity_pools (\"name\", is_default, created_at, updated_at) VALUES ('Second', TRUE, 1, 1)")
                },
                "uq_capacity_pools_default_active",
            )
            assertEquals(
                "23514",
                sqlState { c.exec("UPDATE capacity_pools SET marked_as_deleted = TRUE WHERE is_default") },
                "the default is never deleted",
            )
            c.exec("UPDATE capacity_pools SET marked_as_deleted = TRUE WHERE \"name\" = 'Maintenance'")
            // A deleted pool frees its name.
            c.exec("INSERT INTO capacity_pools (\"name\", created_at, updated_at) VALUES ('Maintenance', 1, 1)")

            // A build without the columns: the DEFAULTs fill them (the rollback and the raw INSERTs of the tests).
            val teamId = c.insertReturningId("INSERT INTO teams (\"name\", created_at, updated_at) VALUES ('Late team', 1, 1)")
            val periodId = c.insertReturningId(
                "INSERT INTO team_capacity_periods (team_id, effective_from, md_per_week, created_at, updated_at) " +
                    "VALUES ($teamId, '2026-06-01', 5, 1, 1)",
            )
            assertEquals("""{"$general": 100}""", c.scalarText("SELECT pool_split::text FROM team_capacity_periods WHERE id = ?", periodId))
            val person = c.scalarInt("SELECT id FROM people LIMIT 1")
            val program = c.scalarInt("SELECT id FROM programs LIMIT 1")
            val projectId = c.insertReturningId(
                "INSERT INTO projects (program_id, \"name\", owner_person_id, created_at, updated_at) " +
                    "VALUES ($program, 'Late', $person, 1, 1)",
            )
            assertEquals(general, c.scalarInt("SELECT pool_id FROM projects WHERE id = ?", projectId))
            val milestoneId = c.insertReturningId(
                "INSERT INTO milestones (project_id, team_id, \"name\", estimate_md, schedule_revision, created_at, updated_at) " +
                    "VALUES ($projectId, $teamId, 'Late', 1, 0, 1, 1)",
            )
            assertNull(c.scalarText("SELECT pool_id FROM milestones WHERE id = ?", milestoneId), "a new milestone inherits")
        }
}
