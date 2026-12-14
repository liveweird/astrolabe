package ch.nokillswit

import ch.nokillswit.infra.time.WorkingCalendar
import ch.nokillswit.planning.ChainRef
import ch.nokillswit.planning.CriticalChain
import ch.nokillswit.planning.CriticalPathResult
import ch.nokillswit.planning.CriticalPathsLoad
import ch.nokillswit.planning.DaySpan
import ch.nokillswit.planning.DependencyType
import ch.nokillswit.planning.DrivenPage
import ch.nokillswit.planning.EndpointKind
import ch.nokillswit.planning.EndpointRef
import ch.nokillswit.planning.MilestoneFactRow
import ch.nokillswit.planning.PlanLinkFact
import ch.nokillswit.planning.PlanMilestoneFact
import ch.nokillswit.planning.TeamCriticalChain
import ch.nokillswit.planning.TeamDrivenProject
import ch.nokillswit.planning.teamCriticalChain
import ch.nokillswit.planning.withDriven
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject

/**
 * The pure assembly of the team view's `criticalChain` block (`teamCriticalChain`): the union of the per-project chains, one member
 * per kind and id (`hops` the minimum, `chainOf` the union, ascending), the order, both caps and "every link's ends are listed
 * members". Hand-built [CriticalPathsLoad]s: no kernel, no database. Projects 1 and 2 are the team's; project 9 holds the members.
 */
class TeamCriticalChainTest {
    private fun ms(id: UInt) = EndpointRef(EndpointKind.MILESTONE, id)

    private fun fact(id: UInt, project: UInt = 9u, start: String = "2027-02-01", end: String = start) =
        PlanMilestoneFact(id, project, 5u, DaySpan(LocalDate.parse(start), LocalDate.parse(end)))

    private fun row(id: UInt, name: String = "m$id", team: String = "Team Five", project: UInt = 9u, start: String = "2027-02-01") =
        MilestoneFactRow(fact(id, project, start), team, name)

    private fun link(id: UInt, pred: EndpointRef, succ: EndpointRef) = PlanLinkFact(id, pred, succ, DependencyType.FS, 0)

    private fun chain(members: List<Pair<EndpointRef, Int>>, vararg links: UInt) =
        CriticalPathResult.EMPTY.copy(chain = CriticalChain(members.map { ChainRef(it.first, it.second) }, links.toSet()))

    private fun load(
        results: Map<UInt, CriticalPathResult>,
        rows: List<MilestoneFactRow>,
        links: List<PlanLinkFact> = emptyList(),
    ) = CriticalPathsLoad(results, rows, mapOf(1u to "Alpha", 2u to "Beta", 9u to "Gamma", 8u to "Delta"), links)

    @Test
    fun `nothing on any chain is an empty block, not truncated`() {
        val block = teamCriticalChain(load(mapOf(1u to CriticalPathResult.EMPTY), emptyList()), 100, 500)
        assertEquals(emptyList(), block.members)
        assertEquals(emptyList(), block.links)
        assertFalse(block.truncated)
        assertEquals(emptyList(), teamCriticalChain(CriticalPathsLoad.EMPTY, 100, 500).members)
    }

    @Test
    fun `a member on two projects' chains is one row - the fewest hops, both projects ascending, its link once`() {
        val results = mapOf(
            2u to chain(listOf(ms(10u) to 1, ms(11u) to 2), 201u),
            1u to chain(listOf(ms(10u) to 3), 201u),
        )
        val block = teamCriticalChain(load(results, listOf(row(10u), row(11u)), listOf(link(201u, ms(11u), ms(10u)))), 100, 500)
        assertEquals(listOf(10u to 1, 11u to 2), block.members.map { it.id to it.hops })
        assertEquals(listOf(1u, 2u), block.members.first().chainOf)
        assertEquals(listOf(2u), block.members.last().chainOf)
        assertEquals(listOf(201u), block.links.map { it.id })
        assertFalse(block.truncated)
    }

