package ch.nokillswit

import ch.nokillswit.flow.CapacityAcknowledgeServiceKey
import ch.nokillswit.flow.FlowConnectionRequest
import ch.nokillswit.flow.FlowConnectionResponse
import ch.nokillswit.planning.HolidayPreset
import ch.nokillswit.planning.HolidayPresetRequest
import ch.nokillswit.planning.HolidayPresetResponse
import ch.nokillswit.planning.HolidayWriteListener
import ch.nokillswit.planning.HolidayWriteListeners
import ch.nokillswit.planning.HolidayWriteTrail
import ch.nokillswit.planning.PublicHolidayCreateRequest
import ch.nokillswit.planning.PublicHolidayService
import ch.nokillswit.planning.PublicHolidayResponse
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.statement.HttpResponse
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlin.test.AfterTest
import kotlin.test.assertFailsWith
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * 2.3.1: a public-holiday write and a connection's time-zone edit also change the capacity comparison, so they end the acknowledgement
 * of a row they bring in line exactly as a capacity write does (`flow-sync.md` "The capacity write's prune"): "in line and back" leaves
 * the same difference OPEN. The world is `CapacityAcknowledgePruneTest`'s (S1..S3 of 2049, day-two figures: S2 Flow 30, S3 Flow 48).
 */
class CapacityAcknowledgeCalendarPruneTest {
    private val mirrors = mutableListOf<ScriptedFlowMirror>()
    private val holidays = mutableListOf<UInt>()

    @AfterTest
    fun cleanUp() {
        runBlocking { withContext(NonCancellable) { holidays.forEach { TestHolidays.remove(it) } } }
        holidays.clear()
        mirrors.forEach { it.cleanUp() }
        mirrors.clear()
        removeFlowFixtureRows(CAPACK_PREFIX)
    }

    private suspend fun ApplicationTestBuilder.dayTwo(label: String): CapAckWorld = capAckWorld(label, mirrors).also { it.refresh() }

    private fun clearedLines(audit: LogCapture) = audit.events.filter { it.message == "flow.capacity_acknowledgements_cleared" }

    private fun keyValues(event: ch.qos.logback.classic.spi.ILoggingEvent, vararg expected: Pair<String, Any>) {
        for ((key, value) in expected) assertTrue(event.hasKeyValue(key, value), "$key=$value in ${event.keyValuePairs}")
    }

    private suspend fun HttpClient.addHoliday(date: String): UInt {
        val response = postJson(HOLIDAYS, PublicHolidayCreateRequest(date, "Calendar prune holiday"))
        assertEquals(HttpStatusCode.Created, response.status)
        return response.body<PublicHolidayResponse>().id.also { holidays += it }
    }

    @Test
    fun `a holiday that brings an acknowledged sprint in line clears its row, via holiday - removed again, the difference reads OPEN`() =
        testApplication {
            val world = dayTwo("capackh1")
            with(world) {
                val admin = w.admin.client
                // Day two: Flow's sprint 2 is 30 man-days. 16.67 a week over its ten working days is +3.34; over nine it is 30.01 = Flow's.
                assertEquals(HttpStatusCode.NoContent, manager.client.capAckEdit(capAckPeriod(teamId, 2), 16.67).status)
                admin.capAck(bindingId, 2, admin.rowOf(2).fingerprint).capAcknowledgement()
                admin.capAck(bindingId, 3, admin.rowOf(3).fingerprint).capAcknowledgement()

                withAuditCapture { audit ->
                    val holidayId = admin.addHoliday("2049-03-17")
                    assertNull(capAckRow(bindingId, 2), "sprint 2 is in line without that Wednesday: its acknowledgement went")
                    assertNotNull(capAckRow(bindingId, 3), "sprint 3 does not contain the holiday: still listed, still acknowledged")
                    val names = audit.events.map { it.message }.filter { it == "public_holiday.created" || it.startsWith("flow.capacity_") }
                    assertEquals(listOf("public_holiday.created", "flow.capacity_acknowledgements_cleared"), names)
                    val cleared = clearedLines(audit).single()
                    keyValues(
                        cleared,
                        "byUserId" to w.admin.userId.toLong(), "bindingId" to bindingId.toLong(),
                        "connectionId" to mirror.connectionId.toLong(), "count" to 1, "sprintIds" to "2", "via" to "holiday",
                    )
                    assertTrue(cleared.keyValuePairs.none { it.key == "runId" }, "runId is a run's field only")
                    assertEquals(listOf(3L), admin.rowsOf().map { it.detail.sprintId }, "sprint 2 lists no row now")

                    assertEquals(HttpStatusCode.NoContent, admin.delete("$HOLIDAYS/$holidayId").status)
                }
                assertNull(admin.rowOf(2).acknowledgement, "the same difference is OPEN again, not acknowledged")
                assertEquals(1, capAckStored(bindingId))
            }
        }

