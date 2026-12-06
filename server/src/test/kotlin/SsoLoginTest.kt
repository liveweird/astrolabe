package ch.nokillswit

import ch.nokillswit.auth.LoginResponse
import ch.nokillswit.auth.sso.LoginOptionsResponse
import ch.nokillswit.auth.sso.SsoExchangeRequest
import ch.nokillswit.auth.sso.SsoHttp
import ch.nokillswit.auth.sso.SsoHttpKey
import ch.nokillswit.auth.sso.SsoHttpException
import ch.nokillswit.auth.sso.SsoHttpResponse
import ch.nokillswit.auth.sso.SsoStores
import ch.nokillswit.auth.sso.SsoStoresKey
import ch.nokillswit.users.UserRole
import com.auth0.jwt.JWT
import com.auth0.jwt.algorithms.Algorithm
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.Url
import io.ktor.http.contentType
import io.ktor.http.setCookie
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.interfaces.RSAPrivateKey
import java.security.interfaces.RSAPublicKey
import java.time.Instant
import java.util.Base64
import java.util.UUID
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val OPTIONS_PATH = "/api/v1/login/options"
private const val START_PATH = "/api/v1/login/sso/start"
private const val CALLBACK_PATH = "/api/v1/login/sso/callback"
private const val EXCHANGE_PATH = "/api/v1/login/sso/exchange"
private const val ISSUER = "https://idp.test/oauth2/test"
private const val CLIENT_ID = "astrolabe-test"
private const val CLIENT_SECRET = "test-client-secret"
private const val CALLBACK_URI = "https://astrolabe.test$CALLBACK_PATH"
private const val COOKIE_NAME = "astrolabe_sso"

class SsoLoginTest {
    @Test
    fun `disabled deployment advertises only the password option and has no SSO routes`() = testApplication {
        usePostgresTestcontainer()
        val browser = browser()
        val options = browser.get(OPTIONS_PATH)
        assertEquals(HttpStatusCode.OK, options.status)
        assertNull(options.body<LoginOptionsResponse>().sso)
        assertEquals("no-store", options.headers[HttpHeaders.CacheControl])
        assertEquals(HttpStatusCode.NotFound, browser.get(START_PATH).status)
        assertEquals(HttpStatusCode.NotFound, browser.get(CALLBACK_PATH).status)
        assertEquals(HttpStatusCode.NotFound, browser.postJson(EXCHANGE_PATH, SsoExchangeRequest("unused")).status)
    }

    @Test
    fun `the cookie-bound OIDC handoff signs in as the linked user only once`() = testApplication {
        val subject = "subject-${UUID.randomUUID()}"
        val userId = linkedUser(subject)
        val provider = configureProvider(subject)
        val browser = browser()
        assertEquals("Okta", browser.get(OPTIONS_PATH).body<LoginOptionsResponse>().sso?.label)
        val attempt = browser.start(provider)
        val callback = browser.finish(attempt)
        assertEquals(HttpStatusCode.Found, callback.status)
        val handoff = callback.handoffCode()
        assertFalse(handoff.contains("provider-code"))
        val otherBrowser = browser.start(provider)
        assertEquals(HttpStatusCode.Unauthorized, browser.exchange(handoff, otherBrowser).status)

        val exchange = browser.exchange(handoff, attempt)
        assertEquals(HttpStatusCode.OK, exchange.status)
        assertEquals("no-store", exchange.headers[HttpHeaders.CacheControl])
        val response = exchange.body<LoginResponse>()
        assertEquals(userId, response.userId)
        assertTrue(response.roles.isEmpty())
        assertFalse(response.token.isBlank())
        assertFalse(response.refreshToken.isBlank())
        // The Okta sign-in marks both tokens with its time (the absolute session lifetime starts here); refresh keeps it.
        val signedInAt = JWT.decode(response.token).getClaim("ssoAt").asLong()
        assertNotNull(signedInAt)
        assertEquals(signedInAt, JWT.decode(response.refreshToken).getClaim("ssoAt").asLong())
        val renewed = browser.postJson("/api/v1/refresh", ch.nokillswit.auth.RefreshRequest(response.refreshToken)).body<LoginResponse>()
        assertEquals(signedInAt, JWT.decode(renewed.token).getClaim("ssoAt").asLong())
        assertEquals(HttpStatusCode.Unauthorized, browser.exchange(handoff, attempt).status)
        assertEquals("/login#sso_error=failed", browser.finish(attempt).headers[HttpHeaders.Location])
    }