    @Test
    fun `a member row names its team and project and carries its stored dates, and a project member its derived span`() {
        val rows = listOf(row(10u, name = "Design", start = "2027-02-08"), row(11u, project = 8u, start = "2027-02-01"))
        val results = mapOf(1u to chain(listOf(ms(10u) to 1, EndpointRef(EndpointKind.PROJECT, 8u) to 1)))
        val block = teamCriticalChain(load(results, rows), 100, 500)
        val milestone = block.members.single { it.kind == EndpointKind.MILESTONE }
        assertEquals(
            listOf("Design", "Team Five", "Gamma", "2027-02-08", "2027-02-08"),
            listOf(milestone.name, milestone.teamName, milestone.projectName, milestone.startDate, milestone.endDate),
        )
        assertEquals(5u to 9u, milestone.teamId to milestone.projectId)
        val project = block.members.single { it.kind == EndpointKind.PROJECT }
        assertEquals(listOf("Delta", 8u, "Delta"), listOf(project.name, project.projectId, project.projectName))
        assertEquals(null to null, project.teamId to project.teamName, "a whole project has no team")
        assertEquals("2027-02-01" to "2027-02-01", project.startDate to project.endDate, "the derived span of its scheduled milestones")
    }

    @Test
    fun `the order is hops, start, end, name case-insensitively, kind, id`() {
        val rows = listOf(
            row(1u, name = "b", start = "2027-02-08"), row(2u, name = "B", start = "2027-02-08"), row(3u, name = "a", start = "2027-02-15"),
            row(4u, name = "z", start = "2027-02-01"), row(5u, name = "c", start = "2027-03-01"),
        )
        val members = listOf(ms(5u) to 2, ms(4u) to 2, ms(3u) to 1, ms(2u) to 1, ms(1u) to 1)
        val block = teamCriticalChain(load(mapOf(1u to chain(members)), rows), 100, 500)
        // hops 1: the 02-08 pair (b before B only by id: equal when folded), then 02-15; hops 2: 02-01 before 03-01.
        assertEquals(listOf(1u, 2u, 3u, 4u, 5u), block.members.map { it.id })
    }

    @Test
    fun `the member cap keeps every nearer member, cuts the far end, drops the links that lost an end and says so`() {
        // A chain m5 -> m4 -> m3 -> m2 -> m1 (m1 nearest to the team): hops 1 to 5, links 101 (m2, m1) to 104 (m5, m4).
        val rows = (1u..5u).map { row(it) }
        val members = (1u..5u).map { ms(it) to it.toInt() }
        val links = (1u..4u).map { link(100u + it, ms(it + 1u), ms(it)) }
        val result = chain(members, 101u, 102u, 103u, 104u)
        val block = teamCriticalChain(load(mapOf(1u to result), rows, links), maxMembers = 3, maxLinks = 500)
        assertEquals(listOf(1u, 2u, 3u), block.members.map { it.id }, "the nearest three")
        assertEquals(listOf(1, 2, 3), block.members.map { it.hops })
        assertTrue(block.truncated)
        val listed = block.members.map { EndpointRef(it.kind, it.id) }.toSet()
        assertTrue(block.links.all { it.predecessor in listed && it.successor in listed }, "every link's ends are listed members")
        assertEquals(listOf(101u, 102u), block.links.map { it.id }, "only the links between two kept members, nearest first")
    }

    @Test
    fun `the link cap keeps the nearest links first and says so, and a link with an end outside the members is never listed`() {
        val rows = (1u..4u).map { row(it) }
        val members = listOf(ms(1u) to 1, ms(2u) to 1, ms(3u) to 2, ms(4u) to 2)
        val links = listOf(
            link(105u, ms(3u), ms(4u)), link(104u, ms(1u), ms(2u)), link(103u, ms(2u), ms(3u)),
            link(106u, ms(4u), ms(77u)), // an end that is the team's own milestone: no member
        )
        val result = chain(members, 103u, 104u, 105u, 106u)
        val roomy = teamCriticalChain(load(mapOf(1u to result), rows, links), maxMembers = 100, maxLinks = 500)
        assertEquals(listOf(104u, 103u, 105u), roomy.links.map { it.id }, "the larger of the ends' hops (1, 2, 2), then the id")
        assertFalse(roomy.truncated, "link 106 names a milestone that is no member: that is not a cut")
        val cut = teamCriticalChain(load(mapOf(1u to result), rows, links), maxMembers = 100, maxLinks = 2)
        assertEquals(listOf(104u, 103u), cut.links.map { it.id })
        assertTrue(cut.truncated)
    }

    private fun driven(
        driven: Map<UInt, List<UInt>>,
        names: Map<UInt, String>,
        maxProjects: Int = 100,
        maxPairs: Int = 1_000,
    ) = teamCriticalChain(CriticalPathsLoad(emptyMap(), emptyList(), names, emptyList(), driven), 100, 500, maxProjects, maxPairs)

