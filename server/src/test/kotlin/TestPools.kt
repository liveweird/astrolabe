package ch.nokillswit

import ch.nokillswit.teams.CapacityPoolService
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import java.util.UUID

/**
 * The capacity pool registry (`capacity_pools`, V36) from the test side. The table is GLOBAL, shared state and never empty: the
 * migration seeds the default pool "General", so a test that needs a pool of its own seeds one under a UNIQUE name and removes it in a
 * `finally`, and a test that needs ANOTHER default moves the flag for the duration of [withDefault] and puts it back.
 *
 * The fixture writes RAW rows past the service: no registry lock, no cap of 20 active pools, so a test that seeds around the cap (or
 * fills it, `CapacityPoolTest`) cannot make the others' fixtures fail. Rows are soft-deleted, never removed (a project, a milestone or a
 * period may still name one).
 */
object TestPools {
    val service: CapacityPoolService by lazy { CapacityPoolService(sharedDatabaseForTests()) }

    /** A unique pool name: [prefix] and eight characters of a UUID (a pool name is at most 100 characters). */
    fun name(prefix: String): String = "$prefix-${UUID.randomUUID().toString().substring(0, 8)}"

    /** Inserts an ACTIVE, non-default pool and answers its id. */
    fun seed(name: String = name("pool"), description: String? = null): UInt = PostgresTestSupport.connect().use { c ->
        c.prepareStatement(
            "INSERT INTO capacity_pools (\"name\", description, created_at, updated_at) VALUES (?, ?, 1, 1) RETURNING id",
        ).use { st ->
            st.setString(1, name)
            st.setString(2, description)
            st.executeQuery().use { rs ->
                rs.next()
                rs.getInt(1).toUInt()
            }
        }
    }

    /** Soft-deletes a pool if it is still active (a `finally` cleanup: the test may already have deleted it through the API). */
    fun remove(id: UInt) {
        PostgresTestSupport.connect().use { c ->
            c.prepareStatement("UPDATE capacity_pools SET marked_as_deleted = TRUE WHERE id = ? AND NOT is_default").use {
                it.setInt(1, id.toInt())
                it.executeUpdate()
            }
        }
    }

    /** The id of the ACTIVE default pool. */
    fun defaultId(): UInt = PostgresTestSupport.connect().use { c ->
        c.createStatement().use { st ->
            st.executeQuery("SELECT id FROM capacity_pools WHERE is_default AND NOT marked_as_deleted").use { rs ->
                rs.next()
                rs.getInt(1).toUInt()
            }
        }
    }

    /** How many ACTIVE pools the registry holds right now. */
    fun activeCount(): Int = PostgresTestSupport.connect().use { c ->
        c.createStatement().use { st ->
            st.executeQuery("SELECT count(*) FROM capacity_pools WHERE NOT marked_as_deleted").use { rs ->
                rs.next()
                rs.getInt(1)
            }
        }
    }

    /** Runs [block] with [id] as the default pool and puts the previous default back afterwards. */
    suspend fun <T> withDefault(id: UInt, block: suspend () -> T): T {
        val previous = defaultId()
        moveDefault(id)
        return try {
            block()
        } finally {
            // NonCancellable: a cancelled test (the 60 s limit) must still restore the default, or every later test reads another one.
            withContext(NonCancellable) { moveDefault(previous) }
        }
    }

    private fun moveDefault(id: UInt) {
        PostgresTestSupport.connect().use { c ->
            c.autoCommit = false
            try {
                c.createStatement().use { it.executeUpdate("UPDATE capacity_pools SET is_default = FALSE WHERE is_default") }
                val set = c.prepareStatement("UPDATE capacity_pools SET is_default = TRUE WHERE id = ? AND NOT marked_as_deleted").use {
                    it.setInt(1, id.toInt())
                    it.executeUpdate()
                }
                check(set == 1) { "pool $id is not an active pool, so it cannot become the default" }
                c.commit()
            } catch (failure: Throwable) {
                c.rollback() // never leave the registry without a default
                throw failure
            }
        }
    }
}
