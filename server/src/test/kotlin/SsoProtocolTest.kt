package ch.nokillswit.auth.sso

import ch.nokillswit.hasKeyValue
import ch.nokillswit.withAuditCapture
import com.auth0.jwt.JWT
import com.auth0.jwt.algorithms.Algorithm
import com.sun.net.httpserver.HttpServer
import io.ktor.server.config.MapApplicationConfig
import java.net.InetAddress
import java.net.InetSocketAddress
import java.security.KeyPairGenerator
import java.security.interfaces.RSAPrivateKey
import java.security.interfaces.RSAPublicKey
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.Base64
import java.util.Date
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SsoProtocolTest {
    private val base = arrayOf(
        "sso.enabled" to "true",
        "sso.issuer" to "https://tenant.okta.test/oauth2/default",
        "sso.clientId" to "client-id",
        "sso.clientSecret" to "client-secret",
        "sso.redirectUri" to "https://astrolabe.test/api/v1/login/sso/callback",
        "sso.label" to "Company SSO",
        "sso.scopes" to "openid",
    )

    private fun config(vararg overrides: Pair<String, String>, development: Boolean = false): SsoConfig? =
        SsoConfig.fromConfig(MapApplicationConfig(*base, *overrides), development, null)

    @Test
    fun `SSO is disabled by default and ignores incomplete provider settings`() {
        assertNull(SsoConfig.fromConfig(MapApplicationConfig(), development = false, mailAppUrl = null))
        assertNull(
            SsoConfig.fromConfig(
                MapApplicationConfig("sso.enabled" to "false", "sso.issuer" to "not a URL"),
                development = false,
                mailAppUrl = null,
            ),
        )
    }

    @Test
    fun `configuration is strict and production requires HTTPS`() {
        val configured = assertNotNull(config())
        assertEquals("Company SSO", configured.label)
        assertEquals("openid", configured.scopes)
        assertFailsWith<SsoConfigException> { config("sso.scopes" to "profile") }
        assertFailsWith<SsoConfigException> { config("sso.issuer" to "http://127.0.0.1:18090") }
        val slashed = "https://tenant.okta.test/oauth2/default/"
        assertEquals(slashed, assertNotNull(config("sso.issuer" to slashed)).issuer)
        assertFailsWith<SsoConfigException> { config("sso.issuer" to "https://user:secret@tenant.okta.test") }
        assertFailsWith<SsoConfigException> {
            config("sso.redirectUri" to "https://astrolabe.test/wrong")
        }
        assertEquals("http", assertNotNull(config("sso.issuer" to "http://127.0.0.1:18090", development = true)).issuerOrigin.scheme)
    }

    @Test
    fun `production refuses an IP-literal issuer that the guarded DNS would never see`() {
        listOf(
            "https://127.0.0.1", "https://169.254.169.254", "https://10.0.0.5:8443/oauth2", "https://[::1]", "https://[2001:db8::1]/x",
            "https://2130706433",
        ).forEach { issuer ->
            val failure = assertFailsWith<SsoConfigException>(issuer) { config("sso.issuer" to issuer) }
            assertTrue("must name a DNS host" in failure.message.orEmpty(), failure.message)
        }
        // java.net.URI yields no host for a dotted name whose last label is numeric, so the URL check refuses these first.
        listOf("https://0x7f.1", "https://127.1", "https://tenant.okta.test.1").forEach { issuer ->
            val failure = assertFailsWith<SsoConfigException>(issuer) { config("sso.issuer" to issuer) }
            assertTrue("absolute https URL" in failure.message.orEmpty(), failure.message)
        }
        assertNotNull(config("sso.issuer" to "https://tenant1.okta.test:8443/oauth2"))
        assertNotNull(config("sso.issuer" to "http://127.0.0.1:18090", development = true))
        assertNotNull(config("sso.issuer" to "https://[::1]:8443", development = true))
    }

    @Test
    fun `the IP-literal rule itself covers addresses and numeric last labels`() {
        listOf("127.0.0.1", "[::1]", "2130706433", "0x7f.1", "127.1", "tenant.okta.test.1").forEach { assertTrue(isIpLiteralHost(it), it) }
        assertFalse(isIpLiteralHost("tenant.okta.test."))
        assertFalse(isIpLiteralHost("tenant1.okta.test"))
        assertFalse(isIpLiteralHost("1tenant.okta.test"))
    }

    @Test
    fun `enabled configuration rejects missing bounded and ambiguous settings`() {
        listOf("issuer", "clientId", "clientSecret", "redirectUri").forEach { key ->
            assertFailsWith<SsoConfigException>(key) { config("sso.$key" to "") }
        }
        assertFailsWith<SsoConfigException> { config("sso.label" to "x".repeat(51)) }
        assertFailsWith<SsoConfigException> { config("sso.label" to "Company\u0001SSO") }
        assertFailsWith<SsoConfigException> { config("sso.clientId" to "x".repeat(513)) }
        assertFailsWith<SsoConfigException> { config("sso.clientId" to "client\u0001id") }
        assertFailsWith<SsoConfigException> { config("sso.clientSecret" to "x".repeat(4097)) }
        assertFailsWith<SsoConfigException> { config("sso.clientSecret" to "secret\u0001value") }
        assertFailsWith<SsoConfigException> {
            config("sso.issuer" to "https://tenant.okta.test/${"x".repeat(MAX_SSO_ISSUER_LENGTH)}")
        }
        assertFailsWith<SsoConfigException> { config("sso.scopes" to "openid bad\"scope") }
        assertFailsWith<SsoConfigException> { config("sso.issuer" to "not a URL") }
        assertFailsWith<SsoConfigException> { config("sso.issuer" to "ftp://tenant.okta.test") }
        assertFailsWith<SsoConfigException> { config("sso.issuer" to "https://tenant.okta.test:0") }
        assertFailsWith<SsoConfigException> { config("sso.issuer" to "https://tenant.okta.test/path?query=true") }
        assertFailsWith<SsoConfigException> { config("sso.issuer" to "https://tenant.okta.test/path#fragment") }
        assertFailsWith<SsoConfigException> {
            config("sso.issuer" to "https://tenant.okta.test/${"x".repeat(2050)}")
        }

        val fallback = SsoConfig.fromConfig(
            MapApplicationConfig(*base, "sso.label" to "", "sso.scopes" to "", "sso.redirectUri" to ""),
            development = false,
            mailAppUrl = "https://astrolabe.test",
        )
        assertEquals("Okta", fallback?.label)
        assertEquals("openid", fallback?.scopes)
        assertEquals("https://astrolabe.test/api/v1/login/sso/callback", fallback?.redirectUri)
    }

    @Test
    fun `issuer origins require an absolute host and match scheme host and effective port`() {
        assertNull(Origin.parse("not a URL"))
        assertNull(Origin.parse("//tenant.okta.test/path"))
        assertNull(Origin.parse("https:/path-only"))
        val origin = assertNotNull(Origin.parse("https://tenant.okta.test/path"))
        assertTrue(origin.matches(java.net.URI("HTTPS://TENANT.OKTA.TEST/another")))
        assertFalse(origin.matches(java.net.URI("http://tenant.okta.test/another")))
        assertFalse(origin.matches(java.net.URI("https://other.okta.test/another")))
        assertFalse(origin.matches(java.net.URI("https://tenant.okta.test:8443/another")))
        assertEquals(80, Origin.parse("http://tenant.okta.test")?.port)
        assertEquals(8443, Origin.parse("https://tenant.okta.test:8443")?.port)
    }

    @Test
    fun `attempt cookie is signed bound and expires`() {
        val now = Instant.parse("2026-01-01T00:00:00Z")
        val clock = Clock.fixed(now, ZoneOffset.UTC)
        val cookie = SsoStateCookie("jwt-secret", clock)
        val attempt = cookie.newAttempt()
        val sealed = cookie.seal(attempt)
        assertEquals(attempt.state, cookie.open(sealed)?.state)
        // The first signature character carries six full bits; the last carries two unused ones, so flipping it can decode alike.
        val (payload, signature) = sealed.split('.')
        assertNull(cookie.open("$payload.${flipped(signature.first())}${signature.drop(1)}"))
        assertNull(cookie.open("${flipped(payload.first())}${payload.drop(1)}.$signature"))
        assertNull(cookie.open(payload), "a missing signature")
        assertNull(SsoStateCookie("another-secret", clock).open(sealed))
        val expiredClock = Clock.fixed(now.plusSeconds(601), ZoneOffset.UTC)
        assertNull(SsoStateCookie("jwt-secret", expiredClock).open(sealed))
        assertEquals(43, pkceChallenge(attempt.verifier).length)
    }

    private fun flipped(char: Char) = if (char == 'A') 'B' else 'A'

    @Test
    fun `state and handoff stores are bounded single use and browser binding survives storage`() {
        var now = 1_000L
        val stores = SsoStores(clock = { now }, maxHandoffs = 1, maxSeen = 1)
        assertTrue(stores.firstUse("state-a", now + 100))
        assertFalse(stores.firstUse("state-a", now + 100))
        assertFailsWith<SsoStores.CapacityExceededException> { stores.firstUse("state-b", now + 100) }
        val binding = bindHash("browser-secret")
        val code = stores.issue(7u, 3, binding)
        assertFailsWith<SsoStores.CapacityExceededException> { stores.issue(8u, 4, binding) }
        assertNull(stores.consumeIfBound(code, bindHash("another-browser")))
        val handoff = assertNotNull(stores.consumeIfBound(code, binding))
        assertEquals(7u, handoff.userId)
        assertTrue(handoff.bindHash.contentEquals(binding))
        assertNull(stores.consumeIfBound(code, binding), "handoffs are single use")

        val expiring = stores.issue(9u, 5, binding)
        now += 60_001
        assertNull(stores.consumeIfBound(expiring, binding))
    }

    @Test
    fun `production transport refuses a name that resolves to a private address and audits it`() = runBlocking<Unit> {
        val loopbackName = assertNotNull(config("sso.issuer" to "https://localhost"))
        withAuditCapture { capture ->
            GuardedSsoHttp(loopbackName).use { http ->
                assertFailsWith<SsoHttpException> { http.getJson("https://localhost/.well-known/openid-configuration") }
            }
            val blocked = capture.events.single { it.message == "outbound.blocked" }
            assertTrue(blocked.hasKeyValue("scheme", "https"))
            assertTrue(blocked.hasKeyValue("host", "localhost"))
        }
    }

    @Test
    fun `a URL off the issuer origin is refused and audited with scheme and host only`() = runBlocking<Unit> {
        val oidc = assertNotNull(config())
        withAuditCapture { capture ->
            GuardedSsoHttp(oidc).use { http ->
                assertFailsWith<SsoHttpException> { http.getJson("https://other.okta.test/keys?secret=1") }
                assertFailsWith<SsoHttpException> { http.getJson("https://user@tenant.okta.test/keys") }
            }
            val events = capture.events.filter { it.message == "outbound.blocked" }
            assertEquals(2, events.size)
            assertTrue(events[0].hasKeyValue("scheme", "https") && events[0].hasKeyValue("host", "other.okta.test"))
            assertTrue(events.none { event -> event.keyValuePairs.orEmpty().any { "secret" in it.value.toString() } })
        }
    }

    @Test
    fun `a discovered endpoint off the issuer origin is audited as an outbound refusal`() = runBlocking<Unit> {
        val oidc = assertNotNull(config())
        val http = object : SsoHttp {
            override suspend fun getJson(url: String) = SsoHttpResponse(
                200,
                """{"issuer":"${oidc.issuer}","authorization_endpoint":"https://evil.example/authorize",""" +
                    """"token_endpoint":"${oidc.issuer}/token","jwks_uri":"${oidc.issuer}/keys"}""",
            )
            override suspend fun postForm(url: String, fields: Map<String, String>, basicAuth: Pair<String, String>) = error("not used")
        }
        withAuditCapture { capture ->
            assertFailsWith<SsoUpstreamException> { SsoDiscovery(oidc, { http }).endpoints() }
            val blocked = capture.events.single { it.message == "outbound.blocked" }
            assertTrue(blocked.hasKeyValue("host", "evil.example"))
        }
    }

    @Test
    fun `provider calls beyond the concurrency bound are refused at once`() = runBlocking<Unit> {
        val release = java.util.concurrent.CountDownLatch(1)
        val entered = java.util.concurrent.CountDownLatch(1)
        val server = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0)
        val issuer = "http://127.0.0.1:${server.address.port}/issuer"
        server.createContext("/issuer/slow") { exchange ->
            entered.countDown()
            release.await(10, java.util.concurrent.TimeUnit.SECONDS)
            exchange.sendResponseHeaders(200, 2)
            exchange.responseBody.use { it.write("{}".toByteArray()) }
        }
        server.start()
        try {
            val oidc = assertNotNull(config("sso.issuer" to issuer, development = true))
            GuardedSsoHttp(oidc, maxConcurrentCalls = 1).use { http ->
                val first = async(Dispatchers.IO) { http.getJson("$issuer/slow") }
                assertTrue(entered.await(10, java.util.concurrent.TimeUnit.SECONDS))
                assertTrue(assertFailsWith<SsoHttpException> { http.getJson("$issuer/slow") }.busy, "saturation is flagged busy")
                release.countDown()
                assertEquals(200, first.await().status)
                assertEquals(200, http.getJson("$issuer/slow").status, "the permit is released")
            }
        } finally {
            release.countDown()
            server.stop(0)
        }
    }

    @Test
    fun `ID token verification requires RS256 exact audience expiry issuer and nonce`() = runBlocking<Unit> {
        val issuer = "https://issuer.example.test"
        val oidc = assertNotNull(config("sso.issuer" to issuer))
        val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        val publicKey = pair.public as RSAPublicKey
        val encoder = Base64.getUrlEncoder().withoutPadding()
        val modulus = publicKey.modulus.toByteArray().let { bytes ->
            if (bytes.first() == 0.toByte()) bytes.copyOfRange(1, bytes.size) else bytes
        }
        val jwks = """{"keys":[{"kty":"RSA","use":"sig","kid":"key-1","n":"${
            encoder.encodeToString(modulus)
        }","e":"${encoder.encodeToString(publicKey.publicExponent.toByteArray())}"}]}"""
        val http = object : SsoHttp {
            override suspend fun getJson(url: String): SsoHttpResponse = if (url.endsWith("openid-configuration")) {
                SsoHttpResponse(
                    200,
                    """{"issuer":"$issuer","authorization_endpoint":"$issuer/auth","token_endpoint":"$issuer/token",""" +
                        """"jwks_uri":"$issuer/keys"}""",
                )
            } else {
                SsoHttpResponse(200, jwks)
            }

            override suspend fun postForm(
                url: String,
                fields: Map<String, String>,
                basicAuth: Pair<String, String>,
            ): SsoHttpResponse = error("not used")
        }
        val verifier = IdTokenVerifier(oidc, SsoDiscovery(oidc, { http }), { http })
        val now = System.currentTimeMillis()
        fun token(audiences: Array<out String>, nonce: String = "nonce", expiresAt: Long = now + 60_000): String =
            JWT.create().withKeyId("key-1").withIssuer(issuer).withAudience(*audiences).withSubject("opaque-subject")
                .withClaim("nonce", nonce).withIssuedAt(Date(now)).withExpiresAt(Date(expiresAt))
                .sign(Algorithm.RSA256(null, pair.private as RSAPrivateKey))

        assertEquals("opaque-subject", verifier.verify(token(arrayOf("client-id")), "nonce").subject)
        assertFailsWith<IdTokenRejectedException> { verifier.verify(token(arrayOf("client-id")), "wrong") }
        assertFailsWith<IdTokenRejectedException> { verifier.verify(token(arrayOf("client-id", "other")), "nonce") }
        assertFailsWith<IdTokenRejectedException> { verifier.verify(token(arrayOf("client-id"), expiresAt = now - 120_000), "nonce") }
        val wrongAlgorithm = JWT.create().withKeyId("key-1").withIssuer(issuer).withAudience("client-id")
            .withSubject("opaque-subject").withClaim("nonce", "nonce").withExpiresAt(Date(now + 60_000))
            .sign(Algorithm.HMAC256("not-the-provider-key"))
        assertFailsWith<IdTokenRejectedException> { verifier.verify(wrongAlgorithm, "nonce") }
    }

    @Test
    fun `provider JSON is refused before parsing when structural ceilings are exceeded`() {
        val tooDeep = "{\"a\":".repeat(513) + "0" + "}".repeat(513)
        assertNull(parseObject(tooDeep))

        val tooManyNodes = buildString {
            append('{')
            repeat(70_000) { index ->
                if (index > 0) append(',')
                append("\"a")
                append(index)
                append("\":0")
            }
            append('}')
        }
        assertTrue(tooManyNodes.toByteArray().size < MAX_SSO_HTTP_BODY_BYTES)
        assertNull(parseObject(tooManyNodes))
    }

    @Test
    fun `discovery rejects provider mismatch malformed documents and foreign endpoints`() = runBlocking<Unit> {
        val oidc = assertNotNull(config())
        suspend fun load(body: String, status: Int = 200): SsoEndpoints {
            val http = object : SsoHttp {
                override suspend fun getJson(url: String) = SsoHttpResponse(status, body)
                override suspend fun postForm(
                    url: String,
                    fields: Map<String, String>,
                    basicAuth: Pair<String, String>,
                ) = error("not used")
            }
            return SsoDiscovery(oidc, { http }).endpoints()
        }
        fun document(
            issuer: String = oidc.issuer,
            authorization: String? = "${oidc.issuer}/authorize",
            token: String? = "${oidc.issuer}/token",
            jwks: String? = "${oidc.issuer}/keys",
        ): String = buildString {
            append("{\"issuer\":\"").append(issuer).append('"')
            if (authorization != null) append(",\"authorization_endpoint\":\"").append(authorization).append('"')
            if (token != null) append(",\"token_endpoint\":\"").append(token).append('"')
            if (jwks != null) append(",\"jwks_uri\":\"").append(jwks).append('"')
            append('}')
        }

        assertFailsWith<SsoUpstreamException> { load("{}", status = 503) }
        assertFailsWith<SsoUpstreamException> { load("not json") }
        assertFailsWith<SsoUpstreamException> { load(document(issuer = "https://another.okta.test")) }
        assertFailsWith<SsoUpstreamException> { load(document(authorization = null)) }
        assertFailsWith<SsoUpstreamException> { load(document(authorization = "not a URL")) }
        assertFailsWith<SsoUpstreamException> { load(document(token = "https://another.okta.test/token")) }
        assertFailsWith<SsoUpstreamException> { load(document(jwks = "https://user@tenant.okta.test/keys")) }
        assertFailsWith<SsoUpstreamException> { load(document(jwks = "${oidc.issuer}/keys#fragment")) }
        assertFailsWith<SsoUpstreamException> { load(document(token = "https://tenant.okta.test:8443/token")) }
    }

    @Test
    fun `discovery of a slash-ending issuer asks the trimmed well-known URL and compares the issuer verbatim`() = runBlocking<Unit> {
        val slashed = "https://tenant.okta.test/oauth2/default/"
        val oidc = assertNotNull(config("sso.issuer" to slashed))
        val requested = mutableListOf<String>()
        fun http(issuerClaim: String) = object : SsoHttp {
            override suspend fun getJson(url: String): SsoHttpResponse {
                requested += url
                return SsoHttpResponse(
                    200,
                    """{"issuer":"$issuerClaim","authorization_endpoint":"${slashed}authorize","token_endpoint":"${slashed}token",""" +
                        """"jwks_uri":"${slashed}keys"}""",
                )
            }
            override suspend fun postForm(url: String, fields: Map<String, String>, basicAuth: Pair<String, String>) = error("not used")
        }
        val accepted = http(slashed)
        assertEquals("${slashed}token", SsoDiscovery(oidc, { accepted }).endpoints().tokenEndpoint)
        assertEquals(listOf("https://tenant.okta.test/oauth2/default/.well-known/openid-configuration"), requested)
        val unslashed = http(slashed.trimEnd('/'))
        assertFailsWith<SsoIssuerMismatchException> { SsoDiscovery(oidc, { unslashed }).endpoints() }
    }

    @Test
    fun `client secret basic form encodes each credential before joining`() {
        val expected = "Basic " + Base64.getEncoder().encodeToString(
            "client%3A+id:s%2B%2F+%25%C3%A9".toByteArray(),
        )
        assertEquals(expected, clientSecretBasic("client: id", "s+/ %é"))
    }

    @Test
    fun `guarded development transport performs bounded same-origin GET and POST`() = runBlocking<Unit> {
        val requestMethod = AtomicReference<String>()
        val requestBody = AtomicReference<String>()
        val authorization = AtomicReference<String>()
        val server = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0)
        val issuer = "http://127.0.0.1:${server.address.port}/issuer"
        server.createContext("/issuer/.well-known/openid-configuration") { exchange ->
            requestMethod.set(exchange.requestMethod)
            val response = """{"issuer":"$issuer","authorization_endpoint":"$issuer/auth",""" +
                """"token_endpoint":"$issuer/token","jwks_uri":"$issuer/keys"}"""
            val bytes = response.toByteArray()
            exchange.sendResponseHeaders(200, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.createContext("/issuer/token") { exchange ->
            requestMethod.set(exchange.requestMethod)
            requestBody.set(exchange.requestBody.use { String(it.readAllBytes()) })
            authorization.set(exchange.requestHeaders.getFirst("Authorization"))
            val bytes = """{"id_token":"opaque"}""".toByteArray()
            exchange.sendResponseHeaders(200, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.createContext("/issuer/declared-oversized") { exchange ->
            exchange.sendResponseHeaders(200, MAX_SSO_HTTP_BODY_BYTES.toLong() + 1)
            exchange.responseBody.close()
        }
        server.createContext("/issuer/oversized") { exchange ->
            exchange.sendResponseHeaders(200, 0)
            exchange.responseBody.use { it.write(ByteArray(MAX_SSO_HTTP_BODY_BYTES + 1)) }
        }
        server.start()
        try {
            val developmentConfig = assertNotNull(
                config(
                    "sso.issuer" to issuer,
                    "sso.redirectUri" to "http://127.0.0.1:${server.address.port}/api/v1/login/sso/callback",
                    development = true,
                ),
            )
            GuardedSsoHttp(developmentConfig).use { http ->
                val endpoints = SsoDiscovery(developmentConfig, { http }).endpoints()
                assertEquals("GET", requestMethod.get())
                assertEquals("$issuer/token", endpoints.tokenEndpoint)

                val token = http.postForm(
                    endpoints.tokenEndpoint,
                    linkedMapOf("grant_type" to "authorization_code", "code" to "a+b c"),
                    "client: id" to "s+/ %é",
                )
                assertEquals(200, token.status)
                assertEquals("""{"id_token":"opaque"}""", token.body)
                assertEquals("POST", requestMethod.get())
                assertEquals("grant_type=authorization_code&code=a%2Bb+c", requestBody.get())
                assertEquals(clientSecretBasic("client: id", "s+/ %é"), authorization.get())

                assertFailsWith<SsoHttpException> { http.getJson("$issuer/declared-oversized") }
                assertFailsWith<SsoHttpException> { http.getJson("$issuer/oversized") }
                assertFailsWith<SsoHttpException> {
                    http.getJson("http://localhost:${server.address.port}/issuer/keys")
                }
            }
        } finally {
            server.stop(0)
        }
    }
}
