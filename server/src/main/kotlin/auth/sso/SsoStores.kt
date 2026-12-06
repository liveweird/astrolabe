package ch.nokillswit.auth.sso

import io.ktor.util.AttributeKey
import java.security.MessageDigest
import java.util.LinkedHashMap

internal const val MAX_SSO_HANDOFF_CODE_LENGTH = 43

/** Test seam (like [SsoHttpKey]): a store with small capacities, read when the first request needs it. */
internal val SsoStoresKey = AttributeKey<SsoStores>("SsoStores")

internal class SsoHandoff(
    val userId: UInt,
    val credentialRevision: Long,
    val bindHash: ByteArray,
    val expiresAt: Long,
) {
    override fun toString() = "SsoHandoff(userId=$userId)"
}

internal class SsoStores(
    private val clock: () -> Long = System::currentTimeMillis,
    private val maxHandoffs: Int = 10_000,
    private val maxSeen: Int = 10_000,
) {
    /** A full store: the route answers an audited `429` (the in-memory saturation idiom, `security.md`), never a redirect. */
    class CapacityExceededException : RuntimeException()

    private val handoffs = LinkedHashMap<String, SsoHandoff>()
    private val seen = LinkedHashMap<String, Long>()
    private val lock = Any()

    fun firstUse(state: String, expiresAt: Long): Boolean = synchronized(lock) {
        prune()
        if (state in seen) return false
        if (seen.size >= maxSeen) throw CapacityExceededException()
        seen[state] = expiresAt
        true
    }

    fun issue(userId: UInt, credentialRevision: Long, bindHash: ByteArray): String = synchronized(lock) {
        prune()
        if (handoffs.size >= maxHandoffs) throw CapacityExceededException()
        var code: String
        do code = randomSsoToken() while (code in handoffs)
        handoffs[code] = SsoHandoff(userId, credentialRevision, bindHash, clock() + 60_000L)
        code
    }

    fun consumeIfBound(code: String, expectedBindHash: ByteArray): SsoHandoff? = synchronized(lock) {
        val handoff = handoffs[code]?.takeIf { it.expiresAt > clock() } ?: return null
        if (!MessageDigest.isEqual(handoff.bindHash, expectedBindHash)) return null
        handoffs.remove(code)
        handoff
    }

    private fun prune() {
        val now = clock()
        handoffs.values.removeIf { it.expiresAt <= now }
        seen.values.removeIf { it <= now }
    }
}
