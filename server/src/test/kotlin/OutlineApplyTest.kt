package ch.nokillswit

import ch.nokillswit.planning.OutlineApplyAction
import ch.nokillswit.planning.OutlineApplyResponse
import ch.nokillswit.planning.OutlineKeptReason
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.OutlineVersion
import ch.nokillswit.planning.ProjectOutline
import ch.qos.logback.classic.spi.ILoggingEvent
import io.ktor.client.call.body
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * `POST /projects/{id}/outline/apply` on a seeded project: what it creates, updates and leaves alone (the hand-counted vector of
 * `OutlineKernelsTest`, now through the wire and the database), that it never touches a date, pin, team or pool nor deletes, the
 * relinked draft, the frozen version, the audit lines and a second apply with nothing to change. The refusals are `OutlineApplyGuardsTest`.
 */
class OutlineApplyTest {
    private val ok = HttpStatusCode.OK

    @Test
    fun `an apply creates, renames and re-estimates, keeps the rest and never touches a date, pin or team`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oap", teams = true)
        val t = w.requireTeams()
        val owner = w.projectOwner.client
        val design = TestPlan.milestone(w.projectId, t.otherTeamId, "Design", 5.0)
        TestPlan.schedule(design, "2026-11-02", "2026-11-06")
        TestPlan.pin(design)
        val legacy = TestPlan.milestone(w.projectId, t.teamId, "Legacy", 1.0)
        val keep = TestPlan.milestone(w.projectId, t.teamId, "Keep", 3.0)
        val designBefore = TestOutlines.milestoneRow(design)
        val legacyBefore = TestOutlines.milestoneRow(legacy)
        val keepBefore = TestOutlines.milestoneRow(keep)
        TestPlan.teamOrder(t.teamId, listOf(keep, legacy))
        val orderRevision = TestPlan.teamOrderRevision(t.teamId)

        val e1 = TestOutlines.linked(design, name = "Design two")
        val e2 = TestOutlines.fresh("Build", t.teamId)
        val e3 = TestOutlines.linked(keep)
        val nodes = listOf(
            TestOutlines.node(1, "A"),
            TestOutlines.node(2, "A1", 3.0, OutlinePriority.MUST, e1),
            TestOutlines.node(2, "A2", 1.5, OutlinePriority.SHOULD, e1),
            TestOutlines.node(1, "B", 2.25, OutlinePriority.COULD, e2),
            TestOutlines.node(1, "C"),
            TestOutlines.node(2, "C1", 4.0, wontDo = true),
        )
        val draft = owner.saveOutline(w.projectId, listOf(e1, e2, e3), nodes)
        assertTrue(draft.preview.ready)
        assertEquals(listOf(OutlineKeptReason.NOTHING_ASSIGNED), draft.preview.kept.map { it.reason })

        val planBefore = TestPlan.revision()
        val response = owner.applyOutline(w.projectId, draft)
        assertEquals(ok, response.status)
        val applied = response.body<OutlineApplyResponse>()
        assertEquals(planBefore + 1, TestPlan.revision(), "an apply is ONE plan write")
        assertEquals(planBefore + 1, applied.planRevision)
        assertEquals(draft.revision + 1, applied.revision)
        assertEquals(1, applied.version.number)
        assertEquals(listOf(design), applied.updatedIds)
        val build = applied.created.single().also { assertEquals(e2.key, it.entryKey) }.milestoneId

        assertEquals(
            "Design two|4.50|2026-11-02|2026-11-06|true|${designRevision(designBefore)}|${t.otherTeamId}|-|false|-",
            TestOutlines.milestoneRow(design),
        )
        assertEquals(legacyBefore, TestOutlines.milestoneRow(legacy), "an unlisted milestone is left alone, not deleted")
        assertEquals(keepBefore, TestOutlines.milestoneRow(keep), "no leaf assigned: its estimate stays")
        assertEquals("Build|2.25|-|-|false|${applied.planRevision}|${t.teamId}|-|false|-", TestOutlines.milestoneRow(build))
        assertEquals(listOf(keep, legacy), TestPlan.teamOrderIds(t.teamId), "no team order row is written")
        assertEquals(orderRevision, TestPlan.teamOrderRevision(t.teamId))

