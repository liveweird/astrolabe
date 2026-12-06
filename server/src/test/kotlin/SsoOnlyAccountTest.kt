package ch.nokillswit

import ch.nokillswit.auth.LoginResponse
import ch.nokillswit.auth.RefreshRequest
import ch.nokillswit.auth.issueAccessToken
import ch.nokillswit.auth.verifyPassword
import ch.nokillswit.plugins.JwtConfig
import ch.nokillswit.auth.PasswordResetConfirmRequest
import ch.nokillswit.auth.PasswordResetRequest
import ch.nokillswit.plugins.ProblemDetail
import ch.nokillswit.users.PasswordUpdateRequest
import ch.nokillswit.users.SSO_PASSWORD_UNAVAILABLE_PROBLEM
import ch.nokillswit.users.UserPageResponse
import ch.nokillswit.users.UserResponse
import ch.nokillswit.users.UserRole
import ch.nokillswit.users.UserService
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction
import org.jetbrains.exposed.v1.r2dbc.update
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.plugins.DefaultRequest
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.http.HttpHeaders
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

private const val ISSUER = "https://identity.test/oauth2/default"
private const val STRONG_PASSWORD = "a-strong-password-1"

/**
 * An account is Okta-only (2.3.1 D1) exactly while Okta can let it in (`isOktaOnly`: SSO enabled, the binding at the configured issuer, a
 * regular user): then no password login, no reset, no self password change, and none of it disclosed. Otherwise the password is
 * the fallback.
 */
class SsoOnlyAccountTest {
    @Test
    fun `a linked account cannot sign in with its password and is refused exactly like an unknown email`() = testApplication {
        enableSso()
        val email = uniqueEmail("sso-only-login")
        val id = TestUsers.seed(email, STRONG_PASSWORD, role = UserRole.USER)
        val client = jsonClient()
        assertEquals(HttpStatusCode.OK, client.login(email, STRONG_PASSWORD).status)

        TestUsers.service.setSsoIdentity(id, ISSUER, "sub-${email.take(8)}")
        withAuditCapture { audit ->
            val linked = client.login(email, STRONG_PASSWORD)
            val unknown = client.login(uniqueEmail("sso-only-unknown"), STRONG_PASSWORD)
            assertEquals(HttpStatusCode.Unauthorized, linked.status)
            assertEquals(HttpStatusCode.Unauthorized, unknown.status)
            // The same problem document: nothing in the answer says the account exists, let alone that it is linked.
            assertEquals(unknown.body<ProblemDetail>(), linked.body<ProblemDetail>())
            val refused = audit.events.single { it.message == "login.failure" && it.hasKeyValue("email", email) }
            assertTrue(refused.hasKeyValue("reason", "sso_only"))
            assertTrue(audit.events.none { it.message == "login.success" && it.hasKeyValue("email", email) })
        }

        // Unlinking restores the password door.
        TestUsers.service.setSsoIdentity(id, null, null)
        assertEquals(HttpStatusCode.OK, client.login(email, STRONG_PASSWORD).status)
    }

    @Test
    fun `a refresh token minted by a password login before the link is dead after it`() = testApplication {
        usePostgresTestcontainer()
        val email = uniqueEmail("sso-only-refresh")
        val id = TestUsers.seed(email, STRONG_PASSWORD, role = UserRole.USER)
        val client = jsonClient()
        val session = client.login(email, STRONG_PASSWORD).body<LoginResponse>()
        TestUsers.service.setSsoIdentity(id, ISSUER, "sub-refresh-$id")
        withAuditCapture { audit ->
            assertEquals(HttpStatusCode.Unauthorized, client.postJson("/api/v1/refresh", RefreshRequest(session.refreshToken)).status)
            val event = audit.events.single { it.message == "refresh.rejected" }
            assertTrue(event.hasKeyValue("reason", "credential_changed"))
        }
    }

