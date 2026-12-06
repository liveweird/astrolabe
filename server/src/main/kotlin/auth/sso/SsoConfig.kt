package ch.nokillswit.auth.sso

import ch.nokillswit.infra.mail.mailAppUrl
import ch.nokillswit.plugins.SSO_CALLBACK_PATH
import ch.nokillswit.plugins.SSO_PATH_PREFIX
import io.ktor.server.application.*
import io.ktor.server.config.ApplicationConfig
import io.ktor.util.AttributeKey
import java.net.URI

const val MAX_SSO_ISSUER_LENGTH = 512
internal const val SSO_START_PATH = "$SSO_PATH_PREFIX/start"
internal const val SSO_EXCHANGE_PATH = "$SSO_PATH_PREFIX/exchange"
internal const val LOGIN_OPTIONS_PATH = "/api/v1/login/options"

private const val DEFAULT_LABEL = "Okta"
private const val DEFAULT_SCOPES = "openid"
private const val MAX_LABEL_LENGTH = 50
private const val MAX_URL_LENGTH = 2048
private const val MAX_CLIENT_ID_LENGTH = 512
private const val MAX_CLIENT_SECRET_LENGTH = 4096
private val SCOPE_TOKEN = Regex("""[\x21\x23-\x5B\x5D-\x7E]+""")

class SsoConfigException(message: String) : IllegalStateException(message)

class SsoConfig internal constructor(
    val label: String,
    val issuer: String,
    val clientId: String,
    val clientSecret: String,
    val redirectUri: String,
    val scopes: String,
    val allowHttp: Boolean,
) {
    internal val issuerOrigin: Origin = checkNotNull(Origin.parse(issuer))

    override fun toString(): String = "SsoConfig(label=$label, issuerHost=${issuerOrigin.host})"

    companion object {
        fun fromConfig(config: ApplicationConfig, development: Boolean, mailAppUrl: String?): SsoConfig? {
            fun read(key: String) = config.propertyOrNull("sso.$key")?.getString().orEmpty().trim()
            if (!read("enabled").toBoolean()) return null
            val label = read("label").ifEmpty { DEFAULT_LABEL }
            if (label.length > MAX_LABEL_LENGTH || label.any(Char::isISOControl)) {
                throw SsoConfigException("sso.label must be at most $MAX_LABEL_LENGTH characters without control characters")
            }
            val issuer = required(read("issuer"), "sso.issuer", "SSO_ISSUER")
            val clientId = required(read("clientId"), "sso.clientId", "SSO_CLIENT_ID")
            val clientSecret = required(read("clientSecret"), "sso.clientSecret", "SSO_CLIENT_SECRET")
            if (clientId.length > MAX_CLIENT_ID_LENGTH || clientId.any(Char::isISOControl)) {
                throw SsoConfigException("sso.clientId must be at most $MAX_CLIENT_ID_LENGTH characters without control characters")
            }
            if (clientSecret.length > MAX_CLIENT_SECRET_LENGTH || clientSecret.any(Char::isISOControl)) {
                throw SsoConfigException("sso.clientSecret must be at most $MAX_CLIENT_SECRET_LENGTH characters without control characters")
            }
            requireUrl("sso.issuer", issuer, development)
            if (!development && isIpLiteralHost(URI(issuer).host)) {
                throw SsoConfigException("sso.issuer must name a DNS host, not an IP address, in production")
            }
            if (issuer.length > MAX_SSO_ISSUER_LENGTH) {
                throw SsoConfigException("sso.issuer must be at most $MAX_SSO_ISSUER_LENGTH characters")
            }
            val redirect = read("redirectUri").ifEmpty { mailAppUrl?.plus(SSO_CALLBACK_PATH).orEmpty() }
            required(redirect, "sso.redirectUri", "SSO_REDIRECT_URI")
            requireUrl("sso.redirectUri", redirect, development)
            if (URI(redirect).rawPath != SSO_CALLBACK_PATH) {
                throw SsoConfigException("sso.redirectUri must have exactly the path $SSO_CALLBACK_PATH")
            }
            val scopeParts = read("scopes").ifEmpty { DEFAULT_SCOPES }.split(Regex("\\s+"))
            if ("openid" !in scopeParts || scopeParts.any { !SCOPE_TOKEN.matches(it) }) {
                throw SsoConfigException("sso.scopes must be space-separated scope tokens including openid")
            }
            return SsoConfig(label, issuer, clientId, clientSecret, redirect, scopeParts.joinToString(" "), development)
        }

        private fun required(value: String, property: String, environment: String): String {
            if (value.isBlank()) throw SsoConfigException("$property is required when SSO is enabled ($environment)")
            return value
        }

        private fun requireUrl(property: String, value: String, development: Boolean) {
            val uri = runCatching { URI(value) }.getOrNull()
            val scheme = uri?.scheme?.lowercase()
            val validScheme = scheme == "https" || (development && scheme == "http")
            val valid = uri != null && validScheme && value.length <= MAX_URL_LENGTH && !uri.host.isNullOrBlank() &&
                uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null &&
                (uri.port == -1 || uri.port in 1..65535)
            if (!valid) throw SsoConfigException("$property must be an absolute https URL without credentials, query or fragment")
        }
    }
}

private val NUMERIC_LABEL = Regex("""(0[xX][0-9a-fA-F]*|[0-9]+)""")

/**
 * True for a host a resolver is never asked about: an IPv6 literal (`[::1]`), a dotted IPv4 literal, or any name whose last label
 * is numeric. Such a host reaches OkHttp as a literal, never `GuardedDns`, so the public-address check of the guarded transport would
 * not run for it. `java.net.URI` yields no host for a dotted name whose last label is numeric (`0x7f.1`, `127.1`: a
 * hostname's last label must start with a letter), so [SsoConfig.fromConfig] refuses those first as "not an absolute URL"; the single
 * all-digit spelling (`2130706433`) does get a host and is caught here, and the dotted rule is the backstop should the parser change.
 */
internal fun isIpLiteralHost(host: String): Boolean =
    host.startsWith("[") || host.contains(':') || NUMERIC_LABEL.matches(host.trimEnd('.').substringAfterLast('.'))

internal data class Origin(val scheme: String, val host: String, val port: Int) {
    fun matches(uri: URI): Boolean = scheme.equals(uri.scheme, true) && host.equals(uri.host, true) && port == uri.effectivePort()

    companion object {
        fun parse(raw: String): Origin? = runCatching { URI(raw) }.getOrNull()?.let { uri ->
            val scheme = uri.scheme?.lowercase() ?: return null
            val host = uri.host ?: return null
            Origin(scheme, host.lowercase(), uri.effectivePort())
        }
    }
}

private fun URI.effectivePort(): Int = if (port >= 0) port else if (scheme.equals("https", true)) 443 else 80

private val SsoConfigKey = AttributeKey<SsoConfig>("SsoConfig")
internal fun Application.publishSsoConfig(config: SsoConfig) = attributes.put(SsoConfigKey, config)
fun Application.configuredSsoIssuer(): String? = attributes.getOrNull(SsoConfigKey)?.issuer
internal fun Application.readSsoConfig(): SsoConfig? = SsoConfig.fromConfig(environment.config, developmentMode, mailAppUrl())