    @Test
    fun `a linked user with email MFA enabled still signs in through the provider`() = testApplication {
        val subject = "subject-${UUID.randomUUID()}"
        val userId = linkedUser(subject)
        // MFA gates the password door only; a linked account has none, so it no longer blocks (nor revokes) the link.
        TestUsers.service.setDisabledFeatures(userId, emptySet())
        val provider = configureProvider(subject)
        val browser = browser()
        val attempt = browser.start(provider)
        val handoff = browser.finish(attempt).handoffCode()
        val exchange = browser.exchange(handoff, attempt)
        assertEquals(HttpStatusCode.OK, exchange.status)
        assertEquals(userId, exchange.body<LoginResponse>().userId)
    }

    @Test
    fun `unlink and relink invalidate a handoff minted before the change`() = testApplication {
        val subject = "subject-${UUID.randomUUID()}"
        val userId = linkedUser(subject)
        val provider = configureProvider(subject)
        val browser = browser()
        val attempt = browser.start(provider)
        val handoff = browser.finish(attempt).handoffCode()
        TestUsers.service.setSsoIdentity(userId, null, null)
        TestUsers.service.setSsoIdentity(userId, ISSUER, subject)
        assertEquals(HttpStatusCode.Unauthorized, browser.exchange(handoff, attempt).status)
    }

    @Test
    fun `callback refuses wrong state wrong nonce and an unlinked subject`() = testApplication {
        val provider = configureProvider("unlinked-${UUID.randomUUID()}")
        val browser = browser()
        val attempt = browser.start(provider)
        assertEquals("/login#sso_error=failed", browser.finish(attempt.copy(state = "wrong-state")).headers[HttpHeaders.Location])
        provider.nonce = "wrong-nonce"
        assertEquals("/login#sso_error=failed", browser.finish(attempt).headers[HttpHeaders.Location])
        assertEquals("/login#sso_error=not_allowed", browser.finish(browser.start(provider)).headers[HttpHeaders.Location])
    }

    @Test
    fun `missing attempt cancelled authorization and token endpoint refusal cannot create sessions`() = testApplication {
        val provider = configureProvider("unlinked-${UUID.randomUUID()}")
        val browser = browser()
        assertEquals("/login#sso_error=expired", browser.get(CALLBACK_PATH).headers[HttpHeaders.Location])
        val attempt = browser.start(provider)
        assertEquals(
            "/login#sso_error=failed",
            browser.get("$CALLBACK_PATH?state=${attempt.state}") { header(HttpHeaders.Cookie, "$COOKIE_NAME=${attempt.cookie}") }
                .headers[HttpHeaders.Location],
        )
        assertEquals(
            "/login#sso_error=cancelled",
            browser.get("$CALLBACK_PATH?error=access_denied&state=${attempt.state}") {
                header(HttpHeaders.Cookie, "$COOKIE_NAME=${attempt.cookie}")
            }.headers[HttpHeaders.Location],
        )
        provider.rejectTokenExchange = true
        assertEquals("/login#sso_error=failed", browser.finish(browser.start(provider)).headers[HttpHeaders.Location])
        assertEquals(HttpStatusCode.BadRequest, browser.exchange("x".repeat(44), attempt).status)
    }

    @Test
    fun `start and exchange share the sso bucket and the callback rides its own`() = testApplication {
        val provider = configureProvider(
            "unlinked-${UUID.randomUUID()}",
            "security.rateLimit.ssoPerMinute" to "2",
            "security.rateLimit.ssoCallbackPerMinute" to "1",
        )
        val browser = browser()
        val attempt = browser.start(provider)
        assertEquals(HttpStatusCode.Unauthorized, browser.exchange("x".repeat(43), attempt).status)
        val throttledStart = browser.get(START_PATH)
        assertEquals(HttpStatusCode.TooManyRequests, throttledStart.status)
        assertNotNull(throttledStart.headers[HttpHeaders.RetryAfter])
        assertEquals(HttpStatusCode.TooManyRequests, browser.exchange("x".repeat(43), attempt).status)
        // The callback's own bucket is untouched by the two spent tokens above, and spends only itself.
        assertEquals(HttpStatusCode.Found, browser.finish(attempt).status)
        val throttledCallback = browser.finish(attempt)
        assertEquals(HttpStatusCode.TooManyRequests, throttledCallback.status)
        assertNotNull(throttledCallback.headers[HttpHeaders.RetryAfter])
    }