    @Test
    fun `refused logins of a linked account feed the same lockout as an unknown email`() = testApplication {
        enableSso("security.lockout.threshold" to "2")
        val email = uniqueEmail("sso-only-lock")
        val id = TestUsers.seed(email, STRONG_PASSWORD, role = UserRole.USER)
        TestUsers.service.setSsoIdentity(id, ISSUER, "sub-lock-${id}")
        val client = jsonClient()
        assertEquals(HttpStatusCode.Unauthorized, client.login(email, STRONG_PASSWORD).status)
        assertEquals(HttpStatusCode.Unauthorized, client.login(email, STRONG_PASSWORD).status)
        assertEquals(HttpStatusCode.TooManyRequests, client.login(email, STRONG_PASSWORD).status)
    }

    @Test
    fun `a password reset request for a linked account answers 202, sends nothing and audits the refusal`() = testApplication {
        enableSso()
        val email = uniqueEmail("sso-only-reset")
        val id = TestUsers.seed(email, STRONG_PASSWORD, role = UserRole.USER)
        TestUsers.service.setSsoIdentity(id, ISSUER, "sub-reset-$id")
        val mail = LogCapture("ch.nokillswit.mail")
        val audit = LogCapture("ch.nokillswit.audit")
        try {
            assertEquals(HttpStatusCode.Accepted, jsonClient().postJson("/api/v1/password-reset", PasswordResetRequest(email)).status)
            val refused = assertNotNull(
                audit.awaitEvent { it.message == "password_reset.refused" && it.hasKeyValue("userId", id.toLong()) },
            )
            assertTrue(refused.hasKeyValue("reason", "sso_linked"))
            assertTrue(audit.events.none { it.message == "password_reset.link_sent" && it.hasKeyValue("email", email) })
            assertTrue(mail.events.none { "To: $email" in it.formattedMessage }, "no link is mailed")
            assertTrue(resetTokenHashes(id).isEmpty(), "no grant is minted")
        } finally {
            mail.detach()
            audit.detach()
        }
    }

    @Test
    fun `a reset link of an account that was linked afterwards is refused with the uniform 401 and audited`() = testApplication {
        enableSso()
        val email = uniqueEmail("sso-only-confirm")
        val id = TestUsers.seed(email, "old-password-123", role = UserRole.USER)
        val resets = newPasswordResetService()
        val token = assertNotNull(resets.issueToken(id, 0, email))
        TestUsers.service.setSsoIdentity(id, ISSUER, "sub-confirm-$id")
        val client = jsonClient()
        withAuditCapture { audit ->
            val reply = client.postJson("/api/v1/password-reset/confirm", PasswordResetConfirmRequest(token, STRONG_PASSWORD))
            assertEquals(HttpStatusCode.Unauthorized, reply.status)
            val rejected = audit.events.single { it.message == "password_reset.rejected" }
            assertTrue(rejected.hasKeyValue("reason", "sso_linked"))
        }
        assertEquals(HttpStatusCode.Unauthorized, client.login(email, STRONG_PASSWORD).status)
        assertTrue(verifyPassword("old-password-123", TestUsers.service.read(id)!!.passwordHash), "the password was not touched")
        // A grant for a linked account cannot be minted at all (the lock re-checks the binding).
        val current = TestUsers.service.read(id)!!
        assertEquals(
            ch.nokillswit.auth.PasswordResetService.IssueOutcome.Stale,
            resets.issue(id, current.credentialRevision, email, ISSUER),
        )
    }