    @Test
    fun `driven projects are ordered by name case-insensitively then id, their milestone ids ascending`() {
        val names = mapOf(1u to "beta", 2u to "Alpha", 3u to "alpha", 4u to "Zulu")
        val block = driven(mapOf(4u to listOf(7u), 1u to listOf(9u, 3u), 3u to listOf(5u), 2u to listOf(8u, 6u)), names)
        assertEquals(listOf(2u, 3u, 1u, 4u), block.drivenProjects?.map { it.projectId })
        assertEquals(listOf("Alpha", "alpha", "beta", "Zulu"), block.drivenProjects?.map { it.projectName })
        assertEquals(listOf(listOf(6u, 8u), listOf(5u), listOf(3u, 9u), listOf(7u)), block.drivenProjects?.map { it.milestoneIds })
        assertEquals(null, block.drivenTruncated)
    }

    @Test
    fun `nothing driven leaves both keys out of the block, byte for byte`() {
        val block = driven(emptyMap(), mapOf(1u to "Alpha"))
        assertEquals(null, block.drivenProjects)
        assertEquals(null, block.drivenTruncated)
        val json = Json { encodeDefaults = true }.encodeToString(TeamCriticalChain.serializer(), block)
        assertEquals("""{"members":[],"links":[],"truncated":false}""", json)
    }

    @Test
    fun `the project cap cuts the far end in order and says so, and exactly the cap is no cut`() {
        val names = mapOf(1u to "A", 2u to "B", 3u to "C")
        val all = mapOf(3u to listOf(1u), 1u to listOf(1u), 2u to listOf(1u))
        val cut = driven(all, names, maxProjects = 2)
        assertEquals(listOf(1u, 2u), cut.drivenProjects?.map { it.projectId })
        assertEquals(true, cut.drivenTruncated)
        val exact = driven(all, names, maxProjects = 3)
        assertEquals(3, exact.drivenProjects?.size)
        assertEquals(null, exact.drivenTruncated)
        val none = driven(all, names, maxProjects = 0)
        assertEquals(null, none.drivenProjects)
        assertEquals(true, none.drivenTruncated, "everything was cut: the flag is the only key")
    }

    @Test
    fun `the pair cap cuts inside a project and drops the rest, and exactly the cap is no cut`() {
        val names = mapOf(1u to "A", 2u to "B")
        val all = mapOf(1u to listOf(1u, 2u, 3u), 2u to listOf(4u, 5u))
        val inside = driven(all, names, maxPairs = 4)
        assertEquals(listOf(listOf(1u, 2u, 3u), listOf(4u)), inside.drivenProjects?.map { it.milestoneIds })
        assertEquals(true, inside.drivenTruncated)
        val exact = driven(all, names, maxPairs = 5)
        assertEquals(listOf(listOf(1u, 2u, 3u), listOf(4u, 5u)), exact.drivenProjects?.map { it.milestoneIds })
        assertEquals(null, exact.drivenTruncated)
        val boundary = driven(all, names, maxPairs = 3)
        assertEquals(listOf(1u), boundary.drivenProjects?.map { it.projectId }, "a project with no room left is dropped whole")
        assertEquals(true, boundary.drivenTruncated)
    }

    @Test
    fun `the driven list and the chain are independent - the chain's own flag is untouched by a driven cut`() {
        val names = mapOf(1u to "A", 2u to "B")
        val block = driven(mapOf(1u to listOf(1u), 2u to listOf(1u)), names, maxProjects = 1)
        assertFalse(block.truncated)
        assertTrue(block.drivenTruncated == true)
    }

    private fun withStart(
        driven: Map<UInt, List<UInt>>,
        byStart: Set<UInt>,
        names: Map<UInt, String>,
        maxProjects: Int = 100,
        maxPairs: Int = 1_000,
    ) = TeamCriticalChain(emptyList(), emptyList(), false).withDriven(driven, names, maxProjects, maxPairs, byStart)

    @Test
    fun `a project the start drives is a row with the flag, a start-only row has no milestone ids, others carry no flag`() {
        val names = mapOf(1u to "A", 2u to "B", 3u to "C")
        val block = withStart(mapOf(1u to listOf(5u, 4u), 3u to listOf(6u)), setOf(1u, 2u), names)
        assertEquals(
            listOf(
                TeamDrivenProject(1u, "A", listOf(4u, 5u), true),
                TeamDrivenProject(2u, "B", emptyList(), true),
                TeamDrivenProject(3u, "C", listOf(6u), null),
            ),
            block.drivenProjects,
            "keys are the union, by name, ids ascending, the flag only where the start drives",
        )
        assertEquals(null, block.drivenTruncated)
        val json = Json { encodeDefaults = true }
        assertEquals(
            """{"projectId":2,"projectName":"B","milestoneIds":[],"drivenByStart":true}""",
            json.encodeToString(TeamDrivenProject.serializer(), TeamDrivenProject(2u, "B", emptyList(), true)),
        )
        assertEquals(
            """{"projectId":3,"projectName":"C","milestoneIds":[6]}""",
            json.encodeToString(TeamDrivenProject.serializer(), TeamDrivenProject(3u, "C", listOf(6u))),
            "the flag is absent, never false or null",
        )
    }

