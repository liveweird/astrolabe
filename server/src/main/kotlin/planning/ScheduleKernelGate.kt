package ch.nokillswit.planning

import ch.nokillswit.authz.ServiceBusyException
import io.ktor.util.AttributeKey
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.withContext
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.Semaphore
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

val ScheduleKernelGateKey = AttributeKey<ScheduleKernelGate>("ScheduleKernelGate")

/** The `type` of the `503` that answers a computation refused for want of a free permit (`scheduling.md` "The kernel gate"). */
const val SCHEDULE_BUSY_PROBLEM = "urn:astrolabe:problem:schedule-busy"

/** What a refused client waits before repeating: a run takes about a second, so a few seconds find a permit free again. */
private const val RETRY_AFTER_SECONDS = 3

private const val BUSY_DETAIL = "The schedule computation is busy. Try again in a few seconds."

/**
 * Where the cross-team kernel runs (`scheduling.md` "The kernel gate"): a small dedicated pool of [permits] threads behind [permits]
 * permits, so the CPU-bound placement (seconds on a big plan) never holds a request thread, and at most [permits] of them run at once
 * whatever the request rate (the per-user `schedule-proposal-run` bucket bounds the RATE, not the concurrency). With no free permit
 * [run] answers `503` ([ServiceBusyException], `Retry-After`) at once instead of queueing: a queue of seconds-long runs behind a
 * connection each (the caller's snapshot transaction, or the accept's plan lock) is exactly the saturation this guards against.
 *
 * Only the pure computation moves: the caller keeps its transaction (the same snapshot, the same plan lock for exactly as long as the
 * kernel runs) and hands the kernel immutable inputs it has already read, so the pool never touches the database. As many threads as
 * permits means a permit holder always has a thread. Threads are daemon and time out when idle; [close] ends the pool with the application.
 */
class ScheduleKernelGate(val permits: Int) : AutoCloseable {
    internal val slots = Semaphore(permits)
    private val threads = AtomicInteger()
    private val factory = ThreadFactory { task -> Thread(task, "schedule-kernel-${threads.incrementAndGet()}").apply { isDaemon = true } }
    private val executor = ThreadPoolExecutor(permits, permits, IDLE_SECONDS, TimeUnit.SECONDS, LinkedBlockingQueue(), factory)
        .apply { allowCoreThreadTimeOut(true) }
    private val dispatcher = executor.asCoroutineDispatcher()

    init {
        require(permits >= 1) { "the schedule kernel needs at least one permit" }
    }

    /**
     * Runs [block] on the gate's pool under one permit and answers its value; the permit is released when the block has ended, also
     * when the caller was cancelled meanwhile (the block does not stop, so its permit must not come back before it does).
     *
     * @throws ServiceBusyException when every permit is taken (nothing ran)
     */
    suspend fun <T> run(block: () -> T): T {
        if (!slots.tryAcquire()) {
            throw ServiceBusyException(BUSY_DETAIL, SCHEDULE_BUSY_PROBLEM, RETRY_AFTER_SECONDS)
        }
        try {
            return withContext(dispatcher) { block() }
        } finally {
            slots.release()
        }
    }

    override fun close() {
        executor.shutdown()
    }

    private companion object {
        const val IDLE_SECONDS = 30L
    }
}