    @Test
    fun `removing a holiday that brings an acknowledged sprint in line clears its row too`() = testApplication {
        val world = dayTwo("capackh2")
        with(world) {
            val admin = w.admin.client
            val holidayId = admin.addHoliday("2049-03-17")
            // With the Wednesday off Flow's figure is 16.67 a week over nine days (30.01); the plan's 15 a week over nine is 27.00: -3.01.
            assertEquals(HttpStatusCode.NoContent, manager.client.capAckEdit(capAckPeriod(teamId, 2), 15.0).status)
            admin.capAck(bindingId, 2, admin.rowOf(2).fingerprint).capAcknowledgement()
            assertEquals(1, capAckStored(bindingId))

            withAuditCapture { audit ->
                assertEquals(HttpStatusCode.NoContent, admin.delete("$HOLIDAYS/$holidayId").status)
                assertNull(capAckRow(bindingId, 2), "ten working days again: 15 a week is Flow's 30 - in line")
                val names = audit.events.map { it.message }.filter { it == "public_holiday.deleted" || it.startsWith("flow.capacity_") }
                assertEquals(listOf("public_holiday.deleted", "flow.capacity_acknowledgements_cleared"), names)
                keyValues(clearedLines(audit).single(), "sprintIds" to "2", "via" to "holiday", "byUserId" to w.admin.userId.toLong())
            }
        }
    }

    @Test
    fun `a holiday that leaves the row listed keeps its acknowledgement STALE - nothing is cleared or audited`() = testApplication {
        val world = dayTwo("capackh3")
        with(world) {
            val admin = w.admin.client
            admin.capAck(bindingId, 2, admin.rowOf(2).fingerprint).capAcknowledgement()
            withAuditCapture { audit ->
                admin.addHoliday("2049-03-17") // the plan's 18 a week still differs from Flow's by more than half a man-day
                assertTrue(clearedLines(audit).isEmpty())
            }
            assertEquals(1, capAckStored(bindingId))
            assertEquals(false, admin.rowOf(2).acknowledgement?.current, "still listed, its figures moved: stale")
        }
    }

    @Test
    fun `a connection's time-zone edit that brings an acknowledged sprint in line clears its row, via time_zone`() = testApplication {
        val world = dayTwo("capackz1")
        with(world) {
            val admin = w.admin.client
            addSprintFour()
            assertTrue(admin.rowsOf().isEmpty(), "Warsaw: sprint 4 (Thursday 17:00 end) has nine working days, the plan carries 25 a week")

            // Kiritimati (UTC+14) is already Friday when sprint 4 ends: ten working days, so the plan's 50 is +5 against Flow's 45.
            assertEquals(HttpStatusCode.NoContent, admin.putZone(mirror.connectionId, KIRITIMATI).status)
            assertEquals(listOf(4L), admin.rowsOf().map { it.detail.sprintId })
            admin.capAck(bindingId, 4, admin.rowOf(4).fingerprint).capAcknowledgement()

            withAuditCapture { audit ->
                assertEquals(HttpStatusCode.NoContent, admin.putZone(mirror.connectionId, "Europe/Warsaw").status)
                assertNull(capAckRow(bindingId, 4), "in line again: the acknowledgement went with the zone edit")
                val names = audit.events.map { it.message }.filter { it == "flow.connection_updated" || it.startsWith("flow.capacity_") }
                assertEquals(listOf("flow.connection_updated", "flow.capacity_acknowledgements_cleared"), names)
                keyValues(
                    clearedLines(audit).single(),
                    "byUserId" to w.admin.userId.toLong(), "bindingId" to bindingId.toLong(),
                    "connectionId" to mirror.connectionId.toLong(), "count" to 1, "sprintIds" to "4", "via" to "time_zone",
                )
            }
            assertEquals(HttpStatusCode.NoContent, admin.putZone(mirror.connectionId, KIRITIMATI).status)
            assertNull(admin.rowOf(4).acknowledgement, "the same difference is OPEN, not acknowledged")
            assertEquals(0, capAckStored(bindingId))
        }
    }