    @Test
    fun `the start costs one pair and is kept first, and exactly the cap is no cut`() {
        val names = mapOf(1u to "A", 2u to "B")
        val driven = mapOf(1u to listOf(1u, 2u, 3u))
        val byStart = setOf(1u, 2u)
        val exact = withStart(driven, byStart, names, maxPairs = 5)
        assertEquals(listOf(listOf(1u, 2u, 3u), emptyList()), exact.drivenProjects?.map { it.milestoneIds }, "4 + 1 pairs")
        assertEquals(null, exact.drivenTruncated)
        val inside = withStart(driven, byStart, names, maxPairs = 3)
        assertEquals(listOf(listOf(1u, 2u)), inside.drivenProjects?.map { it.milestoneIds }, "the start took the first of three")
        assertEquals(listOf(true), inside.drivenProjects?.map { it.drivenByStart }, "A keeps its start; B has no room and is dropped")
        assertEquals(true, inside.drivenTruncated)
        val only = withStart(driven, byStart, names, maxPairs = 1)
        assertEquals(listOf(TeamDrivenProject(1u, "A", emptyList(), true)), only.drivenProjects, "the start alone, no milestone")
        assertEquals(true, only.drivenTruncated)
        val none = withStart(driven, byStart, names, maxPairs = 0)
        assertEquals(null, none.drivenProjects)
        assertEquals(true, none.drivenTruncated)
    }

    @Test
    fun `a start-only row costs one pair, and the project cap counts it like any row`() {
        val names = mapOf(1u to "A", 2u to "B", 3u to "C")
        val all = withStart(emptyMap(), setOf(1u, 2u, 3u), names, maxPairs = 3)
        assertEquals(3, all.drivenProjects?.size)
        assertEquals(null, all.drivenTruncated, "three rows, three pairs: exactly the cap")
        val fewerPairs = withStart(emptyMap(), setOf(1u, 2u, 3u), names, maxPairs = 2)
        assertEquals(listOf(1u, 2u), fewerPairs.drivenProjects?.map { it.projectId })
        assertEquals(true, fewerPairs.drivenTruncated)
        val fewerProjects = withStart(emptyMap(), setOf(1u, 2u, 3u), names, maxProjects = 2)
        assertEquals(listOf(1u, 2u), fewerProjects.drivenProjects?.map { it.projectId })
        assertEquals(true, fewerProjects.drivenTruncated)
    }

    @Test
    fun `without a start the rows and the cuts are what they were`() {
        val names = mapOf(1u to "A", 2u to "B")
        val all = mapOf(1u to listOf(1u, 2u, 3u), 2u to listOf(4u, 5u))
        assertEquals(driven(all, names, maxPairs = 4), withStart(all, emptySet(), names, maxPairs = 4))
    }

    // --- the driven chain (2.9.0) --------------------------------------------------------------------------------------------------------

    private fun week(n: Int) = LocalDate.parse("2027-02-01").plusWeeks(n.toLong()).let { it to it.plusDays(4) }

    private fun placed(id: UInt, project: UInt, week: Int) =
        week(week).let { (start, end) -> MilestoneFactRow(PlanMilestoneFact(id, project, 5u, DaySpan(start, end)), "Team Five", "m$id") }

    /**
     * The page owns milestones 1 (week 0) and 2 (week 2) of project 1; project 9 holds 11..14 in weeks 1, 2, 3, 4 and 14 ends it.
     * Links 101 (1 -> 11), 102 (11 -> 12), 103 (12 -> 13), 104 (13 -> 14) and 105 (2 -> 13) are all tight finish-to-start.
     */
    private val drivenRows = listOf(
        placed(1u, 1u, 0), placed(2u, 1u, 2), placed(11u, 9u, 1), placed(12u, 9u, 2), placed(13u, 9u, 3), placed(14u, 9u, 4),
    )
    private val drivenLinks = listOf(
        link(101u, ms(1u), ms(11u)), link(102u, ms(11u), ms(12u)), link(103u, ms(12u), ms(13u)), link(104u, ms(13u), ms(14u)),
        link(105u, ms(2u), ms(13u)),
    )

