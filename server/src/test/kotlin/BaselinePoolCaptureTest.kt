package ch.nokillswit

import ch.nokillswit.planning.BaselineCreateRequest
import ch.nokillswit.planning.BaselinePoolShare
import ch.nokillswit.planning.BaselineResponse
import ch.nokillswit.planning.BaselineView
import ch.nokillswit.planning.TeamView
import ch.nokillswit.planning.frozenCapacity
import ch.nokillswit.planning.frozenMilestones
import ch.nokillswit.planning.frozenProjects
import ch.nokillswit.teams.PoolSplit
import ch.nokillswit.teams.decodePoolSplit
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction
import java.sql.SQLException
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * What a 2.0 baseline freezes of the capacity pools (V37, `capacity-pools.md` "Baselines"): each milestone's EFFECTIVE pool, each project's
 * pool and each capacity period's split, copied at capture and immune to later edits (and to a pool deleted since); the split on the two
 * wire blocks (the comparison's `capacity`, the team overlay's ranges), and a baseline taken BEFORE 2.0 (NULL columns) reading "not
 * recorded", never a pool. The pure comparison is `BaselineCapacityKernelsTest`'s and `BaselineCaptureComparisonTest`'s. The shared plan is
 * global, so every assertion is anchored on this test's own rows.
 */
class BaselinePoolCaptureTest {
    private fun query(sql: String): List<List<String?>> = PostgresTestSupport.connect().use { c ->
        c.createStatement().use { st ->
            st.executeQuery(sql).use { rs ->
                buildList { while (rs.next()) add((1..rs.metaData.columnCount).map { rs.getString(it) }) }
            }
        }
    }

    private fun frozenSplit(baselineId: UInt, periodId: UInt): PoolSplit = decodePoolSplit(
        jbScalar(
            "SELECT pool_split::text FROM baseline_capacity_periods WHERE baseline_id = ? AND period_id = ?",
            baselineId.toInt(), periodId.toInt(),
        ) { it.getString(1) },
    )

    private fun frozenMilestonePools(baselineId: UInt) =
        query("SELECT milestone_id, pool_id FROM baseline_milestones WHERE baseline_id = $baselineId ORDER BY milestone_id")

    private fun frozenMilestonePool(baselineId: UInt, milestoneId: UInt): UInt? = jbScalar(
        "SELECT pool_id FROM baseline_milestones WHERE baseline_id = ? AND milestone_id = ?", baselineId.toInt(), milestoneId.toInt(),
    ) { rs -> rs.getInt(1).takeUnless { rs.wasNull() }?.toUInt() }

    private fun frozenProjectPool(baselineId: UInt, projectId: UInt): UInt? = jbScalar(
        "SELECT pool_id FROM baseline_projects WHERE baseline_id = ? AND project_id = ?", baselineId.toInt(), projectId.toInt(),
    ) { rs -> rs.getInt(1).takeUnless { rs.wasNull() }?.toUInt() }

    private fun setProjectPool(projectId: UInt, poolId: UInt) {
        jbSql("UPDATE projects SET pool_id = ? WHERE id = ?", poolId.toInt(), projectId.toInt())
    }

    private fun setMilestonePool(milestoneId: UInt, poolId: UInt?) {
        if (poolId == null) {
            jbSql("UPDATE milestones SET pool_id = NULL WHERE id = ?", milestoneId.toInt())
        } else {
            jbSql("UPDATE milestones SET pool_id = ? WHERE id = ?", poolId.toInt(), milestoneId.toInt())
        }
    }

    private suspend fun HttpClient.take(name: String): BaselineResponse =
        postJson("/api/v1/baselines", BaselineCreateRequest(name)).body()

    private suspend fun HttpClient.compare(id: UInt): BaselineView = get("/api/v1/views/baseline/$id").body()

