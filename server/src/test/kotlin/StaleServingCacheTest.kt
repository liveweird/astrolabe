package ch.nokillswit.auth.sso

import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class StaleServingCacheTest {
    private var now = 0L
    private val ttl = 120_000L
    private val stale = 300_000L

    private fun cache(loader: suspend () -> String) = StaleServingCache(ttl, { now }, stale, loader)

    @Test
    fun `a value is served until its ttl and reloaded after`() = runBlocking<Unit> {
        val loads = AtomicInteger()
        val cache = cache { "v${loads.incrementAndGet()}" }
        assertEquals("v1", cache.get())
        now += ttl - 1
        assertEquals("v1", cache.get())
        now += 1
        assertEquals("v2", cache.get())
    }

    @Test
    fun `a failing loader serves the stale value only within the stale bound`() = runBlocking<Unit> {
        var fail = false
        val cache = cache { if (fail) error("down") else "good" }
        assertEquals("good", cache.get())
        fail = true
        now += ttl + stale - 1
        assertEquals("good", cache.get(), "within the bound")
        now += 1
        assertFailsWith<IllegalStateException> { cache.get() }
    }

    @Test
    fun `a retry is not attempted more than once a minute while serving stale`() = runBlocking<Unit> {
        var fail = false
        val loads = AtomicInteger()
        val cache = StaleServingCache(ttl, { now }, stale) {
            loads.incrementAndGet()
            if (fail) error("down") else "good"
        }
        cache.get()
        fail = true
        now += ttl
        assertEquals("good", cache.get())
        now += 30_000
        assertEquals("good", cache.get())
        assertEquals(2, loads.get(), "a failure inside the minute is not retried")
        now += 31_000
        assertEquals("good", cache.get())
        assertEquals(3, loads.get(), "a minute after the failed attempt it retries")
    }

    @Test
    fun `an Error from the loader releases the flight so the next call loads again`() = runBlocking<Unit> {
        // A regression leaves the flight set and the next call waits for ever: the timeout turns that hang into a failure.
        withTimeout(10_000) {
            var broken = true
            val cache = cache { if (broken) throw NotImplementedError("boom") else "recovered" }
            assertFailsWith<NotImplementedError> { cache.get() }
            broken = false
            assertEquals("recovered", cache.get())
        }
    }

    @Test
    fun `a cancelled leader releases the flight and a waiter takes over`() = runBlocking<Unit> {
        val started = CompletableDeferred<Unit>()
        val gate = CompletableDeferred<Unit>()
        val loads = AtomicInteger()
        val cache = cache {
            if (loads.incrementAndGet() == 1) {
                started.complete(Unit)
                gate.await()
            }
            "loaded"
        }
        val leader = async(start = CoroutineStart.UNDISPATCHED) { cache.get() }
        started.await()
        val waiter = async { cache.get() }
        yield()
        leader.cancelAndJoin()
        assertEquals("loaded", withTimeout(10_000) { waiter.await() })
        assertEquals(2, loads.get())
    }
}