    @Test
    fun `a linked user's own password change is refused before the current password is checked, and audited`() = testApplication {
        enableSso()
        val email = uniqueEmail("sso-only-change")
        val id = TestUsers.seed(email, STRONG_PASSWORD, role = UserRole.USER)
        TestUsers.service.setSsoIdentity(id, ISSUER, "sub-change-$id")
        // The session of an Okta sign-in (minted here at the account's current revision; the exchange itself is SsoLoginTest's).
        val revision = TestUsers.service.read(id)!!.credentialRevision
        val bearer = bearerFor(id, email, revision)
        withAuditCapture { audit ->
            // A WRONG current password still gets the 409, not a 403: nothing is verified, nothing counted.
            val reply = bearer.putJson("/api/v1/users/$id/password", PasswordUpdateRequest("another-strong-pw-2", "wrong-current"))
            assertEquals(HttpStatusCode.Conflict, reply.status)
            assertEquals(SSO_PASSWORD_UNAVAILABLE_PROBLEM, reply.body<ProblemDetail>().type)
            val event = audit.events.single { it.message == "password.change_refused" }
            assertTrue(event.hasKeyValue("targetUserId", id.toLong()))
            assertTrue(event.hasKeyValue("reason", "sso_linked"))
            assertTrue(audit.events.none { it.message == "password.changed" })
            // A refused new password (400) still wins, like for everyone: validation precedes the refusal.
            val tooShort = bearer.putJson("/api/v1/users/$id/password", PasswordUpdateRequest("short", "x"))
            assertEquals(HttpStatusCode.BadRequest, tooShort.status)
        }
        assertTrue(verifyPassword(STRONG_PASSWORD, TestUsers.service.read(id)!!.passwordHash), "the stored password is untouched")

        // An unlinked account's own change is unaffected.
        val plainEmail = uniqueEmail("sso-only-change-plain")
        val plainId = TestUsers.seed(plainEmail, STRONG_PASSWORD, role = UserRole.USER)
        val plain = authedClient(plainEmail, STRONG_PASSWORD)
        assertEquals(
            HttpStatusCode.NoContent,
            plain.putJson("/api/v1/users/$plainId/password", PasswordUpdateRequest("another-strong-pw-2", STRONG_PASSWORD)).status,
        )
    }

    /** The app with single sign-on enabled at [issuer] (the other Okta settings are placeholders: no exchange runs here). */
    private suspend fun ApplicationTestBuilder.enableSso(vararg more: Pair<String, String>, issuer: String = ISSUER) {
        configureApp(
            "sso.enabled" to "true",
            "sso.issuer" to issuer,
            "sso.clientId" to "test-client",
            "sso.clientSecret" to "test-secret",
            "sso.redirectUri" to "https://app.test/api/v1/login/sso/callback",
            *more,
        )
        startApplication()
    }

    private suspend fun linkedUser(prefix: String): Pair<UInt, String> {
        val email = uniqueEmail(prefix)
        val id = TestUsers.seed(email, STRONG_PASSWORD, role = UserRole.USER)
        TestUsers.service.setSsoIdentity(id, ISSUER, "sub-$prefix-$id")
        return id to email
    }

    /** Everything a password offers, asserted open: sign-in, the reset link, the grant and the self change. */
    private suspend fun ApplicationTestBuilder.assertPasswordDoorsOpen(id: UInt, email: String) {
        val client = jsonClient()
        val admin = seededClient("sso-open-admin", UserRole.ADMIN)
        val listed = admin.get("/api/v1/users?email=${email.substringBefore("@")}").body<UserPageResponse>().items.single { it.id == id }
        assertFalse(listed.ssoLinked, "the flag reads false while the binding is not in effect")
        assertTrue(admin.get("/api/v1/users?ssoLinked=true&email=${email.substringBefore("@")}").body<UserPageResponse>().items.isEmpty())
        assertEquals(HttpStatusCode.OK, client.login(email, STRONG_PASSWORD).status)
        val audit = LogCapture("ch.nokillswit.audit")
        try {
            assertEquals(HttpStatusCode.Accepted, client.postJson("/api/v1/password-reset", PasswordResetRequest(email)).status)
            assertNotNull(audit.awaitEvent { it.message == "password_reset.link_sent" && it.hasKeyValue("email", email) })
        } finally {
            audit.detach()
        }
        val resets = newPasswordResetService()
        val token = assertNotNull(resets.issueToken(id, TestUsers.service.read(id)!!.credentialRevision, email))
        assertEquals(
            HttpStatusCode.NoContent,
            client.postJson("/api/v1/password-reset/confirm", PasswordResetConfirmRequest(token, "reset-strong-password-3")).status,
        )
        val own = authedClient(email, "reset-strong-password-3")
        assertEquals(
            HttpStatusCode.NoContent,
            own.putJson("/api/v1/users/$id/password", PasswordUpdateRequest("another-strong-pw-2", "reset-strong-password-3")).status,
        )
    }