    @Test
    fun `the audit trail names the user on success and a fixed reason on every failure`() = testApplication {
        val subject = "subject-${UUID.randomUUID()}"
        val userId = linkedUser(subject)
        val provider = configureProvider(subject)
        val browser = browser()
        withAuditCapture { capture ->
            val attempt = browser.start(provider)
            val handoff = browser.finish(attempt).handoffCode()
            assertEquals(HttpStatusCode.OK, browser.exchange(handoff, attempt).status)
            val success = capture.events.single { it.message == "login.sso_success" }
            assertTrue(success.hasKeyValue("userId", userId.toLong()))
            assertEquals(HttpStatusCode.Unauthorized, browser.exchange(handoff, attempt).status)
            assertEquals(listOf<Any?>("handoff_invalid"), capture.failureReasons())
        }
    }

    @Test
    fun `every callback refusal is audited with its own fixed reason`() = testApplication {
        val provider = configureProvider("unlinked-${UUID.randomUUID()}")
        val browser = browser()
        withAuditCapture { capture ->
            assertEquals("/login#sso_error=expired", browser.get(CALLBACK_PATH).headers[HttpHeaders.Location])
            val attempt = browser.start(provider)
            browser.finish(attempt.copy(state = "wrong-state"))
            browser.get("$CALLBACK_PATH?state=${attempt.state}") { header(HttpHeaders.Cookie, "$COOKIE_NAME=${attempt.cookie}") }
            browser.get("$CALLBACK_PATH?error=access_denied&state=${attempt.state}") {
                header(HttpHeaders.Cookie, "$COOKIE_NAME=${attempt.cookie}")
            }
            provider.rejectTokenExchange = true
            browser.finish(browser.start(provider))
            provider.rejectTokenExchange = false
            browser.finish(browser.start(provider))
            assertEquals(
                listOf<Any?>(
                    "state_invalid", "state_invalid", "authorization_code_invalid", "idp_error",
                    "token_exchange_failed", "identity_not_linked",
                ),
                capture.failureReasons(),
            )
            assertTrue(capture.events.none { it.message == "login.sso_success" })
        }
    }

    @Test
    fun `a full state store answers an audited 429 instead of a redirect`() = testApplication {
        val provider = configureProvider("unlinked-${UUID.randomUUID()}")
        application { attributes.put(SsoStoresKey, SsoStores(maxSeen = 1)) }
        val browser = browser()
        withAuditCapture { capture ->
            assertEquals(HttpStatusCode.Found, browser.finish(browser.start(provider)).status)
            val full = browser.finish(browser.start(provider))
            assertEquals(HttpStatusCode.TooManyRequests, full.status)
            assertNull(full.headers[HttpHeaders.Location])
            assertTrue(capture.events.any { it.message == "login.sso_capacity_rejected" })
        }
    }

    @Test
    fun `a full handoff store answers an audited 429 instead of a redirect`() = testApplication {
        val subject = "subject-${UUID.randomUUID()}"
        linkedUser(subject)
        val provider = configureProvider(subject)
        application { attributes.put(SsoStoresKey, SsoStores(maxHandoffs = 1)) }
        val browser = browser()
        withAuditCapture { capture ->
            browser.finish(browser.start(provider)).handoffCode()
            val full = browser.finish(browser.start(provider))
            assertEquals(HttpStatusCode.TooManyRequests, full.status)
            assertTrue(capture.events.any { it.message == "login.sso_capacity_rejected" })
        }
    }

    @Test
    fun `an exchange is refused after a promotion a delete or a password change and the audit names the user`() = testApplication {
        val subject = "subject-${UUID.randomUUID()}"
        val provider = configureProvider(subject)
        val browser = browser()
        suspend fun refusalAfter(change: suspend (UInt) -> Unit): Any? {
            provider.subject = "$subject-${UUID.randomUUID()}"
            val userId = linkedUser(provider.subject)
            val attempt = browser.start(provider)
            val handoff = browser.finish(attempt).handoffCode()
            change(userId)
            return withAuditCapture { capture ->
                assertEquals(HttpStatusCode.Unauthorized, browser.exchange(handoff, attempt).status)
                val failure = capture.events.single { it.message == "login.sso_failure" }
                assertTrue(failure.hasKeyValue("userId", userId.toLong()))
                failure.keyValuePairs.single { it.key == "reason" }.value
            }
        }
        assertEquals(
            "handoff_credentials_changed",
            refusalAfter { id -> TestUsers.service.updateGuarded(id, "Test", TestUsers.service.read(id)!!.email, UserRole.ADMIN) },
        )
        assertEquals("handoff_credentials_changed", refusalAfter { id -> TestUsers.service.updatePassword(id, "changed-hash") })
        assertEquals("handoff_user_unavailable", refusalAfter { id -> TestUsers.softDelete(id) })
    }

