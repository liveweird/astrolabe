package ch.nokillswit.planning

import ch.nokillswit.infra.catchingFailures
import io.ktor.util.AttributeKey
import org.slf4j.LoggerFactory
import java.util.concurrent.CopyOnWriteArrayList

private val log = LoggerFactory.getLogger(HolidayWriteTrail::class.java)

/**
 * A connector's part in a public-holiday write (2.3.1). `planning/` names no connector: `configureFlow` registers itself, so the
 * capacity acknowledgements a changed calendar brought in line end with the write (a holiday feeds the capacity comparison, `flow-sync.md`
 * "The capacity write's prune"). The call runs INSIDE the write's transaction, under the plan lock, so the connector's rows are written
 * with the holiday and roll back with it; a failure aborts the write.
 */
interface HolidayWriteListener {
    /**
     * Called after the write's last statement, inside its transaction, only for a write that CHANGED the dictionary (the new rows are
     * visible to this transaction). May take the connector's own row locks (after the plan lock: no connector path takes the plan lock
     * while holding them). What must happen only once the write COMMITTED (an audit line) goes to [trail].
     */
    suspend fun settle(trail: HolidayWriteTrail)
}

/**
 * What the listeners left for after the commit of ONE holiday write: the route creates it, hands it to the service call and, once the
 * write committed and its own audit line was written, calls [told] (before the response). A rejected write leaves nothing to tell.
 */
class HolidayWriteTrail {
    private val actions = CopyOnWriteArrayList<suspend (byUserId: UInt) -> Unit>()

    /** Queues [action] for [told]; called by a listener's [HolidayWriteListener.settle]. */
    fun afterCommit(action: suspend (byUserId: UInt) -> Unit) {
        actions += action
    }

    /** Runs the queued actions for login [byUserId], outside any transaction. A failure is one WARN naming the class; the write stands. */
    suspend fun told(byUserId: UInt) {
        for (action in actions) {
            catchingFailures({ action(byUserId) }) { failure ->
                log.warn("Holiday write follow-up failed ({})", failure.javaClass.simpleName)
            }
        }
    }
}

/** The listeners of the holiday writes, empty from the composition root until a connector's module fills it. */
class HolidayWriteListeners {
    private val listeners = CopyOnWriteArrayList<HolidayWriteListener>()

    fun register(listener: HolidayWriteListener) {
        listeners += listener
    }

    suspend fun settle(trail: HolidayWriteTrail) {
        for (listener in listeners) listener.settle(trail)
    }
}

val HolidayWriteListenersKey = AttributeKey<HolidayWriteListeners>("HolidayWriteListeners")
