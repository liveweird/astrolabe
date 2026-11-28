package ch.nokillswit

import ch.nokillswit.planning.MAX_OUTLINE_ENTRIES
import ch.nokillswit.planning.OutlineBlockerKind
import ch.nokillswit.planning.OutlineKeptReason
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.OutlineSaveResponse
import ch.nokillswit.planning.ProjectOutline
import ch.nokillswit.planning.STALE_REVISION_PROBLEM
import ch.nokillswit.plugins.ProblemDetail
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.delete
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * `GET|PUT /projects/{id}/outline` over the wire: the first-use read, what a save stores and the verdict the next read carries, the
 * order of the checks (404, 403, 400, 409), both directions of the revision compare, the first-save race, the references, the caps,
 * the audit of an editing burst and that a draft never moves the plan revision. The pure rules are `OutlineValidationTest` and
 * `OutlineKernelsTest`; the database's triggers `OutlineMigrationTest`.
 */
class OutlineTest {
    private val ok = HttpStatusCode.OK
    private val forbidden = HttpStatusCode.Forbidden
    private val notFound = HttpStatusCode.NotFound
    private val badRequest = HttpStatusCode.BadRequest
    private val conflict = HttpStatusCode.Conflict

    private fun path(projectId: UInt) = "/api/v1/projects/$projectId/outline"

    /** A draft of one top-level item named [name], read at [revision]. */
    private fun oneItem(revision: Long, name: String) = TestOutlines.request(revision, emptyList(), listOf(TestOutlines.node(1, name)))

    private fun exec(sql: String): Int = PostgresTestSupport.connect().use { c -> c.createStatement().use { it.executeUpdate(sql) } }

    private suspend fun HttpClient.rawPutOutline(projectId: UInt, json: String): HttpResponse =
        put(path(projectId)) {
            contentType(ContentType.Application.Json)
            setBody(json)
        }

    private suspend fun HttpResponse.assertStale() {
        assertEquals(conflict, status)
        assertEquals(STALE_REVISION_PROBLEM, body<ProblemDetail>().type)
    }

    @Test
    fun `a project never saved reads its active milestones as a linked list in the project view's order`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("olu", teams = true)
        val t = w.requireTeams()
        val tray = TestPlan.milestone(w.projectId, t.teamId, "Zeta tray", 1.0)
        val trayFirst = TestPlan.milestone(w.projectId, t.teamId, "alpha tray", 2.5)
        val late = TestPlan.milestone(w.projectId, t.teamId, "Late bar", 3.0)
        val early = TestPlan.milestone(w.projectId, t.teamId, "Early bar", 4.0)
        TestPlan.schedule(late, "2026-11-09", "2026-11-13")
        TestPlan.schedule(early, "2026-11-02", "2026-11-06")
        val revision = TestPlan.revision()

        val response = w.stranger.client.getOutline(w.projectId)
        assertEquals(ok, response.status)
        val outline = response.body<ProjectOutline>()
        assertFalse(outline.exists)
        assertEquals(0L, outline.revision)
        assertNull(outline.appliedRevision)
        assertNull(outline.lastApplied)
        assertFalse(outline.can.edit || outline.can.apply, "a stranger only reads")
        assertEquals(listOf(early, late, trayFirst, tray), outline.entries.map { it.milestoneId },
            "scheduled by start, then the tray by name")
        assertTrue(outline.entries.none { it.gone || it.name != null || it.teamId != null })
        assertEquals(listOf("Early bar", "Late bar", "alpha tray", "Zeta tray"), outline.entries.map { it.milestone?.name })
        assertEquals(listOf("2026-11-02", "2026-11-09", null, null), outline.entries.map { it.milestone?.startDate })
        assertEquals(4.0, outline.entries.first().milestone?.estimateMd)
        assertTrue(outline.nodes.isEmpty() && outline.unlisted.isEmpty() && !outline.unlistedTruncated)
        assertFalse(outline.preview.ready)
        assertEquals(listOf(OutlineBlockerKind.OUTLINE_EMPTY), outline.preview.blockers.map { it.kind })
        assertEquals(List(4) { OutlineKeptReason.NOTHING_ASSIGNED }, outline.preview.kept.map { it.reason })
        assertEquals(64, outline.preview.hash.length)

