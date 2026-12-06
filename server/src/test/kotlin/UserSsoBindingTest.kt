package ch.nokillswit

import ch.nokillswit.users.SsoIdentityResponse
import ch.nokillswit.users.SsoIdentityUpdateRequest
import ch.nokillswit.users.UserRole
import ch.nokillswit.users.UserService.SsoLinkMutation
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val TEST_ISSUER = "https://identity.test/oauth2/default"

class UserSsoBindingTest {
    @Test
    fun `link lookup and clear are revisioned while an identical link is idempotent`() = testApplication {
        usePostgresTestcontainer()
        val id = TestUsers.seed(uniqueEmail("sso-service"), "pw", role = UserRole.USER)
        val initial = TestUsers.service.read(id)!!.credentialRevision

        assertEquals(SsoLinkMutation.CHANGED, TestUsers.service.setSsoIdentity(id, TEST_ISSUER, "00u-subject"))
        assertEquals(id, TestUsers.service.findSsoUser(TEST_ISSUER, "00u-subject")?.first)
        assertNull(TestUsers.service.findSsoUser(TEST_ISSUER, "not a storable subject"))
        assertEquals(initial + 1, TestUsers.service.read(id)!!.credentialRevision)

        assertEquals(SsoLinkMutation.UNCHANGED, TestUsers.service.setSsoIdentity(id, TEST_ISSUER, "00u-subject"))
        assertEquals(initial + 1, TestUsers.service.read(id)!!.credentialRevision)

        assertEquals(SsoLinkMutation.CHANGED, TestUsers.service.setSsoIdentity(id, null, null))
        assertNull(TestUsers.service.findSsoUser(TEST_ISSUER, "00u-subject"))
        assertEquals(initial + 2, TestUsers.service.read(id)!!.credentialRevision)
    }

    @Test
    fun `only regular accounts with email MFA disabled can be newly linked`() = testApplication {
        usePostgresTestcontainer()
        val admin = TestUsers.seed(uniqueEmail("sso-admin"), "pw", role = UserRole.ADMIN)
        assertEquals(SsoLinkMutation.INELIGIBLE, TestUsers.service.setSsoIdentity(admin, TEST_ISSUER, "admin-sub"))

        val mfa = TestUsers.seed(uniqueEmail("sso-mfa"), "pw", role = UserRole.USER)
        TestUsers.service.setDisabledFeatures(mfa, emptySet())
        assertEquals(SsoLinkMutation.INELIGIBLE, TestUsers.service.setSsoIdentity(mfa, TEST_ISSUER, "mfa-sub"))
        assertNull(TestUsers.service.findSsoUser(TEST_ISSUER, "mfa-sub"))
    }

    @Test
    fun `promotion and enabling email MFA revoke sessions of linked accounts only`() = testApplication {
        usePostgresTestcontainer()
        val promoted = TestUsers.seed(uniqueEmail("sso-promote"), "pw", role = UserRole.USER)
        TestUsers.service.setSsoIdentity(promoted, TEST_ISSUER, "promote-sub")
        val beforePromotion = TestUsers.service.read(promoted)!!.credentialRevision
        val existing = TestUsers.service.read(promoted)!!
        TestUsers.service.updateGuarded(promoted, existing.name, existing.email, UserRole.ADMIN)
        assertEquals(beforePromotion + 1, TestUsers.service.read(promoted)!!.credentialRevision)

        val mfa = TestUsers.seed(uniqueEmail("sso-enable-mfa"), "pw", role = UserRole.USER)
        TestUsers.service.setSsoIdentity(mfa, TEST_ISSUER, "mfa-revoke-sub")
        val beforeMfa = TestUsers.service.read(mfa)!!.credentialRevision
        TestUsers.service.setDisabledFeatures(mfa, emptySet())
        assertEquals(beforeMfa + 1, TestUsers.service.read(mfa)!!.credentialRevision)
        assertNull(TestUsers.service.findSsoUser(TEST_ISSUER, "mfa-revoke-sub"))

        val unlinked = TestUsers.seed(uniqueEmail("sso-unlinked"), "pw", role = UserRole.USER)
        val beforeUnlinked = TestUsers.service.read(unlinked)!!.credentialRevision
        TestUsers.service.setDisabledFeatures(unlinked, emptySet())
        assertEquals(beforeUnlinked, TestUsers.service.read(unlinked)!!.credentialRevision)
    }

