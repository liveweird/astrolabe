package ch.nokillswit

import ch.nokillswit.auth.LoginResponse
import ch.nokillswit.auth.RefreshRequest
import ch.nokillswit.auth.issueAccessToken
import ch.nokillswit.auth.issueRefreshToken
import ch.nokillswit.plugins.JwtConfig
import ch.nokillswit.users.UserRole
import com.auth0.jwt.JWT
import com.auth0.jwt.algorithms.Algorithm
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import java.util.Date
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val HOUR = 3_600_000L
private val JWT_CONFIG = JwtConfig("secret", "http://0.0.0.0:8086/", "astrolabe-api", "astrolabe", 900, 86_400)

/** The absolute lifetime of an Okta-started session (2.3.1 D2): marked tokens, carried through refresh, refused past the limit. */
class SsoSessionLifetimeTest {
    private suspend fun seedLinked(): Triple<UInt, String, Long> {
        val email = uniqueEmail("sso-session")
        val id = TestUsers.seed(email, "pw", role = UserRole.USER)
        TestUsers.service.setSsoIdentity(id, "https://identity.test/oauth2/default", "sub-session-$id")
        return Triple(id, email, TestUsers.service.read(id)!!.credentialRevision)
    }

    private suspend fun HttpClient.refreshWith(token: String) = postJson("/api/v1/refresh", RefreshRequest(token))

    private fun ssoRefreshToken(id: UInt, email: String, revision: Long, signedInAt: Long) =
        JWT_CONFIG.issueRefreshToken(id, email, emptySet(), emptySet(), revision, signedInAt).token

    @Test
    fun `refresh keeps the sign-in marking and time unchanged in both tokens, however often it runs`() = testApplication {
        usePostgresTestcontainer()
        val (id, email, revision) = seedLinked()
        val signedInAt = System.currentTimeMillis() - 2 * HOUR
        val client = jsonClient()
        var refresh = ssoRefreshToken(id, email, revision, signedInAt)
        repeat(3) {
            val reply = client.postJson("/api/v1/refresh", RefreshRequest(refresh))
            assertEquals(HttpStatusCode.OK, reply.status)
            val pair = reply.body<LoginResponse>()
            assertEquals(signedInAt, JWT.decode(pair.token).getClaim("ssoAt").asLong(), "the access token carries the sign-in time")
            assertEquals(signedInAt, JWT.decode(pair.refreshToken).getClaim("ssoAt").asLong(), "so does the refresh token")
            refresh = pair.refreshToken
        }
    }

    @Test
    fun `refresh past the absolute lifetime is the ordinary audited 401 however fresh the token is`() = testApplication {
        usePostgresTestcontainer()
        val (id, email, revision) = seedLinked()
        val client = jsonClient()
        // The default is 12 hours: 11 still refreshes, 13 does not (the token itself was minted a moment ago).
        assertEquals(
            HttpStatusCode.OK,
            client.refreshWith(ssoRefreshToken(id, email, revision, System.currentTimeMillis() - 11 * HOUR)).status,
        )
        withAuditCapture { audit ->
            // Hand-made: the server itself no longer mints a token that outlives the cap, so an expired SSO session's token
            // that is otherwise valid (a longer configured lifetime, a clock step) is built here.
            val expired = JWT.create()
                .withAudience("astrolabe-api")
                .withIssuer("http://0.0.0.0:8086/")
                .withExpiresAt(Date(System.currentTimeMillis() + 60_000))
                .withJWTId(UUID.randomUUID().toString())
                .withClaim("email", email)
                .withClaim("userId", id.toLong())
                .withClaim("typ", "refresh")
                .withClaim("credentialRevision", revision)
                .withClaim("ssoAt", System.currentTimeMillis() - 13 * HOUR)
                .sign(Algorithm.HMAC256("secret"))
            assertEquals(HttpStatusCode.Unauthorized, client.postJson("/api/v1/refresh", RefreshRequest(expired)).status)
            val event = audit.events.single { it.message == "refresh.rejected" }
            assertTrue(event.hasKeyValue("reason", "sso_session_expired"))
            assertTrue(event.hasKeyValue("userId", id.toLong()))
        }
    }

    @Test
    fun `the lifetime is configurable`() = testApplication {
        configureApp("sso.sessionMaxHours" to "1")
        startApplication()
        val (id, email, revision) = seedLinked()
        val client = jsonClient()
        assertEquals(
            HttpStatusCode.Unauthorized,
            client.refreshWith(ssoRefreshToken(id, email, revision, System.currentTimeMillis() - 2 * HOUR)).status,
        )
        assertEquals(
            HttpStatusCode.OK,
            client.refreshWith(ssoRefreshToken(id, email, revision, System.currentTimeMillis() - HOUR / 2)).status,
        )
    }

