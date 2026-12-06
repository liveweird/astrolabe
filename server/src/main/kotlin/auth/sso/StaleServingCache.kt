package ch.nokillswit.auth.sso

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CancellationException

internal const val DEFAULT_MAX_STALE_MILLIS = 24 * 60 * 60 * 1000L
private const val RETRY_INTERVAL_MILLIS = 60 * 1000L

/**
 * A single-flight cache that keeps serving the last good value for [maxStaleMillis] past its [ttlMillis] while the loader fails.
 * Keep [maxStaleMillis] short for what must not outlive its withdrawal (the signing keys).
 */
internal class StaleServingCache<T : Any>(
    private val ttlMillis: Long,
    private val clock: () -> Long,
    private val maxStaleMillis: Long = DEFAULT_MAX_STALE_MILLIS,
    private val loader: suspend () -> T,
) {
    private data class Entry<T>(val value: T, val loadedAt: Long)
    private sealed interface Outcome<out T> {
        data class Loaded<T>(val value: T) : Outcome<T>
        data class Failed(val cause: Exception) : Outcome<Nothing>
        data object Abandoned : Outcome<Nothing>
    }

    private val lock = Any()
    private var entry: Entry<T>? = null
    private var lastAttempt = Long.MIN_VALUE / 2
    private var flight: CompletableDeferred<Outcome<T>>? = null

    suspend fun get(wantFresh: (T) -> Boolean = { false }): T {
        while (true) {
            val now = clock()
            val decision = synchronized(lock) {
                val current = entry
                val age = current?.let { now - it.loadedAt }
                if (current != null && age != null && age < ttlMillis && !wantFresh(current.value)) return current.value
                val fallback = current?.takeIf { age != null && age < ttlMillis + maxStaleMillis }?.value
                flight?.let { return@synchronized Triple(false, it, fallback) }
                if (fallback != null && now - lastAttempt < RETRY_INTERVAL_MILLIS) return fallback
                val created = CompletableDeferred<Outcome<T>>()
                flight = created
                lastAttempt = now
                Triple(true, created, fallback)
            }
            val (leader, currentFlight, fallback) = decision
            if (!leader) when (val outcome = currentFlight.await()) {
                is Outcome.Loaded -> return outcome.value
                is Outcome.Failed -> return fallback ?: throw outcome.cause
                Outcome.Abandoned -> continue
            }
            var outcome: Outcome<T> = Outcome.Abandoned
            try {
                val loaded = loader()
                synchronized(lock) { entry = Entry(loaded, clock()) }
                outcome = Outcome.Loaded(loaded)
                return loaded
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                outcome = Outcome.Failed(failure)
                return fallback ?: throw failure
            } finally {
                // Whatever ended the load (a value, a failure, a cancellation or an Error) releases the flight and wakes its waiters.
                synchronized(lock) { flight = null }
                currentFlight.complete(outcome)
            }
        }
    }
}