    @Test
    fun `production mode names the attempt cookie with the host prefix and marks it Secure`() = testApplication {
        withSeedRestored {
            val provider = TestOidcProvider("unlinked-${UUID.randomUUID()}")
            configureApp(
                *ssoSettings(),
                "bootstrap.adminInitialPassword" to "rotated-${UUID.randomUUID()}",
                "jwt.secret" to strongJwtSecret(),
                "security.encryption.key" to strongEncryptionKey(),
                "mail.transport" to "disabled",
                "http.behindProxy" to "true",
            )
            serverConfig { developmentMode = false }
            application { attributes.put(SsoHttpKey, provider) }
            startApplication()
            val reply = browser().get(START_PATH) { header(HttpHeaders.XForwardedProto, "https") }
            assertEquals(HttpStatusCode.Found, reply.status)
            val cookie = reply.setCookie().single()
            assertEquals("__Host-$COOKIE_NAME", cookie.name)
            assertTrue(cookie.secure)
            assertTrue(cookie.httpOnly)
            assertEquals("/", cookie.path)
            assertNull(cookie.domain)
        }
    }

    @Test
    fun `an enabled provider with a broken configuration refuses to boot`() = testApplication {
        configureApp(*ssoSettings(), "sso.clientSecret" to "")
        assertStartupFails("sso.clientSecret is required") { startApplication() }
    }

    @Test
    fun `an unavailable identity provider returns to the password form without an attempt cookie`() = testApplication {
        val provider = configureProvider("unavailable-${UUID.randomUUID()}")
        provider.discoveryUnavailable = true
        val result = browser().get(START_PATH)
        assertEquals(HttpStatusCode.Found, result.status)
        assertEquals("/login#sso_error=failed", result.headers[HttpHeaders.Location])
        assertTrue(result.setCookie().isEmpty())
    }

    @Test
    fun `a saturated provider transport and an issuer mismatch each get their own audited reason`() = testApplication {
        val provider = configureProvider("unlinked-${UUID.randomUUID()}")
        val browser = browser()
        withAuditCapture { capture ->
            provider.discoveryBusy = true
            assertEquals("/login#sso_error=failed", browser.get(START_PATH).headers[HttpHeaders.Location])
            provider.discoveryBusy = false
            provider.discoveryIssuer = "$ISSUER/"
            assertEquals("/login#sso_error=failed", browser.get(START_PATH).headers[HttpHeaders.Location])
            assertEquals(listOf<Any?>("idp_busy", "issuer_mismatch"), capture.failureReasons())
        }
    }

    private val seededUsers = mutableListOf<UInt>()

    /** Every row this class seeds is soft-deleted after its test (testing.md: tests remove their own rows). */
    @AfterTest
    fun removeSeededUsers() = runBlocking {
        seededUsers.forEach { TestUsers.softDelete(it) }
        seededUsers.clear()
    }

    private suspend fun linkedUser(subject: String): UInt {
        val userId = TestUsers.seed(uniqueEmail("sso-login"), password = "test-password", role = UserRole.USER)
        seededUsers += userId
        TestUsers.service.setSsoIdentity(userId, ISSUER, subject)
        return userId
    }

    private fun ApplicationTestBuilder.configureProvider(subject: String, vararg overrides: Pair<String, String>): TestOidcProvider {
        val provider = TestOidcProvider(subject)
        configureApp(*ssoSettings(), *overrides)
        application { attributes.put(SsoHttpKey, provider) }
        return provider
    }

    private fun ssoSettings() = arrayOf(
        "sso.enabled" to "true",
        "sso.issuer" to ISSUER,
        "sso.clientId" to CLIENT_ID,
        "sso.clientSecret" to CLIENT_SECRET,
        "sso.redirectUri" to CALLBACK_URI,
    )

    private fun LogCapture.failureReasons() = events.filter { it.message == "login.sso_failure" }
        .map { event -> event.keyValuePairs.single { it.key == "reason" }.value }

    private fun ApplicationTestBuilder.browser() = createClient {
        followRedirects = false
        testClientDefaults()
    }

    private data class Attempt(val cookie: String, val state: String)