    @Test
    fun `no token of an Okta session outlives its absolute lifetime, the access token included`() = testApplication {
        usePostgresTestcontainer()
        val (id, email, revision) = seedLinked()
        val limit = 12 * HOUR
        // Five minutes of the session are left; the access token would naturally live 15 minutes, the refresh token longer.
        val signedInAt = System.currentTimeMillis() - limit + 5 * 60_000
        val pair = jsonClient().refreshWith(ssoRefreshToken(id, email, revision, signedInAt)).body<LoginResponse>()
        assertEquals(signedInAt + limit, pair.expiresAt, "the access token expires at the cap, not a lifetime later")
        assertEquals(signedInAt + limit, pair.refreshExpiresAt)
        // A fresh session keeps its natural lifetimes (the cap is far away).
        val fresh = JWT_CONFIG.issueAccessToken(id, email, emptySet(), emptySet(), revision, System.currentTimeMillis())
        assertTrue(fresh.expiresAt - System.currentTimeMillis() in 800_000..900_000, "natural 900 s lifetime: ${fresh.expiresAt}")
        // A password session is never capped.
        val plain = JWT_CONFIG.issueAccessToken(id, email, emptySet(), emptySet(), revision)
        assertTrue(plain.expiresAt - System.currentTimeMillis() in 800_000..900_000)
    }

    @Test
    fun `a password session carries no marking and never expires by this rule`() = testApplication {
        usePostgresTestcontainer()
        val email = uniqueEmail("sso-session-password")
        TestUsers.seed(email, "pw", role = UserRole.USER)
        val client = jsonClient()
        val session = client.login(email, "pw").body<LoginResponse>()
        assertTrue(JWT.decode(session.token).getClaim("ssoAt").isMissing)
        val renewed = client.postJson("/api/v1/refresh", RefreshRequest(session.refreshToken)).body<LoginResponse>()
        assertTrue(JWT.decode(renewed.token).getClaim("ssoAt").isMissing)
        assertTrue(JWT.decode(renewed.refreshToken).getClaim("ssoAt").isMissing)
    }

    @Test
    fun `a marking that is not an integral time is malformed`() = testApplication {
        usePostgresTestcontainer()
        val (id, email, revision) = seedLinked()
        fun token(mark: (com.auth0.jwt.JWTCreator.Builder) -> Unit) = JWT.create()
            .withAudience("astrolabe-api")
            .withIssuer("http://0.0.0.0:8086/")
            .withExpiresAt(Date(System.currentTimeMillis() + 60_000))
            .withJWTId(UUID.randomUUID().toString())
            .withClaim("email", email)
            .withClaim("userId", id.toLong())
            .withClaim("typ", "refresh")
            .withClaim("credentialRevision", revision)
            .also(mark)
            .sign(Algorithm.HMAC256("secret"))
        val client = jsonClient()
        withAuditCapture { audit ->
            val malformed = listOf(
                token { it.withClaim("ssoAt", "now") },
                token { it.withClaim("ssoAt", 1.5) },
                token { it.withClaim("ssoAt", -1L) },
            )
            for (bad in malformed) {
                assertEquals(HttpStatusCode.Unauthorized, client.postJson("/api/v1/refresh", RefreshRequest(bad)).status)
            }
            assertEquals(3, audit.events.count { it.message == "refresh.rejected" && it.hasKeyValue("reason", "malformed") })
        }
    }

    @Test
    fun `tokens minted without a sign-in time differ from marked ones only by the claim`() {
        val plain = JWT_CONFIG.issueAccessToken(1u, "a@b.c", emptySet(), emptySet(), 0).token
        val marked = JWT_CONFIG.issueAccessToken(1u, "a@b.c", emptySet(), emptySet(), 0, 42L).token
        assertNull(JWT.decode(plain).getClaim("ssoAt").asLong())
        assertEquals(42L, JWT.decode(marked).getClaim("ssoAt").asLong())
        assertNotEquals(plain, marked)
    }

    @Test
    fun `a malformed lifetime refuses startup`() {
        for (bad in listOf("0", "-3", "soon", "721")) {
            testApplication {
                configureApp("sso.sessionMaxHours" to bad)
                assertStartupFails("sso.sessionMaxHours") { startApplication() }
            }
        }
    }
}
