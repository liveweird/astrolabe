package ch.nokillswit.auth.sso

import ch.nokillswit.infra.fetch.defaultMaxResponseNodes
import ch.nokillswit.infra.fetch.jsonCeilingBreach
import java.net.URI
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.slf4j.LoggerFactory

open class SsoUpstreamException(message: String) : RuntimeException(message)

/** The discovery document names another issuer than the configured one (compared verbatim, a trailing slash included). */
class SsoIssuerMismatchException : SsoUpstreamException("Discovery issuer mismatch")

private val log = LoggerFactory.getLogger("ch.nokillswit.auth.sso")
private const val MAX_LOGGED_ISSUER_LENGTH = 200
class SsoEndpoints(val authorizationEndpoint: String, val tokenEndpoint: String, val jwksUri: String)

class SsoDiscovery(
    private val config: SsoConfig,
    private val http: () -> SsoHttp,
    clock: () -> Long = System::currentTimeMillis,
) {
    private val cache = StaleServingCache(60 * 60 * 1000L, clock) { fetch() }
    suspend fun endpoints(): SsoEndpoints = cache.get()

    private suspend fun fetch(): SsoEndpoints {
        val response = http().getJson("${config.issuer.trimEnd('/')}/.well-known/openid-configuration")
        if (response.status != 200) throw SsoUpstreamException("Discovery returned a non-success status")
        val document = parseObject(response.body) ?: throw SsoUpstreamException("Discovery document is invalid")
        val discovered = document.string("issuer")
        if (discovered != config.issuer) {
            // Both values are non-secret; the discovered one is the provider's text, so it is cut short and stripped of control characters.
            val shown = discovered?.filterNot(Char::isISOControl)?.take(MAX_LOGGED_ISSUER_LENGTH)
            log.warn("SSO discovery issuer mismatch: configured issuer {}, discovered issuer {}", config.issuer, shown)
            throw SsoIssuerMismatchException()
        }
        return SsoEndpoints(
            endpoint(document, "authorization_endpoint"),
            endpoint(document, "token_endpoint"),
            endpoint(document, "jwks_uri"),
        )
    }

    private fun endpoint(document: JsonObject, name: String): String {
        val value = document.string(name) ?: throw SsoUpstreamException("Discovery is missing $name")
        val uri = runCatching { URI(value) }.getOrNull()
        if (uri == null || !config.issuerOrigin.matches(uri) || uri.rawUserInfo != null || uri.rawFragment != null) {
            auditSsoOriginRefusal(uri)
            throw SsoUpstreamException("Discovery $name is not on the configured issuer origin")
        }
        return value
    }
}

private val strictJson = Json { isLenient = false; ignoreUnknownKeys = true }
internal fun parseObject(body: String): JsonObject? {
    val bytes = body.toByteArray()
    val nodeLimit = defaultMaxResponseNodes(MAX_SSO_HTTP_BODY_BYTES.toLong())
    if (bytes.size > MAX_SSO_HTTP_BODY_BYTES || jsonCeilingBreach(bytes, nodeLimit) != null) {
        return null
    }
    return try {
        strictJson.parseToJsonElement(body).jsonObject
    } catch (_: SerializationException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }
}
internal fun JsonObject.string(name: String): String? = (this[name] as? JsonPrimitive)?.takeIf { it.isString }?.content
