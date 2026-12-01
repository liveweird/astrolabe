package ch.nokillswit.auth.sso

import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Clock
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

internal const val SSO_COOKIE_NAME = "astrolabe_sso"
internal const val SSO_HOST_COOKIE_NAME = "__Host-$SSO_COOKIE_NAME"
internal fun ssoCookieName(production: Boolean) = if (production) SSO_HOST_COOKIE_NAME else SSO_COOKIE_NAME

private const val STATE_TTL_MILLIS = 10 * 60 * 1000L
private const val MAX_COOKIE_LENGTH = 2048
private val encoder = Base64.getUrlEncoder().withoutPadding()
private val random = SecureRandom()
private val json = Json { ignoreUnknownKeys = false }

@Serializable
class SsoAttempt(val state: String, val nonce: String, val verifier: String, val bind: String, val exp: Long)

class SsoStateCookie(jwtSecret: String, private val clock: Clock = Clock.systemUTC()) {
    private val key = SecretKeySpec(hmac(jwtSecret.toByteArray(), "astrolabe-sso-state".toByteArray()), "HmacSHA256")

    fun newAttempt() = SsoAttempt(token(), token(), token(), token(), clock.millis() + STATE_TTL_MILLIS)

    fun seal(attempt: SsoAttempt): String {
        val payload = encoder.encodeToString(json.encodeToString(SsoAttempt.serializer(), attempt).toByteArray())
        return "$payload.${encoder.encodeToString(sign(payload))}"
    }

    fun open(value: String?): SsoAttempt? {
        if (value.isNullOrEmpty() || value.length > MAX_COOKIE_LENGTH) return null
        val parts = value.split('.')
        if (parts.size != 2) return null
        val signature = runCatching { Base64.getUrlDecoder().decode(parts[1]) }.getOrNull() ?: return null
        if (!MessageDigest.isEqual(sign(parts[0]), signature)) return null
        val attempt = runCatching {
            json.decodeFromString(SsoAttempt.serializer(), String(Base64.getUrlDecoder().decode(parts[0])))
        }.getOrNull()
        return attempt?.takeIf { it.exp > clock.millis() }
    }

    private fun sign(payload: String) = hmac(key.encoded, payload.toByteArray())
}

internal fun randomSsoToken(): String = ByteArray(32).also(random::nextBytes).let(encoder::encodeToString)
private fun token() = randomSsoToken()
private fun hmac(key: ByteArray, value: ByteArray): ByteArray = Mac.getInstance("HmacSHA256").run {
    init(SecretKeySpec(key, "HmacSHA256"))
    doFinal(value)
}
internal fun bindHash(value: String): ByteArray = MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
internal fun pkceChallenge(value: String): String = encoder.encodeToString(MessageDigest.getInstance("SHA-256").digest(value.toByteArray()))