    @Test
    fun `a connection edit that keeps the zone prunes nothing and audits no cleared line`() = testApplication {
        val world = dayTwo("capackz2")
        with(world) {
            val admin = w.admin.client
            admin.capAck(bindingId, 2, admin.rowOf(2).fingerprint).capAcknowledgement()
            withAuditCapture { audit ->
                assertEquals(HttpStatusCode.NoContent, admin.putZone(mirror.connectionId, "Europe/Warsaw", pollMinutes = 61).status)
                assertTrue(clearedLines(audit).isEmpty())
            }
            assertEquals(1, capAckStored(bindingId))
        }
    }

    @Test
    fun `one holiday write clears every binding it brings in line, one cleared line each - on one connection or two`() = testApplication {
        val world = capAckWorld("capackh4", mirrors)
        with(world) {
            val admin = w.admin.client
            val billing = w.requireTeams().otherManager.client
            val s2 = ciSprint(2, "S2", "2049-03-15", "2049-03-26", "30")
            val b5 = ciSprint(5, "B5", "2049-03-15", "2049-03-26", "30")
            mirror.refresh(flowTeamDoc(1, flowName, sprints = listOf(s2)), flowTeamDoc(2, "Billing", sprints = listOf(b5)))
            val applied = billing.ciApply(billingBindingId, ciBodyOf(billing.ciPreviewOf(billingBindingId)))
            assertEquals(HttpStatusCode.OK, applied.status)
            // Both teams carry 16.67 a week over sprints Flow sizes at 30: in line only without the Wednesday.
            assertEquals(HttpStatusCode.NoContent, manager.client.capAckEdit(capAckPeriod(teamId, 2), 16.67).status)
            assertEquals(HttpStatusCode.NoContent, billing.capAckEdit(capAckPeriod(w.requireTeams().otherTeamId, 5), 16.67).status)
            admin.capAck(bindingId, 2, admin.rowOf(2).fingerprint).capAcknowledgement()
            admin.capAck(billingBindingId, 5, admin.rowOf(5, billingBindingId).fingerprint).capAcknowledgement()

            withAuditCapture { audit ->
                admin.addHoliday("2049-03-17")
                assertEquals(0, capAckStored(bindingId) + capAckStored(billingBindingId))
                val lines = clearedLines(audit)
                assertEquals(
                    setOf(bindingId to "2", billingBindingId to "5"),
                    lines.map { line -> line.keyValuePairs.first { it.key == "bindingId" }.value.toString().toUInt() to
                        line.keyValuePairs.first { it.key == "sprintIds" }.value.toString() }.toSet(),
                )
                assertTrue(lines.all { it.hasKeyValue("via", "holiday") && it.hasKeyValue("byUserId", w.admin.userId.toLong()) })
            }
        }
    }

    @Test
    fun `the preset clears what a date it adds brings in line, and one that adds nothing prunes and audits nothing`() = testApplication {
        val world = capAckWorld("capackh5", mirrors)
        with(world) {
            val admin = w.admin.client
            // Sprint 4 is the week of Easter Monday 2049-04-19 (Warsaw): five working days, four with the holiday the Polish preset adds.
            val sprints = listOf(
                ciSprint(1, "S1", "2049-03-01", "2049-03-12", "40"),
                ciSprint(2, "S2", "2049-03-15", "2049-03-26", "36"),
                ciSprint(3, "S3", "2049-03-29", "2049-04-09", "44"),
                ciSprint(4, "S4", "2049-04-19", "2049-04-23", "20"),
            )
            mirror.refresh(flowTeamDoc(1, flowName, sprints = sprints), flowTeamDoc(2, "Billing"))
            assertEquals(HttpStatusCode.OK, manager.client.ciApply(bindingId, ciBodyOf(manager.client.ciPreviewOf(bindingId))).status)
            // 25 a week: 25 over five days against Flow's 20 (+5); over four days (Flow then says 25 a week) 20 against 20.
            assertEquals(HttpStatusCode.NoContent, manager.client.capAckEdit(capAckPeriod(teamId, 4), 25.0).status)
            admin.capAck(bindingId, 4, admin.rowOf(4).fingerprint).capAcknowledgement()
            // Sprint 3 deviates for a reason no holiday touches: its acknowledgement must outlive both presets.
            assertEquals(HttpStatusCode.NoContent, manager.client.capAckEdit(capAckPeriod(teamId, 3), 30.0).status)
            admin.capAck(bindingId, 3, admin.rowOf(3).fingerprint).capAcknowledgement()

            withAuditCapture { audit ->
                val first = admin.postJson(HOLIDAYS_PRESET, HolidayPresetRequest(HolidayPreset.POLISH, 2049))
                assertEquals(HttpStatusCode.OK, first.status)
                first.body<HolidayPresetResponse>().added.forEach { holidays += it.id }
                assertNull(capAckRow(bindingId, 4), "Easter Monday is in sprint 4: in line, the acknowledgement went")
                val names = audit.events.map { it.message }
                    .filter { it == "public_holiday.preset_applied" || it.startsWith("flow.capacity_") }
                assertEquals(listOf("public_holiday.preset_applied", "flow.capacity_acknowledgements_cleared"), names)
                keyValues(clearedLines(audit).single(), "sprintIds" to "4", "via" to "holiday")
            }
            assertEquals(1, capAckStored(bindingId), "sprint 3's acknowledgement survived the first preset")
            withAuditCapture { audit ->
                val again = admin.postJson(HOLIDAYS_PRESET, HolidayPresetRequest(HolidayPreset.POLISH, 2049))
                assertEquals(HttpStatusCode.OK, again.status)
                assertEquals(emptyList(), again.body<HolidayPresetResponse>().added)
                assertTrue(clearedLines(audit).isEmpty())
            }
            assertNotNull(capAckRow(bindingId, 3), "nothing was added: nothing pruned")
        }
    }