        val after = owner.getOutline(w.projectId).body<ProjectOutline>()
        assertEquals(draft.revision + 1, after.revision)
        assertEquals(after.revision, after.appliedRevision, "the relinked draft is the applied one while unedited")
        assertEquals(listOf(design, build, keep), after.entries.map { it.milestoneId })
        assertTrue(after.entries.all { it.name == null && it.teamId == null && !it.gone }, "pending renames and teams are cleared")
        assertEquals(listOf(legacy), after.unlisted.map { it.id })
        assertEquals(1, after.lastApplied?.number)
        assertEquals(applied.version.id, after.lastApplied?.versionId)
        assertTrue(after.preview.ready && after.preview.creates.isEmpty() && after.preview.updates.isEmpty())
        assertEquals("Design two", after.entries[0].milestone?.name)

        val version = owner.getOutlineVersion(applied.version.id).body<OutlineVersion>()
        assertEquals(
            listOf(OutlineApplyAction.UPDATED, OutlineApplyAction.CREATED, OutlineApplyAction.NOTHING_ASSIGNED),
            version.applied.map { it.action },
        )
        val first = version.applied[0]
        assertEquals("Design", first.nameFrom)
        assertEquals(5.0, first.estimateFromMd)
        assertEquals(4.5, first.estimateMd)
        assertEquals(listOf(3.0, 1.5, 0.0, 0.0), first.byPriority.let { listOf(it.must, it.should, it.could, it.none) })
        assertEquals(2, first.leafCount)
        assertEquals(2.25, version.applied[1].byPriority.could)
        assertEquals(3.0, version.applied[2].estimateMd, "a kept milestone's figure is its own")
        assertEquals(listOf(legacy), version.unlisted.map { it.milestoneId })
        assertEquals(1, version.unlistedCount)
        assertNull(version.entries[1].milestoneId, "the frozen list is the draft as applied: the new entry has no milestone there")
        assertEquals("Design two", version.entries[0].name)
        assertEquals(6, version.nodes.size)
        val header = version.version
        assertEquals(listOf(1, 1, 3, 4), listOf(header.createdCount, header.updatedCount, header.entryCount, header.leafCount))
        assertEquals(listOf(6.75, 4.0), listOf(header.totalMd, header.wontDoMd))
        assertEquals(draft.revision, header.outlineRevision)
        assertEquals(applied.planRevision, header.planRevision)
        assertNotNull(header.createdBy)
        assertEquals(w.projectOwner.userId, header.createdBy?.userId)
    }

    private fun designRevision(row: String): String = row.split('|')[5]

    private fun ILoggingEvent.forProject(id: UInt) = hasKeyValue("projectId", id.toLong())

    private fun ILoggingEvent.forMilestone(id: UInt) = hasKeyValue("milestoneId", id.toLong())

    @Test
    fun `an apply that changes nothing still freezes a version and bumps the plan once`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oaq", teams = true)
        val t = w.requireTeams()
        val owner = w.projectOwner.client
        val design = TestPlan.milestone(w.projectId, t.teamId, "Design", 5.0)
        val entry = TestOutlines.linked(design)
        val draft = owner.saveOutline(
            w.projectId, listOf(entry), listOf(TestOutlines.node(1, "Everything", 5.0, OutlinePriority.MUST, entry)),
        )
        assertTrue(draft.preview.updates.isEmpty() && draft.preview.creates.isEmpty())
        assertEquals(OutlineKeptReason.UNCHANGED, draft.preview.kept.single().reason)
        val before = TestOutlines.milestoneRow(design)

        withAuditCapture { capture ->
            val planBefore = TestPlan.revision()
            val first = owner.applyOutline(w.projectId, draft)
            assertEquals(ok, first.status)
            assertEquals(planBefore + 1, TestPlan.revision(), "also when nothing changed")
            assertEquals(before, TestOutlines.milestoneRow(design), "nothing written to the milestone")
            val applied = first.body<OutlineApplyResponse>()
            assertTrue(applied.created.isEmpty() && applied.updatedIds.isEmpty())
            val line = assertNotNull(capture.events.singleOrNull { it.message == "outline.applied" && it.forProject(w.projectId) })
            assertTrue(line.hasKeyValue("byUserId", w.projectOwner.userId.toLong()) && line.hasKeyValue("number", 1))
            assertTrue(line.hasKeyValue("revisionTo", applied.planRevision))
            assertTrue(line.hasKeyValue("createdIds", "") && line.hasKeyValue("updatedIds", ""))
            assertTrue(capture.events.none { it.message.startsWith("milestone.") && it.hasKeyValue("milestoneId", design.toLong()) })

            val again = owner.getOutline(w.projectId).body<ProjectOutline>()
            val second = owner.applyOutline(w.projectId, again)
            assertEquals(ok, second.status)
            assertEquals(2, second.body<OutlineApplyResponse>().version.number, "every apply freezes a version")
            assertEquals(2, TestOutlines.versionCount(w.projectId))
        }
    }

    @Test
    fun `an apply audits the outline once and each milestone it wrote with the fields of a hand edit`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oar", teams = true)
        val t = w.requireTeams()
        val design = TestPlan.milestone(w.projectId, t.teamId, "Design", 5.0)
        val renamed = TestOutlines.linked(design, name = "Design again")
        val fresh = TestOutlines.fresh("Fresh", t.teamId)
        val draft = w.admin.client.saveOutline(
            w.projectId, listOf(renamed, fresh),
            listOf(TestOutlines.node(1, "One", 1.0, entry = renamed), TestOutlines.node(1, "Two", 2.5, entry = fresh)),
        )
        withAuditCapture { capture ->
            val applied = w.admin.client.applyOutline(w.projectId, draft).body<OutlineApplyResponse>()
            val created = applied.created.single().milestoneId
            val outline = assertNotNull(capture.events.singleOrNull { it.message == "outline.applied" && it.forProject(w.projectId) })
            assertTrue(outline.hasKeyValue("createdIds", created.toString()) && outline.hasKeyValue("updatedIds", design.toString()))
            assertTrue(outline.hasKeyValue("createdCount", 1) && outline.hasKeyValue("updatedCount", 1))
            assertTrue(outline.hasKeyValue("outlineRevisionFrom", draft.revision))
            assertTrue(outline.hasKeyValue("outlineRevisionTo", draft.revision + 1))
            val createdLine = assertNotNull(capture.events.singleOrNull { it.message == "milestone.created" && it.forMilestone(created) })
            assertTrue(createdLine.hasKeyValue("name", "Fresh") && createdLine.hasKeyValue("estimateMd", 2.5))
            assertTrue(createdLine.hasKeyValue("teamId", t.teamId.toLong()) && createdLine.forProject(w.projectId))
            assertTrue(createdLine.hasKeyValue("byUserId", w.admin.userId.toLong()))
            val updatedLine = assertNotNull(capture.events.singleOrNull { it.message == "milestone.updated" && it.forMilestone(design) })
            assertTrue(updatedLine.hasKeyValue("name", "Design again") && updatedLine.hasKeyValue("estimateMd", 1.0))
        }
    }

    @Test
    fun `rescheduling an unlisted milestone after the preview does not stale it`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("oau", teams = true)
        val t = w.requireTeams()
        val owner = w.projectOwner.client
        val design = TestPlan.milestone(w.projectId, t.teamId, "Design", 5.0)
        val early = TestPlan.milestone(w.projectId, t.teamId, "Early", 1.0)
        val late = TestPlan.milestone(w.projectId, t.teamId, "Late", 1.0)
        TestPlan.schedule(early, "2026-11-02", "2026-11-06")
        TestPlan.schedule(late, "2026-11-09", "2026-11-13")
        val entry = TestOutlines.linked(design)
        val draft = owner.saveOutline(w.projectId, listOf(entry), listOf(TestOutlines.node(1, "Leaf", 2.0, entry = entry)))
        assertEquals(listOf(early, late), draft.unlisted.map { it.id })

        TestPlan.schedule(early, "2026-11-16", "2026-11-20")
        val reordered = owner.getOutline(w.projectId).body<ProjectOutline>()
        assertEquals(listOf(late, early), reordered.unlisted.map { it.id }, "the project view's order changed")
        assertEquals(draft.preview.hash, reordered.preview.hash, "a drag changes nothing the apply decides")
        assertEquals(ok, owner.applyOutline(w.projectId, draft).status)
    }
}
