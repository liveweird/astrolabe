package ch.nokillswit.auth.sso

import ch.nokillswit.infra.outbound.guardedOkHttpClient
import ch.nokillswit.infra.outbound.isDevelopmentFixtureAddress
import ch.nokillswit.infra.outbound.publicAddressesOnly
import io.ktor.util.AttributeKey
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Credentials
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request

val SsoHttpKey = AttributeKey<SsoHttp>("SsoHttp")
internal const val MAX_SSO_HTTP_BODY_BYTES = 1024 * 1024

class SsoHttpException(val host: String?) : IOException("SSO provider request failed")
class SsoHttpResponse(val status: Int, val body: String) {
    override fun toString() = "SsoHttpResponse(status=$status)"
}

interface SsoHttp : AutoCloseable {
    suspend fun getJson(url: String): SsoHttpResponse
    suspend fun postForm(url: String, fields: Map<String, String>, basicAuth: Pair<String, String>): SsoHttpResponse
    override fun close() {}
}

class GuardedSsoHttp(private val config: SsoConfig) : SsoHttp {
    private val origin = config.issuerOrigin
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
            throw SsoHttpException(uri?.host)
        }
        return raw
    }

    private suspend fun execute(request: Request): SsoHttpResponse = withContext(Dispatchers.IO) {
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