    @Test
    fun `the prune rolls back with a holiday write that fails after it`() = testApplication {
        val world = dayTwo("capackh6")
        with(world) {
            val admin = w.admin.client
            assertEquals(HttpStatusCode.NoContent, manager.client.capAckEdit(capAckPeriod(teamId, 2), 16.67).status)
            admin.capAck(bindingId, 2, admin.rowOf(2).fingerprint).capAcknowledgement()
            val acknowledgements = application.attributes[CapacityAcknowledgeServiceKey]
            val listeners = HolidayWriteListeners()
            listeners.register(
                object : HolidayWriteListener {
                    override suspend fun settle(trail: HolidayWriteTrail) {
                        assertEquals(1, acknowledgements.pruneAfterComparisonChange(null).size, "the prune cleared the row")
                    }
                },
            )
            listeners.register(
                object : HolidayWriteListener {
                    override suspend fun settle(trail: HolidayWriteTrail) = error("a later listener fails")
                },
            )
            val failing = PublicHolidayService(sharedDatabaseForTests(), listeners)
            assertFailsWith<IllegalStateException> { failing.create(PublicHolidayCreateRequest("2049-03-17", "Rolled back")) }
            assertNotNull(capAckRow(bindingId, 2), "the deletes went with the write")
            assertTrue(java.time.LocalDate.parse("2049-03-17") !in TestHolidays.dates(), "and so did the holiday")
        }
    }

    /** Sprint 4 (Monday 2049-04-12 to Thursday 04-22) joins the team's document and is imported, so the plan carries Warsaw's figure. */
    private suspend fun CapAckWorld.addSprintFour() {
        val sprints = listOf(
            ciSprint(1, "S1", "2049-03-01", "2049-03-12", "40"),
            ciSprint(2, "S2", "2049-03-15", "2049-03-26", "36"),
            ciSprint(3, "S3", "2049-03-29", "2049-04-09", "44"),
            ciSprint(4, "S4", "2049-04-12", "2049-04-22", "45"),
        )
        mirror.refresh(flowTeamDoc(1, flowName, sprints = sprints), flowTeamDoc(2, "Billing"))
        val applied = manager.client.ciApply(bindingId, ciBodyOf(manager.client.ciPreviewOf(bindingId)))
        assertEquals(HttpStatusCode.OK, applied.status)
    }

    private suspend fun HttpClient.putZone(id: UInt, zone: String, pollMinutes: Int? = null): HttpResponse {
        val current = get("$FB_CONNECTIONS/$id").body<FlowConnectionResponse>()
        val request = FlowConnectionRequest(
            current.name, current.baseUrl, zone, apiToken = null, enabled = current.enabled,
            pollIntervalMinutes = pollMinutes ?: current.pollIntervalMinutes,
        )
        return putJson("$FB_CONNECTIONS/$id", request)
    }

    private companion object {
        const val HOLIDAYS = "/api/v1/public-holidays"
        const val HOLIDAYS_PRESET = "/api/v1/public-holidays/apply-preset"
        const val KIRITIMATI = "Pacific/Kiritimati"
    }
}