    @Test
    fun `a capture freezes every pool and split as it was, and a later change of any of them never reaches the frozen rows`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("bpc", teams = true)
            val t = w.requireTeams()
            val general = TestPools.defaultId()
            withPools(1) { (maintenance) ->
                val second = TestPlan.project(w.programId, w.projectOwner.personId!!, planName("pj-second"))
                setProjectPool(w.projectId, maintenance)
                val inherits = TestPlan.milestone(w.projectId, t.teamId, planName("ms-inherit"))
                val overrides = TestPlan.milestone(w.projectId, t.teamId, planName("ms-override"))
                setMilestonePool(overrides, general)
                val ofSecond = TestPlan.milestone(second, t.otherTeamId, planName("ms-second"))
                val split = mapOf(general to 75, maintenance to 25)
                val period = TestPlan.capacityPeriod(t.teamId, "2027-03-01", 12.5, 3)
                seedSplit(period, split)
                val whole = TestPlan.capacityPeriod(t.otherTeamId, "2027-03-01", 6.0)

                val baseline = w.editor.client.take(planName("bpc"))
                try {
                    assertEquals(maintenance, frozenProjectPool(baseline.id, w.projectId))
                    assertEquals(general, frozenProjectPool(baseline.id, second), "a project that never named one holds the default")
                    assertEquals(maintenance, frozenMilestonePool(baseline.id, inherits), "the effective pool: inherited from the project")
                    assertEquals(general, frozenMilestonePool(baseline.id, overrides), "the effective pool: its own override")
                    assertEquals(general, frozenMilestonePool(baseline.id, ofSecond))
                    assertEquals(split, frozenSplit(baseline.id, period))
                    assertEquals(mapOf(general to 100), frozenSplit(baseline.id, whole))

                    // Nothing is left NULL: every row of a 2.0 capture carries its pool or its split, and each equals the live one.
                    for (table in listOf("baseline_projects", "baseline_milestones", "baseline_capacity_periods")) {
                        val column = if (table == "baseline_capacity_periods") "pool_split" else "pool_id"
                        val nulls = query("SELECT count(*) FROM $table WHERE baseline_id = ${baseline.id} AND $column IS NULL")
                        assertEquals("0", nulls.single().single(), table)
                    }
                    // The shared plan is global (a milestone under a project outside the roadmap is not captured): compare
                    // what was captured.
                    val differing = query(
                        "SELECT count(*) FROM baseline_milestones b JOIN milestones m ON m.id = b.milestone_id " +
                            "JOIN projects p ON p.id = m.project_id WHERE b.baseline_id = ${baseline.id} " +
                            "AND b.pool_id IS DISTINCT FROM COALESCE(m.pool_id, p.pool_id)",
                    )
                    assertEquals("0", differing.single().single(), "every milestone's effective pool as the plan held it")
                    assertEquals(
                        "0",
                        query(
                            "SELECT count(*) FROM baseline_capacity_periods b JOIN team_capacity_periods p ON p.id = b.period_id " +
                                "WHERE b.baseline_id = ${baseline.id} AND b.pool_split IS DISTINCT FROM p.pool_split",
                        ).single().single(),
                        "every split as the period held it",
                    )

                    // Later: the project moves, the override goes, and the split changes. The frozen rows stay.
                    setProjectPool(w.projectId, general)
                    setMilestonePool(overrides, null)
                    seedSplit(period, mapOf(general to 100))
                    val before = frozenMilestonePools(baseline.id)
                    assertEquals(maintenance, frozenProjectPool(baseline.id, w.projectId))
                    assertEquals(general, frozenMilestonePool(baseline.id, overrides))
                    assertEquals(maintenance, frozenMilestonePool(baseline.id, inherits))
                    assertEquals(split, frozenSplit(baseline.id, period))
                    assertEquals(
                        before,
                        frozenMilestonePools(baseline.id),
                    )
                } finally {
                    TestPlan.deleteBaseline(baseline.id)
                    setProjectPool(w.projectId, general)
                }
            }
        }

    @Test
    fun `the three new columns are frozen like their rows - UPDATE and DELETE are refused, the pool columns are not a back door`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("bpf", teams = true)
            val t = w.requireTeams()
            val milestone = TestPlan.milestone(w.projectId, t.teamId)
            val period = TestPlan.capacityPeriod(t.teamId, "2027-03-01", 5.0)
            val id = TestPlan.baseline(planName("bpf"))
            try {
                val frozen = listOf(
                    "UPDATE baseline_milestones SET pool_id = NULL WHERE baseline_id = $id" to "UPDATE on baseline_milestones",
                    "UPDATE baseline_projects SET pool_id = NULL WHERE baseline_id = $id" to "UPDATE on baseline_projects",
                    "UPDATE baseline_capacity_periods SET pool_split = NULL WHERE baseline_id = $id" to
                        "UPDATE on baseline_capacity_periods",
                    "DELETE FROM baseline_capacity_periods WHERE baseline_id = $id" to "DELETE on baseline_capacity_periods",
                )
                for ((sql, what) in frozen) {
                    val failure = assertFailsWith<SQLException>(sql) { jbSql(sql) }
                    assertContains(failure.message.orEmpty(), "baseline rows are frozen", message = sql)
                    assertContains(failure.message.orEmpty(), what, message = sql)
                }
                assertNotNull(frozenMilestonePool(id, milestone))
                assertEquals(TestPools.defaultId(), frozenSplit(id, period).keys.single())
                // The stored split keeps V36's rule on the frozen copy (a split totals 100; NULL = not recorded).
                val bad = assertFailsWith<SQLException> {
                    jbSql(
                        "INSERT INTO baseline_capacity_periods " +
                            "(baseline_id, period_id, team_id, effective_from, md_per_week, pool_split) " +
                            "VALUES (?, 999999, ?, DATE '2027-01-01', 1, '{\"1\": 60}'::jsonb)",
                        id.toInt(), t.teamId.toInt(),
                    )
                }
                assertContains(bad.message.orEmpty(), "ck_baseline_capacity_periods_pool_split")
            } finally {
                TestPlan.deleteBaseline(id)
            }
        }

    @Test
    fun `the comparison and the overlay name the split as it was, even for a deleted pool, and an old baseline reads not recorded`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("bpw", teams = true)
            val t = w.requireTeams()
            val general = TestPools.defaultId()
            val generalName = TestPlan.scalar("SELECT name FROM capacity_pools WHERE id = $general") { it.getString(1) }
            val oldName = planName("bpw-old")
            var old: UInt? = null
            withPools(1) { (maintenance) ->
                val maintenanceName = TestPlan.scalar("SELECT name FROM capacity_pools WHERE id = $maintenance") { it.getString(1) }
                val period = TestPlan.capacityPeriod(t.teamId, "2027-03-01", 10.0, 3)
                seedSplit(period, mapOf(general to 75, maintenance to 25))
                TestPlan.capacityPeriod(t.otherTeamId, "2027-03-01", 6.0)
                val baseline = w.editor.client.take(planName("bpw"))
                try {
                    // The same split now: no change, no row; the overlay reads the frozen split in the order of the pool ids.
                    val mine = setOf(t.teamId, t.otherTeamId)
                    assertEquals(emptyList(), w.stranger.client.compare(baseline.id).capacity.teams.filter { it.teamId in mine })
                    val shares = listOf(BaselinePoolShare(general, generalName, 75), BaselinePoolShare(maintenance, maintenanceName, 25))
                    assertEquals(shares.sortedBy { it.poolId }, overlayPools(w.stranger.client, t.teamId, baseline.id))

                    // A split change alone (the man-days and the WIP limit the same) is a listed difference, then and now named.
                    seedSplit(period, mapOf(general to 100))
                    val change = w.stranger.client.compare(baseline.id).capacity.teams.single { it.teamId == t.teamId }.changes.single()
                    assertEquals("2027-03-01" to null, change.from to change.to)
                    assertEquals(shares.sortedBy { it.poolId }, change.then?.pools)
                    assertEquals(listOf(BaselinePoolShare(general, generalName, 100)), change.now?.pools)
                    assertEquals(10.0 to 3, change.then?.mdPerWeek to change.then?.wipLimit)
                    assertEquals(10.0 to 3, change.now?.mdPerWeek to change.now?.wipLimit, "the man-days and the WIP limit did not move")
                    assertNull(w.stranger.client.compare(baseline.id).capacity.teams.firstOrNull { it.teamId == t.otherTeamId })

                    // The pool is deleted: the frozen name is still named, and the baseline's rows never held a foreign key to it.
                    TestPools.remove(maintenance)
                    val gone = w.stranger.client.compare(baseline.id).capacity.teams.single { it.teamId == t.teamId }.changes.single()
                    assertEquals(maintenanceName, gone.then?.pools?.single { it.poolId == maintenance }?.name)
                    assertEquals(shares.sortedBy { it.poolId }, overlayPools(w.stranger.client, t.teamId, baseline.id))

                    // A baseline as a 1.26-1.39 build wrote it: the same columns minus the three new ones, NULL. It reads "not recorded".
                    jbSql(
                        "INSERT INTO baselines (name, plan_revision, milestone_count, project_count, dependency_count, " +
                            "capacity_period_count, created_at, updated_at) VALUES (?, 1, 1, 1, 0, 1, 1, 1)",
                        oldName,
                    )
                    val oldId = jbScalar("SELECT id FROM baselines WHERE name = ?", oldName) { it.getInt(1) }
                    old = oldId.toUInt()
                    jbSql(
                        "INSERT INTO baseline_capacity_periods (baseline_id, period_id, team_id, effective_from, md_per_week, wip_limit) " +
                            "VALUES (?, ?, ?, DATE '2027-03-01', 10, 3)",
                        oldId, period.toInt(), t.teamId.toInt(),
                    )
                    jbSql(
                        "INSERT INTO baseline_projects (baseline_id, project_id, program_id, work_stream_id, name, program_name, " +
                            "work_stream_name) VALUES (?, ?, ?, ?, 'old project', 'old program', 'old stream')",
                        oldId, w.projectId.toInt(), w.programId.toInt(), w.streamId.toInt(),
                    )
                    jbSql(
                        "INSERT INTO baseline_milestones (baseline_id, milestone_id, project_id, team_id, name, estimate_md) " +
                            "VALUES (?, 1, ?, ?, 'old milestone', 1)",
                        oldId, w.projectId.toInt(), t.teamId.toInt(),
                    )
                    val loaded = suspendTransaction(sharedDatabaseForTests(), readOnly = true) {
                        Triple(frozenCapacity(old!!), frozenProjects(old!!), frozenMilestones(old!!))
                    }
                    assertEquals(emptyMap(), loaded.first.single().period.split, "not recorded: the empty split, never a default pool")
                    assertNull(loaded.second.single().poolId)
                    assertNull(loaded.third.single().poolId)

                    // Man-days 10 and WIP 3 equal the live period's: the split now (100% General) is no change against an unrecorded one.
                    val view = w.stranger.client.compare(old!!)
                    assertTrue(view.capacity.captured)
                    assertNull(view.capacity.teams.firstOrNull { it.teamId == t.teamId }, "an unrecorded split is never a difference")
                    assertEquals(null, overlayPools(w.stranger.client, t.teamId, old!!).takeIf { it.isNotEmpty() })
                    val raw = w.stranger.client.rawJson("/api/v1/views/team/${t.teamId}?baseline=${old!!}").jsonObject
                    val capacity = raw.getValue("baseline").jsonObject.getValue("capacity").jsonObject
                    val range = capacity.getValue("periods").jsonArray.single().jsonObject
                    assertTrue("pools" !in range, "the member is absent, not null and not empty: $range")

                    // A man-day change still is one, and only the side that recorded a split names pools.
                    jbSql("UPDATE team_capacity_periods SET md_per_week = 8 WHERE id = ?", period.toInt())
                    val differing = w.stranger.client.compare(old!!).capacity.teams.single { it.teamId == t.teamId }.changes.single()
                    assertNull(differing.then?.pools)
                    assertEquals(listOf(BaselinePoolShare(general, generalName, 100)), differing.now?.pools)
                } finally {
                    TestPlan.deleteBaseline(baseline.id)
                    old?.let { TestPlan.deleteBaseline(it) }
                }
            }
        }

    private suspend fun overlayPools(client: HttpClient, teamId: UInt, baselineId: UInt): List<BaselinePoolShare> =
        client.get("/api/v1/views/team/$teamId?baseline=$baselineId").body<TeamView>().baseline!!.capacity.periods
            .flatMap { it.pools.orEmpty() }
}