    @Test
    fun `admin binding routes guard before decoding validate subjects and expose explicit nulls`() = testApplication {
        configureApp(
            "sso.enabled" to "true",
            "sso.issuer" to TEST_ISSUER,
            "sso.clientId" to "test-client",
            "sso.clientSecret" to "test-secret",
            "sso.redirectUri" to "https://app.test/api/v1/login/sso/callback",
        )
        startApplication()
        val admin = seededClient("sso-route-admin", UserRole.ADMIN)
        val plain = seededClient("sso-route-plain", UserRole.USER)
        val target = TestUsers.seed(uniqueEmail("sso-route-target"), "pw", role = UserRole.USER)
        val path = "/api/v1/users/$target/sso"

        assertEquals(HttpStatusCode.Forbidden, plain.get(path).status)
        val malformed = plain.put(path) {
            contentType(ContentType.Application.Json)
            setBody("not-json")
        }
        assertEquals(HttpStatusCode.Forbidden, malformed.status)

        assertEquals(HttpStatusCode.BadRequest, admin.putJson(path, SsoIdentityUpdateRequest("bad subject")).status)
        assertEquals(HttpStatusCode.NotFound, admin.get("/api/v1/users/2000000000/sso").status)
        assertEquals(
            HttpStatusCode.NotFound,
            admin.putJson("/api/v1/users/2000000000/sso", SsoIdentityUpdateRequest(null)).status,
        )
        val before = admin.get(path).body<SsoIdentityResponse>()
        assertEquals(TEST_ISSUER, before.configuredIssuer)
        assertNull(before.linkedIssuer)
        assertNull(before.subject)

        assertEquals(HttpStatusCode.NoContent, admin.putJson(path, SsoIdentityUpdateRequest("route-subject")).status)
        assertEquals(
            SsoIdentityResponse(TEST_ISSUER, TEST_ISSUER, "route-subject"),
            admin.get(path).body(),
        )
        val other = TestUsers.seed(uniqueEmail("sso-route-other"), "pw", role = UserRole.USER)
        assertEquals(
            HttpStatusCode.Conflict,
            admin.putJson("/api/v1/users/$other/sso", SsoIdentityUpdateRequest("route-subject")).status,
        )
        assertEquals(HttpStatusCode.NoContent, admin.putJson(path, SsoIdentityUpdateRequest(null)).status)
    }

    @Test
    fun `a binding can be cleared while the provider is disabled`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("sso-disabled-admin", UserRole.ADMIN)
        val target = TestUsers.seed(uniqueEmail("sso-disabled-target"), "pw", role = UserRole.USER)
        TestUsers.service.setSsoIdentity(target, TEST_ISSUER, "disabled-provider-subject")

        assertEquals(
            HttpStatusCode.Conflict,
            admin.putJson("/api/v1/users/$target/sso", SsoIdentityUpdateRequest("replacement")).status,
        )
        assertEquals(
            HttpStatusCode.NoContent,
            admin.putJson("/api/v1/users/$target/sso", SsoIdentityUpdateRequest(null)).status,
        )
        assertNull(TestUsers.service.read(target)!!.ssoIssuer)
    }

    @Test
    fun `actual route changes audit actor and target without the opaque subject`() = testApplication {
        configureApp(
            "sso.enabled" to "true",
            "sso.issuer" to TEST_ISSUER,
            "sso.clientId" to "test-client",
            "sso.clientSecret" to "test-secret",
            "sso.redirectUri" to "https://app.test/api/v1/login/sso/callback",
        )
        startApplication()
        val adminEmail = uniqueEmail("sso-audit-admin")
        val adminId = TestUsers.seed(adminEmail, "pw", role = UserRole.ADMIN)
        val admin = authedClient(adminEmail, "pw")
        val target = TestUsers.seed(uniqueEmail("sso-audit-target"), "pw", role = UserRole.USER)
        withAuditCapture { capture ->
            assertEquals(
                HttpStatusCode.NoContent,
                admin.putJson("/api/v1/users/$target/sso", SsoIdentityUpdateRequest("secret-subject")).status,
            )
            val event = capture.events.single { it.message == "user.sso_link_changed" }
            assertTrue(event.hasKeyValue("byUserId", adminId.toLong()))
            assertTrue(event.hasKeyValue("userId", target.toLong()))
            assertTrue(event.hasKeyValue("linked", true))
            assertFalse(event.formattedMessage.contains("secret-subject"))
            assertTrue(
                event.keyValuePairs.orEmpty().none { "secret-subject" in it.value.toString() },
                "no key-value carries the opaque subject",
            )

            admin.putJson("/api/v1/users/$target/sso", SsoIdentityUpdateRequest("secret-subject"))
            assertEquals(1, capture.events.count { it.message == "user.sso_link_changed" })
        }
    }
}