    private fun ApplicationTestBuilder.bearerFor(id: UInt, email: String, revision: Long): HttpClient {
        val jwt = JwtConfig("secret", "http://0.0.0.0:8086/", "astrolabe-api", "astrolabe", 900, 86_400)
        val token = jwt.issueAccessToken(id, email, emptySet(), emptySet(), revision, ssoSignedInAt = System.currentTimeMillis()).token
        return createClient {
            testClientDefaults()
            install(DefaultRequest) { header(HttpHeaders.Authorization, "Bearer $token") }
        }
    }

    @Test
    fun `with single sign-on disabled a linked account keeps every password door and the filter matches nothing`() = testApplication {
        usePostgresTestcontainer()
        val (id, email) = linkedUser("sso-off")
        assertPasswordDoorsOpen(id, email)
    }

    @Test
    fun `a binding at another issuer than the configured one is inert and the password still works`() = testApplication {
        enableSso(issuer = "https://other-identity.test/oauth2/default")
        val (id, email) = linkedUser("sso-other-issuer")
        assertPasswordDoorsOpen(id, email)
    }

    @Test
    fun `a dormant binding on an administrator, left by 2-3-0 is inert and the password works`() = testApplication {
        enableSso()
        val (id, email) = linkedUser("sso-admin-dormant")
        suspendTransaction(sharedDatabaseForTests()) {
            UserService.Users.update({ UserService.Users.id eq id }) { it[UserService.Users.role] = UserRole.ADMIN.name }
        }
        assertPasswordDoorsOpen(id, email)
    }

    @Test
    fun `the Users list shows only the fact of a link and filters on it`() = testApplication {
        enableSso()
        val admin = seededClient("sso-flag-admin", UserRole.ADMIN)
        val prefix = "sso-flag-${java.util.UUID.randomUUID().toString().take(8)}"
        val linkedId = TestUsers.seed(uniqueEmail("$prefix-linked"), "pw", role = UserRole.USER)
        val plainId = TestUsers.seed(uniqueEmail("$prefix-plain"), "pw", role = UserRole.USER)
        TestUsers.service.setSsoIdentity(linkedId, ISSUER, "sub-flag-$linkedId")

        fun UserPageResponse.byId(id: UInt): UserResponse? = items.firstOrNull { it.id == id }
        val all = admin.get("/api/v1/users?email=$prefix&pageSize=100").body<UserPageResponse>()
        assertTrue(assertNotNull(all.byId(linkedId)).ssoLinked)
        assertFalse(assertNotNull(all.byId(plainId)).ssoLinked)

        val linkedOnly = admin.get("/api/v1/users?email=$prefix&ssoLinked=true").body<UserPageResponse>()
        assertEquals(listOf(linkedId), linkedOnly.items.map { it.id })
        val unlinkedOnly = admin.get("/api/v1/users?email=$prefix&ssoLinked=false").body<UserPageResponse>()
        assertEquals(listOf(plainId), unlinkedOnly.items.map { it.id })
        assertEquals(HttpStatusCode.BadRequest, admin.get("/api/v1/users?ssoLinked=maybe").status)
        assertEquals(HttpStatusCode.BadRequest, admin.get("/api/v1/users?ssoLinked=true&ssoLinked=false").status)
        // Only the fact: the response never carries the issuer or the subject.
        assertFalse(admin.get("/api/v1/users/$linkedId").body<String>().contains("sub-flag-$linkedId"))
    }
}