    private val drivenPage = DrivenPage(WorkingCalendar.MON_FRI, setOf(1u, 2u))

    private fun drivenLoad(results: Map<UInt, CriticalPathResult> = emptyMap(), page: DrivenPage? = drivenPage) =
        CriticalPathsLoad(results, drivenRows, mapOf(1u to "Alpha", 9u to "Gamma"), drivenLinks, mapOf(9u to listOf(1u, 2u)), page)

    @Test
    fun `the driven chain lists the entities between, the links between two of them and the page's own links by id`() {
        val chain = assertNotNull(teamCriticalChain(drivenLoad(), 100, 500).drivenChain)
        assertEquals(listOf(11u, 13u, 12u, 14u), chain.members.map { it.id }, "hops 1 by start date (13 is next to driver 2), then 2")
        assertEquals(listOf(1, 1, 2, 2), chain.members.map { it.hops })
        assertEquals(listOf(listOf(9u)), chain.members.map { it.chainOf }.distinct())
        assertEquals(listOf(102u, 103u, 104u), chain.links.map { it.id }.sorted())
        assertEquals(listOf(101u, 105u), chain.dependencyIds)
        assertFalse(chain.truncated)
    }

    @Test
    fun `the driven chain has its own caps - the nearest members and links stay, the flag says so, exactly the caps is no cut`() {
        val members = assertNotNull(teamCriticalChain(drivenLoad(), 1, 500).drivenChain)
        assertEquals(listOf(11u), members.members.map { it.id })
        assertEquals(emptyList(), members.links, "every link lost an end")
        assertEquals(listOf(101u), members.dependencyIds, "105 reaches 13, which was cut")
        assertTrue(members.truncated)
        val links = assertNotNull(teamCriticalChain(drivenLoad(), 100, 1).drivenChain)
        assertEquals(4, links.members.size)
        assertEquals(1, links.links.size)
        assertTrue(links.truncated)
        val exact = assertNotNull(teamCriticalChain(drivenLoad(), 4, 3).drivenChain)
        assertFalse(exact.truncated)
        val none = assertNotNull(teamCriticalChain(drivenLoad(), 0, 0).drivenChain)
        assertEquals(emptyList(), none.members)
        assertEquals(emptyList(), none.dependencyIds)
        assertTrue(none.truncated, "a block cut empty still says so")
    }

    @Test
    fun `the chain block's caps and keys are not touched by the driven chain`() {
        val plain = teamCriticalChain(drivenLoad(page = null), 2, 1)
        val with = teamCriticalChain(drivenLoad(), 2, 1)
        assertEquals(plain.copy(drivenChain = null), with.copy(drivenChain = null))
        assertEquals(null, plain.drivenChain)
        assertEquals(listOf(9u), with.drivenProjects?.map { it.projectId })
    }

    @Test
    fun `a project the team works on is left out, and with nothing else left the key is absent`() {
        val worked = teamCriticalChain(drivenLoad(mapOf(9u to CriticalPathResult.EMPTY)), 100, 500)
        assertEquals(listOf(9u), worked.drivenProjects?.map { it.projectId }, "still listed as driven")
        assertEquals(null, worked.drivenChain)
    }

    @Test
    fun `nothing driven or no page leaves the block's bytes as they were, and the key follows drivenTruncated when there is one`() {
        val json = Json { encodeDefaults = true }
        val empty = CriticalPathsLoad(emptyMap(), emptyList(), emptyMap(), emptyList(), emptyMap(), drivenPage)
        val none = teamCriticalChain(empty, 100, 500)
        assertEquals("""{"members":[],"links":[],"truncated":false}""", json.encodeToString(TeamCriticalChain.serializer(), none))
        val without = json.encodeToString(TeamCriticalChain.serializer(), teamCriticalChain(drivenLoad(page = null), 100, 500))
        assertFalse(without.contains("drivenChain"))
        val keys = json.parseToJsonElement(json.encodeToString(TeamCriticalChain.serializer(), teamCriticalChain(drivenLoad(), 100, 500)))
        assertEquals(listOf("members", "links", "truncated", "drivenProjects", "drivenChain"), keys.jsonObject.keys.toList())
        val chainKeys = keys.jsonObject.getValue("drivenChain").jsonObject.keys.toList()
        assertEquals(listOf("members", "links", "dependencyIds", "truncated"), chainKeys)
    }
}