    private suspend fun HttpClient.start(provider: TestOidcProvider): Attempt {
        val reply = get(START_PATH)
        assertEquals(HttpStatusCode.Found, reply.status)
        assertEquals("no-store", reply.headers[HttpHeaders.CacheControl])
        val authorization = Url(assertNotNull(reply.headers[HttpHeaders.Location]))
        assertEquals("idp.test", authorization.host)
        assertEquals("code", authorization.parameters["response_type"])
        assertEquals("S256", authorization.parameters["code_challenge_method"])
        assertEquals(CALLBACK_URI, authorization.parameters["redirect_uri"])
        provider.nonce = assertNotNull(authorization.parameters["nonce"])
        provider.challenge = assertNotNull(authorization.parameters["code_challenge"])
        val cookie = reply.setCookie().single { it.name == COOKIE_NAME }
        assertTrue(cookie.httpOnly)
        assertEquals("Lax", cookie.extensions["SameSite"])
        return Attempt(cookie.value, assertNotNull(authorization.parameters["state"]))
    }

    private suspend fun HttpClient.finish(attempt: Attempt) = get("$CALLBACK_PATH?code=provider-code&state=${attempt.state}") {
        header(HttpHeaders.Cookie, "$COOKIE_NAME=${attempt.cookie}")
    }

    private fun HttpResponse.handoffCode(): String {
        assertEquals(HttpStatusCode.Found, status)
        assertEquals("no-store", headers[HttpHeaders.CacheControl])
        val location = assertNotNull(headers[HttpHeaders.Location])
        assertTrue(location.startsWith("/login/sso#code="))
        return location.substringAfter("#code=")
    }

    private suspend fun HttpClient.exchange(code: String, attempt: Attempt) = post(EXCHANGE_PATH) {
        contentType(ContentType.Application.Json)
        header(HttpHeaders.Cookie, "$COOKIE_NAME=${attempt.cookie}")
        setBody(SsoExchangeRequest(code))
    }
}

/** A local fake OIDC transport. Both the verifier and the rest of the application routes run for real. */
private class TestOidcProvider(var subject: String) : SsoHttp {
    lateinit var nonce: String
    lateinit var challenge: String
    var discoveryUnavailable = false
    var discoveryBusy = false
    var discoveryIssuer = ISSUER
    var rejectTokenExchange = false

    override suspend fun getJson(url: String): SsoHttpResponse = when (url) {
        "$ISSUER/.well-known/openid-configuration" -> SsoHttpResponse(if (discoveryUnavailable) 503 else 200, buildJsonObject {
            if (discoveryBusy) throw SsoHttpException(null, busy = true)
            put("issuer", discoveryIssuer)
            put("authorization_endpoint", "$ISSUER/authorize")
            put("token_endpoint", "$ISSUER/token")
            put("jwks_uri", "$ISSUER/jwks")
        }.toString())
        "$ISSUER/jwks" -> {
            val key = KEY_PAIR.public as RSAPublicKey
            val n = encoded(key.modulus.toByteArray().dropWhile { it == 0.toByte() }.toByteArray())
            val e = encoded(key.publicExponent.toByteArray())
            SsoHttpResponse(200, """{"keys":[{"kty":"RSA","use":"sig","kid":"test-key","n":"$n","e":"$e"}]}""")
        }
        else -> error("Unexpected OIDC request")
    }

    override suspend fun postForm(url: String, fields: Map<String, String>, basicAuth: Pair<String, String>): SsoHttpResponse {
        assertEquals("$ISSUER/token", url)
        assertEquals(CLIENT_ID to CLIENT_SECRET, basicAuth)
        assertEquals("authorization_code", fields["grant_type"])
        assertEquals(CALLBACK_URI, fields["redirect_uri"])
        assertEquals("provider-code", fields["code"])
        val verifier = fields.getValue("code_verifier")
        assertEquals(challenge, encoded(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray())))
        if (rejectTokenExchange) return SsoHttpResponse(401, """{"error":"invalid_grant"}""")
        val now = Instant.now()
        val token = JWT.create()
            .withKeyId("test-key")
            .withIssuer(ISSUER)
            .withAudience(CLIENT_ID)
            .withSubject(subject)
            .withClaim("nonce", nonce)
            .withIssuedAt(now)
            .withExpiresAt(now.plusSeconds(120))
            .sign(Algorithm.RSA256(null, KEY_PAIR.private as RSAPrivateKey))
        return SsoHttpResponse(200, buildJsonObject { put("id_token", token) }.toString())
    }

    companion object {
        private val KEY_PAIR by lazy { KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair() }
        private fun encoded(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }
}
