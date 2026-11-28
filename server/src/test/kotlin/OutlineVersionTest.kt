package ch.nokillswit

import ch.nokillswit.planning.OutlineApplyResponse
import ch.nokillswit.planning.OutlineChanges
import ch.nokillswit.planning.OutlineEntryChangeKind
import ch.nokillswit.planning.OutlineEntryDoc
import ch.nokillswit.planning.OutlineNodeChangeKind
import ch.nokillswit.planning.OutlinePriority
import ch.nokillswit.planning.OutlineVersion
import ch.nokillswit.planning.OutlineVersionPageResponse
import ch.nokillswit.planning.ProjectOutline
import io.ktor.client.call.body
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The frozen versions over the wire: the paged list (sort, paging, headers only), one version in full, its changes against the current
 * draft, who may read them and the 404s. The database's freeze triggers are `OutlineMigrationTest`; the pure comparison
 * `OutlineChangeKernelsTest`.
 */
class OutlineVersionTest {
    private val ok = HttpStatusCode.OK

    @Test
    fun `the list pages and sorts the headers, any login reads it and a bad sort or an unknown project is refused`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("ovl", teams = true)
        val t = w.requireTeams()
        val owner = w.projectOwner.client
        val entry = TestOutlines.fresh("Build", t.teamId)
        var draft = owner.saveOutline(w.projectId, listOf(entry), listOf(TestOutlines.node(1, "Leaf", 1.0, entry = entry)))
        val versionIds = mutableListOf<UInt>()
        repeat(3) {
            val applied = owner.applyOutline(w.projectId, draft).body<OutlineApplyResponse>()
            versionIds += applied.version.id
            draft = owner.getOutline(w.projectId).body()
        }
        val reader = w.stranger.client
        val all = reader.getOutlineVersions(w.projectId)
        assertEquals(ok, all.status)
        assertFalse(all.bodyAsText().contains("\"nodes\""), "a header only: the document is never selected")
        val page = all.body<OutlineVersionPageResponse>()
        assertEquals(3L, page.total)
        assertEquals(listOf(1, 2, 3), page.items.map { it.number }, "the default is id ascending")
        assertEquals(versionIds, page.items.map { it.id })
        suspend fun pageOf(query: String) = reader.getOutlineVersions(w.projectId, query).body<OutlineVersionPageResponse>()
        assertEquals(listOf(3, 2, 1), pageOf("?sort=-number").items.map { it.number })
        val second = pageOf("?sort=-createdAt&page=2&pageSize=2")
        assertEquals(1, second.items.size)
        assertEquals(3L, second.total)
        val first = page.items.first()
        assertEquals(w.projectId, first.projectId)
        assertEquals(1, first.createdCount)
        assertEquals(0, page.items[1].createdCount, "the second apply had nothing to create")
        assertEquals(HttpStatusCode.BadRequest, reader.getOutlineVersions(w.projectId, "?sort=document").status)
        assertEquals(HttpStatusCode.BadRequest, reader.getOutlineVersions(w.projectId, "?pageSize=101").status)
        assertEquals(HttpStatusCode.NotFound, reader.getOutlineVersions(999_999u).status)
        val empty = planWorld("ovn")
        assertEquals(0L, empty.stranger.client.getOutlineVersions(empty.projectId).body<OutlineVersionPageResponse>().total)
    }

    @Test
    fun `a version and its changes read for anyone, the changes name every kind, and a gone project hides them`() = testApplication {
        usePostgresTestcontainer()
        val w = planWorld("ovc", teams = true)
        val t = w.requireTeams()
        val design = TestPlan.milestone(w.projectId, t.teamId, "Design", 5.0)
        val owner = w.projectOwner.client
        val e1 = TestOutlines.linked(design)
        val e2 = TestOutlines.fresh("Build", t.teamId)
        val keys = List(5) { TestOutlines.key() }
        val kA = keys[0]
        val k1 = keys[1]
        val k2 = keys[2]
        val kB = keys[3]
        val kR = keys[4]
        val draft = owner.saveOutline(
            w.projectId, listOf(e1, e2),
            listOf(
                TestOutlines.node(1, "A", key = kA),
                TestOutlines.node(2, "A1", 3.0, OutlinePriority.MUST, e1, key = k1),
                TestOutlines.node(2, "A2", 1.5, OutlinePriority.SHOULD, e1, key = k2),
                TestOutlines.node(1, "B", 2.25, OutlinePriority.COULD, e2, key = kB),
                TestOutlines.node(1, "R", 1.0, wontDo = true, key = kR),
            ),
        )
        val version = owner.applyOutline(w.projectId, draft).body<OutlineApplyResponse>().version
        val reader = w.stranger.client
        val frozen = reader.getOutlineVersion(version.id).body<OutlineVersion>()
        assertEquals(version.number, frozen.version.number)
        assertEquals(listOf(kA, k1, k2, kB, kR), frozen.nodes.map { it.key })

        val settled = reader.getOutlineChanges(version.id).body<OutlineChanges>()
        assertTrue(settled.unchanged, "right after the apply the relinked draft reads as the version: ${settled.nodes}")
        assertTrue(settled.nodes.isEmpty() && settled.entries.all { it.kinds.isEmpty() })

        val now = owner.getOutline(w.projectId).body<ProjectOutline>()
        assertEquals(draft.revision, frozen.version.fromRevision, "a version records the draft revision the apply read")
        assertEquals(frozen.version.fromRevision + 1, now.appliedRevision, "the apply leaves the draft one revision above it")
        assertEquals(now.revision, settled.revision)
        assertEquals(frozen.version.fromRevision, settled.fromRevision)
        val newKey = TestOutlines.key()
        val docs = now.entries.map { OutlineEntryDoc(it.key, it.milestoneId, it.name, it.teamId) }
        val edited = listOf(
            TestOutlines.node(1, "B", 2.25, OutlinePriority.COULD, docs[0], key = kB),
            TestOutlines.node(1, "A", key = kA),
            TestOutlines.node(2, "A1", 4.0, OutlinePriority.MUST, docs[0], key = k1),
            TestOutlines.node(2, "A2 renamed", 1.5, OutlinePriority.COULD, docs[0], key = k2),
            TestOutlines.node(1, "N", 1.0, wontDo = true, key = newKey),
        )
        val saved = owner.saveOutline(w.projectId, docs, edited)

        val changes = reader.getOutlineChanges(version.id)
        assertEquals(ok, changes.status)
        val body = changes.body<OutlineChanges>()
        assertFalse(body.unchanged)
        assertEquals(version.id, body.versionId)
        assertEquals(frozen.version.fromRevision, body.fromRevision)
        assertEquals(saved.revision, body.revision, "the draft's own revision now: what the last save left")
        assertEquals(now.appliedRevision, saved.appliedRevision, "an edit moves revision, never appliedRevision")
        val kinds = body.nodes.associate { it.key to it.kinds.toSet() }
        assertEquals(
            mapOf(
                k1 to setOf(OutlineNodeChangeKind.ESTIMATE),
                k2 to setOf(OutlineNodeChangeKind.RENAMED, OutlineNodeChangeKind.PRIORITY),
                kB to setOf(OutlineNodeChangeKind.ASSIGNMENT, OutlineNodeChangeKind.MOVED),
                kA to setOf(OutlineNodeChangeKind.MOVED),
                newKey to setOf(OutlineNodeChangeKind.ADDED),
                kR to setOf(OutlineNodeChangeKind.REMOVED),
            ),
            kinds,
        )
        val renamed = body.nodes.single { it.key == k2 }
        assertEquals("A2" to "A2 renamed", renamed.nameFrom to renamed.nameTo)
        assertEquals(OutlinePriority.SHOULD to OutlinePriority.COULD, renamed.priorityFrom to renamed.priorityTo)
        val byEntry = body.entries.associateBy { it.key }
        assertEquals(setOf(OutlineEntryChangeKind.FIGURES), byEntry.getValue(e1.key).kinds.toSet())
        assertEquals(setOf(OutlineEntryChangeKind.FIGURES), byEntry.getValue(e2.key).kinds.toSet())
        assertEquals(4.5, byEntry.getValue(e1.key).totalFromMd)
        assertEquals(7.75, byEntry.getValue(e1.key).totalToMd)
        assertEquals(2.25 to 0.0, byEntry.getValue(e2.key).let { it.totalFromMd to it.totalToMd })
        assertEquals(3.0, byEntry.getValue(e1.key).figuresFrom?.must)
        assertEquals(4.0, byEntry.getValue(e1.key).figuresTo?.must)

        assertEquals(HttpStatusCode.NotFound, reader.getOutlineVersion(999_999u).status)
        assertEquals(HttpStatusCode.NotFound, reader.getOutlineChanges(999_999u).status)
        PostgresTestSupport.connect().use { c ->
            c.createStatement().use { it.executeUpdate("UPDATE projects SET marked_as_deleted = true WHERE id = ${w.projectId}") }
        }
        assertEquals(HttpStatusCode.NotFound, reader.getOutlineVersion(version.id).status)
        assertEquals(HttpStatusCode.NotFound, reader.getOutlineChanges(version.id).status)
        assertEquals(HttpStatusCode.NotFound, reader.getOutlineVersions(w.projectId).status)
    }
}