        val ownerRead = w.projectOwner.client.getOutline(w.projectId).body<ProjectOutline>()
        assertEquals(outline.entries.map { it.key }, ownerRead.entries.map { it.key }, "the keys are derived: every reader sees the same")
        assertTrue(ownerRead.can.edit && ownerRead.can.apply)
        assertEquals(revision, TestPlan.revision(), "a read moves no plan revision")
        assertNull(TestOutlines.row(w.projectId), "and stores nothing")
    }

    @Test
    fun `a save stores the document and the next read answers it with the server's verdict`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("ols", teams = true)
        val t = w.requireTeams()
        val design = TestPlan.milestone(w.projectId, t.teamId, "Design", 5.0)
        val legacy = TestPlan.milestone(w.projectId, t.teamId, "Legacy", 7.0)
        val e1 = TestOutlines.linked(design)
        val e2 = TestOutlines.fresh("Build", t.teamId)
        val nodes = listOf(
            TestOutlines.node(1, "A"),
            TestOutlines.node(2, "A1", 3.0, OutlinePriority.MUST, e1),
            TestOutlines.node(2, "A2", 1.5, OutlinePriority.SHOULD, e1),
            TestOutlines.node(1, "B", 2.25, OutlinePriority.COULD, e2),
            TestOutlines.node(1, "C"),
            TestOutlines.node(2, "C1", 4.0, wontDo = true),
        )
        val planRevision = TestPlan.revision()

        val saved = w.projectOwner.client.putOutline(w.projectId, TestOutlines.request(0, listOf(e1, e2), nodes))
        assertEquals(ok, saved.status)
        assertEquals(1L, saved.body<OutlineSaveResponse>().revision)
        assertEquals(planRevision, TestPlan.revision(), "a draft save is not plan state")
        assertEquals(listOf<Any?>(1L, 2, 6), TestOutlines.row(w.projectId)!!.let { listOf(it[0], it[4], it[3]) })

        val outline = w.stranger.client.getOutline(w.projectId).body<ProjectOutline>()
        assertEquals(3.0, outline.entries[0].byPriority.must)
        assertEquals(1.5, outline.entries[0].byPriority.should, "e1 mixes Must 3.00 and Should 1.50")
        assertEquals(2.25, outline.entries[1].byPriority.could)
        assertTrue(outline.exists)
        assertEquals(1L, outline.revision)
        assertEquals(nodes, outline.nodes, "the tree comes back as written")
        assertEquals(listOf(e1.key, e2.key), outline.entries.map { it.key })
        assertEquals(design, outline.entries[0].milestone?.id)
        assertNull(outline.entries[1].milestone)
        assertEquals(listOf(legacy), outline.unlisted.map { it.id }, "a milestone no entry names is listed, never touched")
        val preview = outline.preview
        assertTrue(preview.ready, "${preview.blockers}")
        val update = preview.updates.single()
        assertEquals(design to (5.0 to 4.5), update.milestoneId to (update.estimateFrom to update.estimateTo))
        val create = preview.creates.single()
        assertEquals("Build" to 2.25, create.name to create.estimateMd)
        assertEquals(TestPlan.scalar("SELECT name FROM teams WHERE id = ${t.teamId}") { it.getString(1) }, create.teamName)
        assertEquals(6.75, preview.totals.assignedMd)
        assertEquals(4.0, preview.totals.wontDoMd)

        // The verdict follows the plan, the draft does not: a milestone added and one deleted since the save.
        val added = TestPlan.milestone(w.projectId, t.teamId, "Added later", 1.0)
        val changed = w.stranger.client.getOutline(w.projectId).body<ProjectOutline>()
        assertEquals(setOf(legacy, added), changed.unlisted.map { it.id }.toSet())
        assertNotEquals(preview.hash, changed.preview.hash)
        assertEquals(HttpStatusCode.NoContent, w.admin.client.delete("/api/v1/milestones/$design").status)
        val gone = w.stranger.client.getOutline(w.projectId).body<ProjectOutline>()
        assertTrue(gone.entries[0].gone)
        assertNull(gone.entries[0].milestone)
        assertEquals(listOf(OutlineBlockerKind.ENTRY_MILESTONE_GONE), gone.preview.blockers.map { it.kind })
        // A milestone deleted in the plan stays referencable: the user fixes the entry, the save is not refused for it.
        assertEquals(ok, w.projectOwner.client.putOutline(w.projectId, TestOutlines.request(1, listOf(e1, e2), nodes)).status)
        assertEquals(2L, w.projectOwner.client.getOutline(w.projectId).body<ProjectOutline>().revision)
    }

    @Test
    fun `404 outranks 403 outranks 400, and the owner chain or ADMIN saves`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("olg", teams = true)
        val valid = oneItem(0, "Only")
        val malformed = """{"expectedRevision":0,"entries":[],"nodes":[{"key":"x","level":1,"name":"n"}]}"""

        // Missing: 404 for every caller, a body that would be refused too.
        assertEquals(notFound, w.stranger.client.getOutline(999_999u).status)
        assertEquals(notFound, w.stranger.client.putOutline(999_999u, valid).status)
        assertEquals(notFound, w.admin.client.rawPutOutline(999_999u, malformed).status)
        // A program or a work stream deleted above an active project takes the project's outline with it (raw: the routes refuse it).
        val orphan = TestPlan.project(TestPlan.program(w.streamId, w.programOwner.personId!!), w.projectOwner.personId!!)
        exec("UPDATE programs SET marked_as_deleted = TRUE WHERE id = (SELECT program_id FROM projects WHERE id = $orphan)")
        assertEquals(notFound, w.admin.client.getOutline(orphan).status)
        assertEquals(notFound, w.projectOwner.client.putOutline(orphan, valid).status)
        val ownerOfStream = planWorld("olg-ws")
        exec("UPDATE work_streams SET marked_as_deleted = TRUE WHERE id = ${ownerOfStream.streamId}")
        assertEquals(notFound, ownerOfStream.admin.client.getOutline(ownerOfStream.projectId).status)
        assertEquals(notFound, ownerOfStream.admin.client.putOutline(ownerOfStream.projectId, valid).status)
        // A project deleted in the plan is gone for the outline too.
        val doomed = secondProject(w, "olg-doomed")
        assertEquals(ok, w.admin.client.getOutline(doomed.projectId).status)
        assertEquals(HttpStatusCode.NoContent, w.admin.client.delete("/api/v1/projects/${doomed.projectId}").status)
        assertEquals(notFound, w.admin.client.getOutline(doomed.projectId).status)
        assertEquals(notFound, w.admin.client.putOutline(doomed.projectId, valid).status)

        // 403 before the body: a forbidden caller's malformed body stays 403.
        for ((who, caller) in w.outsiders + ("team manager" to w.requireTeams().manager)) {
            assertEquals(forbidden, caller.client.putOutline(w.projectId, valid).status, who)
            assertEquals(forbidden, caller.client.rawPutOutline(w.projectId, malformed).status, who)
        }
        assertNull(TestOutlines.row(w.projectId), "nothing was stored")

        // An owner with a malformed body gets 400 and nothing is stored.
        assertEquals(badRequest, w.projectOwner.client.rawPutOutline(w.projectId, malformed).status)
        assertEquals(badRequest, w.projectOwner.client.rawPutOutline(w.projectId, """{"expectedRevision":0}""").status)
        assertEquals(badRequest, w.projectOwner.client.rawPutOutline(w.projectId, "[]").status)
        assertNull(TestOutlines.row(w.projectId))

        // Every owner on the chain and ADMIN save; each answers the next revision.
        var revision = 0L
        for (who in listOf(w.projectOwner, w.programOwner, w.streamOwner, w.admin)) {
            val response = who.client.putOutline(w.projectId, oneItem(revision, "Saved by ${who.userId}"))
            assertEquals(ok, response.status)
            revision = response.body<OutlineSaveResponse>().revision
        }
        assertEquals(4L, revision)
        assertEquals(listOf(true, true, true, true), listOf(w.projectOwner, w.programOwner, w.streamOwner,
            w.admin).map { it.client.getOutline(w.projectId).body<ProjectOutline>().can.edit })
    }

    @Test
    fun `the revision must equal the stored one - above and below both answer 409 and store nothing`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("olr")
        val owner = w.projectOwner.client
        fun doc(revision: Long, name: String) = oneItem(revision, name)

        owner.putOutline(w.projectId, doc(3, "never saved, from the future")).assertStale()
        assertNull(TestOutlines.row(w.projectId))
        assertEquals(ok, owner.putOutline(w.projectId, doc(0, "first")).status)
        owner.putOutline(w.projectId, doc(0, "again from zero")).assertStale()
        owner.putOutline(w.projectId, doc(5, "from the future")).assertStale()
        assertEquals(ok, owner.putOutline(w.projectId, doc(1, "second")).status)
        owner.putOutline(w.projectId, doc(1, "a stale tab")).assertStale()
        assertEquals(2L, TestOutlines.row(w.projectId)!![0])
        assertTrue("second" in TestOutlines.document(w.projectId) && "stale" !in TestOutlines.document(w.projectId))
        assertEquals("second", owner.getOutline(w.projectId).body<ProjectOutline>().nodes.single().name)
    }

    @Test
    fun `of two first saves the one that loses the insert is a 409 and the winner's draft stands`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("olf")
        PostgresTestSupport.connect().use { raw ->
            raw.autoCommit = false
            raw.createStatement().use {
                it.executeUpdate(
                    "INSERT INTO project_outlines (project_id, revision, format, document, node_count, entry_count, created_at, " +
                        "updated_at) VALUES (${w.projectId}, 1, 1, '{\"entries\":[],\"nodes\":[]}'::jsonb, 0, 0, 1, 1)",
                )
            }
            try {
                coroutineScope {
                    // The route's save reads no row (the other insert is uncommitted), then waits on the same key.
                    val pending = async { w.projectOwner.client.putOutline(w.projectId, oneItem(0, "Loser")) }
                    awaitLockWait("project_outlines")
                    raw.commit()
                    pending.await().assertStale()
                }
            } finally {
                raw.rollback()
            }
        }
        assertEquals(1L, TestOutlines.row(w.projectId)!![0])
        assertEquals(0, TestOutlines.row(w.projectId)!![3], "the winner's document is untouched")
    }

    @Test
    fun `an owner removed while the save waited is refused by the guard under the write and nothing is stored`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("olh")
        val owner = planCaller("olh-owner")
        val project = TestPlan.project(w.programId, owner.personId!!)
        PostgresTestSupport.connect().use { raw ->
            raw.autoCommit = false
            raw.createStatement().use { it.executeUpdate("UPDATE people SET user_id = NULL WHERE id = ${owner.personId}") }
            val response = coroutineScope {
                val pending = async { owner.client.putOutline(project, oneItem(0, "Late")) }
                awaitLockWait("people")
                raw.commit()
                pending.await()
            }
            assertEquals(forbidden, response.status, "the outer guard passed on the old link; the one under the write did not")
        }
        assertNull(TestOutlines.row(project))
    }

    @Test
    fun `a milestone of another project, an unknown milestone and an unknown team are refused and nothing is stored`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("olx", teams = true)
        val t = w.requireTeams()
        val other = secondProject(w, "olx-other")
        val foreign = TestPlan.milestone(other.projectId, t.teamId, "Foreign", 1.0)
        val owner = w.projectOwner.client

        for (entry in listOf(TestOutlines.linked(foreign), TestOutlines.linked(999_999u), TestOutlines.fresh("Build", 999_999u))) {
            assertEquals(badRequest, owner.putOutline(w.projectId, TestOutlines.request(0, listOf(entry), emptyList())).status)
        }
        assertNull(TestOutlines.row(w.projectId))
        assertEquals(ok, owner.putOutline(w.projectId, TestOutlines.request(0, listOf(TestOutlines.fresh("Build", t.teamId)),
            emptyList())).status)
    }

    @Test
    fun `a never-saved project with more than 100 milestones lists the first 100 and leaves the rest unlisted - and that list saves`() =
        testApplication {
            usePostgresTestcontainer()
            val w = planWorld("olc", teams = true)
            val t = w.requireTeams()
            repeat(MAX_OUTLINE_ENTRIES + 1) { TestPlan.milestone(w.projectId, t.teamId, "M%03d".format(it), 1.0) }
            val first = w.projectOwner.client.getOutline(w.projectId).body<ProjectOutline>()
            assertEquals(MAX_OUTLINE_ENTRIES, first.entries.size)
            assertEquals(listOf("M100"), first.unlisted.map { it.name })
            assertEquals("M000", first.entries.first().milestone?.name)
            val document = TestOutlines.request(0, first.entries.map { TestOutlines.linked(it.milestoneId!!) }, emptyList())
            assertEquals(ok, w.projectOwner.client.putOutline(w.projectId, document).status)
        }

    @Test
    fun `a full list of 100 milestones saves and reads back, and one more is refused`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oll", teams = true)
        val t = w.requireTeams()
        val entries = List(MAX_OUTLINE_ENTRIES) { TestOutlines.fresh("Milestone $it", t.teamId) }
        val nodes = List(3 * MAX_OUTLINE_ENTRIES) {
            TestOutlines.node(1, "Item $it", 1.0, OutlinePriority.entries[it % 3], entries[it % MAX_OUTLINE_ENTRIES])
        }
        assertEquals(ok, w.projectOwner.client.putOutline(w.projectId, TestOutlines.request(0, entries, nodes)).status)
        val outline = w.projectOwner.client.getOutline(w.projectId).body<ProjectOutline>()
        assertEquals(nodes.size, outline.nodes.size)
        assertEquals(MAX_OUTLINE_ENTRIES, outline.entries.size)
        assertTrue(outline.preview.ready)
        assertEquals(List(MAX_OUTLINE_ENTRIES) { 3.0 }, outline.preview.creates.map { it.estimateMd })
        assertEquals(300.0, outline.preview.totals.assignedMd)
        // The caps themselves are OutlineValidationTest's; here the route answers them with a 400 and stores nothing more.
        val tooMany = TestOutlines.request(1, entries + TestOutlines.fresh("One more", t.teamId), nodes)
        assertEquals(badRequest, w.projectOwner.client.putOutline(w.projectId, tooMany).status)
        assertEquals(1L, TestOutlines.row(w.projectId)!![0])
    }

    @Test
    fun `an editing burst is audited once - a new editor or a pause of ten minutes starts the next`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("ola")
        val project = w.projectId
        suspend fun save(who: PlanCaller, revision: Long) =
            who.client.putOutline(project, oneItem(revision, "Rev $revision")).status

        withAuditCapture { capture ->
            fun edited() = capture.events.filter { it.message == "outline.edited" && it.hasKeyValue("projectId", project.toLong()) }

            assertEquals(ok, save(w.projectOwner, 0))
            val first = assertNotNull(edited().singleOrNull())
            assertTrue(first.hasKeyValue("byUserId", w.projectOwner.userId.toLong()))
            assertTrue(first.hasKeyValue("revisionFrom", 0L) && first.hasKeyValue("revisionTo", 1L))
            assertTrue(first.hasKeyValue("nodeCount", 1) && first.hasKeyValue("entryCount", 0))

            assertEquals(ok, save(w.projectOwner, 1))
            assertEquals(ok, save(w.projectOwner, 2))
            assertEquals(1, edited().size, "the same editor within ten minutes is one burst")

            assertEquals(ok, save(w.admin, 3))
            assertEquals(2, edited().size, "another editor starts a burst")
            assertEquals(ok, save(w.admin, 4))
            assertEquals(2, edited().size)

            exec("UPDATE project_outlines SET updated_at = updated_at - 660000 WHERE project_id = $project")
            assertEquals(ok, save(w.admin, 5))
            val third = edited().last()
            assertEquals(3, edited().size, "a pause of more than ten minutes starts one")
            assertTrue(third.hasKeyValue("revisionFrom", 5L) && third.hasKeyValue("revisionTo", 6L))

            // Rejections audit nothing of their own; a 403 is the central denial.
            assertEquals(conflict, save(w.admin, 1))
            assertEquals(badRequest, w.admin.client.rawPutOutline(project,
                """{"expectedRevision":6,"entries":[],"nodes":[{"key":"x","level":1,"name":"n"}]}""").status)
            assertEquals(forbidden, save(w.stranger, 6))
            assertNotNull(capture.awaitEvent { it.message == "authz.denied" && it.hasKeyValue("byUserId", w.stranger.userId.toLong()) })
            assertEquals(3, edited().size)
            w.stranger.client.getOutline(project)
            assertEquals(3, edited().size, "a read audits nothing")
        }
    }

    @Test
    fun `the newest apply is read from the draft - appliedRevision and the version's header`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("olv")
        assertEquals(ok, w.projectOwner.client.putOutline(w.projectId, oneItem(0, "Only")).status)
        val versionId = PostgresTestSupport.connect().use { c ->
            c.createStatement().use { st ->
                st.executeQuery(
                    "INSERT INTO outline_versions (project_id, number, outline_revision, plan_revision, format, document, node_count, " +
                        "leaf_count, entry_count, created_count, updated_count, total_md, wont_do_md, created_by_user_id, created_at) " +
                        "VALUES (${w.projectId}, 1, 1, 9, 1, '{\"entries\":[],\"nodes\":[]}'::jsonb, 0, 0, 0, 0, 0, 0, 0, " +
                        "${w.projectOwner.userId}, 1234567) RETURNING id",
                ).use { rs ->
                    rs.next()
                    rs.getInt(1).toUInt()
                }
            }
        }
        exec("UPDATE project_outlines SET applied_revision = 1, applied_version_id = $versionId WHERE project_id = ${w.projectId}")
        val outline = w.stranger.client.getOutline(w.projectId).body<ProjectOutline>()
        assertEquals(1L, outline.appliedRevision)
        val applied = assertNotNull(outline.lastApplied)
        assertEquals(1, applied.number)
        assertEquals(versionId, applied.versionId)
        assertEquals(1_234_567L, applied.at)
        assertEquals(w.projectOwner.userId, applied.by?.userId)
        assertEquals(w.projectOwner.personId, applied.by?.personId)
    }
}
