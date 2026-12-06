package ch.nokillswit.auth.sso

import ch.nokillswit.audit.audit
import ch.nokillswit.infra.outbound.guardedOkHttpClient
import ch.nokillswit.infra.outbound.isDevelopmentFixtureAddress
import ch.nokillswit.infra.outbound.publicAddressesOnly
import io.ktor.util.AttributeKey
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.withContext
import okhttp3.Credentials
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request

val SsoHttpKey = AttributeKey<SsoHttp>("SsoHttp")
internal const val MAX_SSO_HTTP_BODY_BYTES = 1024 * 1024

/**
 * At most this many provider calls run at once (each parks a blocking IO thread for up to the 10 s call timeout); the next one is
 * refused at once as an unreachable provider instead of queueing, so a burst of callbacks cannot park the IO pool.
 */
internal const val MAX_CONCURRENT_SSO_CALLS = 8

/** [busy]: refused because every provider-call permit was taken (saturation), not because the provider failed. */
class SsoHttpException(val host: String?, val busy: Boolean = false) : IOException("SSO provider request failed")
class SsoHttpResponse(val status: Int, val body: String) {
    override fun toString() = "SsoHttpResponse(status=$status)"
}

interface SsoHttp : AutoCloseable {
    suspend fun getJson(url: String): SsoHttpResponse
    suspend fun postForm(url: String, fields: Map<String, String>, basicAuth: Pair<String, String>): SsoHttpResponse
    override fun close() {}
}

class GuardedSsoHttp internal constructor(
    private val config: SsoConfig,
    maxConcurrentCalls: Int,
) : SsoHttp {
    constructor(config: SsoConfig) : this(config, MAX_CONCURRENT_SSO_CALLS)

    private val origin = config.issuerOrigin
    private val permits = Semaphore(maxConcurrentCalls)
    private val client: OkHttpClient = guardedOkHttpClient(
        allowedHost = { it.equals(origin.host, true) },
        timeoutSeconds = 10,
        addressAllowed = if (config.allowHttp) {
            { _, address -> address.isDevelopmentFixtureAddress() }
        } else {
            publicAddressesOnly
        },
        schemeFor = { origin.scheme },
        originAllowed = { scheme, host, port -> origin.scheme == scheme && origin.host.equals(host, true) && origin.port == port },
    )

    override suspend fun getJson(url: String): SsoHttpResponse = execute(
        Request.Builder().url(checked(url)).header("Accept", "application/json").build(),
    )

    override suspend fun postForm(
        url: String,
        fields: Map<String, String>,
        basicAuth: Pair<String, String>,
    ): SsoHttpResponse {
        val body = FormBody.Builder().apply { fields.forEach { (name, value) -> add(name, value) } }.build()
        val request = Request.Builder().url(checked(url)).header("Accept", "application/json")
            .header("Authorization", clientSecretBasic(basicAuth.first, basicAuth.second)).post(body).build()
        return execute(request)
    }

    private fun checked(raw: String): String {
        val uri = runCatching { URI(raw) }.getOrNull()
        if (uri == null || !origin.matches(uri) || uri.rawUserInfo != null || uri.rawFragment != null) {
            auditSsoOriginRefusal(uri)
            throw SsoHttpException(uri?.host)
        }
        return raw
    }

    private suspend fun execute(request: Request): SsoHttpResponse {
        if (!permits.tryAcquire()) throw SsoHttpException(request.url.host, busy = true)
        try {
            return call(request)
        } finally {
            permits.release()
        }
    }

    private suspend fun call(request: Request): SsoHttpResponse = withContext(Dispatchers.IO) {
        try {
            client.newCall(request).execute().use { response ->
                val declared = response.body.contentLength()
                if (declared > MAX_SSO_HTTP_BODY_BYTES) throw SsoHttpException(request.url.host)
                val input = response.body.byteStream()
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    if (output.size() + read > MAX_SSO_HTTP_BODY_BYTES) throw SsoHttpException(request.url.host)
                    output.write(buffer, 0, read)
                }
                SsoHttpResponse(response.code, output.toString(Charsets.UTF_8))
            }
        } catch (problem: SsoHttpException) {
            throw problem
        } catch (_: IOException) {
            throw SsoHttpException(request.url.host)
        }
    }

    override fun close() {
        client.dispatcher.executorService.shutdown()
        client.connectionPool.evictAll()
    }
}

/** RFC 6749 section 2.3.1: form-encode each credential before joining them for HTTP Basic. */
internal fun clientSecretBasic(clientId: String, clientSecret: String): String = Credentials.basic(
    URLEncoder.encode(clientId, Charsets.UTF_8),
    URLEncoder.encode(clientSecret, Charsets.UTF_8),
)

/** A consumer-level origin refusal (a URL off the issuer origin): the guard's `outbound.blocked` audit, scheme and host only. */
internal fun auditSsoOriginRefusal(uri: URI?) {
    audit("outbound.blocked", "scheme" to (uri?.scheme ?: "unparsed"), "host" to uri?.host)
}
