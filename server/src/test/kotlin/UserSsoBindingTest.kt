package ch.nokillswit

import ch.nokillswit.users.SsoIdentityResponse
import ch.nokillswit.users.SsoIdentityUpdateRequest
import ch.nokillswit.users.UserRole
import ch.nokillswit.users.UserService.SsoLinkMutation
import ch.nokillswit.plugins.ProblemDetail
import ch.nokillswit.users.SSO_DISABLED_PROBLEM
import ch.nokillswit.users.SSO_IDENTITY_TAKEN_PROBLEM
import ch.nokillswit.users.SSO_INELIGIBLE_PROBLEM
import ch.nokillswit.users.UserResponse
import ch.nokillswit.users.UserUpdateRequest
import io.ktor.client.call.body
import io.ktor.client.statement.HttpResponse
import io.ktor.server.testing.ApplicationTestBuilder
import java.util.UUID
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import io.ktor.client.request.get
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import ch.nokillswit.users.UserService
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction
import org.jetbrains.exposed.v1.r2dbc.update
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
    fun `only regular accounts can be newly linked, with or without email MFA`() = testApplication {
        usePostgresTestcontainer()
        val admin = TestUsers.seed(uniqueEmail("sso-admin"), "pw", role = UserRole.ADMIN)
        assertEquals(SsoLinkMutation.INELIGIBLE, TestUsers.service.setSsoIdentity(admin, TEST_ISSUER, "admin-sub"))

        // Email MFA no longer matters: a linked account has no password path left to protect.
        val mfa = TestUsers.seed(uniqueEmail("sso-mfa"), "pw", role = UserRole.USER)
        TestUsers.service.setDisabledFeatures(mfa, emptySet())
        assertEquals(SsoLinkMutation.CHANGED, TestUsers.service.setSsoIdentity(mfa, TEST_ISSUER, "mfa-sub"))
        assertEquals(mfa, TestUsers.service.findSsoUser(TEST_ISSUER, "mfa-sub")?.first)
    }

    @Test
    fun `eligibility is checked before unchanged so an identical re-link of an ineligible account is refused`() = testApplication {
        usePostgresTestcontainer()
        val id = TestUsers.seed(uniqueEmail("sso-dormant"), "pw", role = UserRole.USER)
        assertEquals(SsoLinkMutation.CHANGED, TestUsers.service.setSsoIdentity(id, TEST_ISSUER, "dormant-sub"))
        // A dormant link on an administrator (what a 2.3.0 promotion left behind): written around the service's guards.
        suspendTransaction(sharedDatabaseForTests()) {
            UserService.Users.update({ UserService.Users.id eq id }) { it[UserService.Users.role] = UserRole.ADMIN.name }
        }
        assertEquals(SsoLinkMutation.INELIGIBLE, TestUsers.service.setSsoIdentity(id, TEST_ISSUER, "dormant-sub"))
        // Clearing stays allowed whatever the eligibility.
        assertEquals(SsoLinkMutation.CHANGED, TestUsers.service.setSsoIdentity(id, null, null))
    }

    @Test
    fun `promotion clears the binding and ends the sessions while enabling email MFA leaves a link alone`() = testApplication {
        usePostgresTestcontainer()
        val promoted = TestUsers.seed(uniqueEmail("sso-promote"), "pw", role = UserRole.USER)
        TestUsers.service.setSsoIdentity(promoted, TEST_ISSUER, "promote-sub")
        val beforePromotion = TestUsers.service.read(promoted)!!.credentialRevision
        val existing = TestUsers.service.read(promoted)!!
        assertEquals(
            UserService.GuardedMutation.DONE_SSO_UNLINKED,
            TestUsers.service.updateGuarded(promoted, existing.name, existing.email, UserRole.ADMIN),
        )
        val afterPromotion = TestUsers.service.read(promoted)!!
        assertEquals(beforePromotion + 1, afterPromotion.credentialRevision)
        assertNull(afterPromotion.ssoIssuer)
        assertNull(afterPromotion.ssoSubject)
        // A later demotion cannot revive the link.
        assertEquals(
            UserService.GuardedMutation.DONE,
            TestUsers.service.updateGuarded(promoted, existing.name, existing.email, UserRole.USER),
        )
        assertNull(TestUsers.service.findSsoUser(TEST_ISSUER, "promote-sub"))

        val mfa = TestUsers.seed(uniqueEmail("sso-enable-mfa"), "pw", role = UserRole.USER)
        TestUsers.service.setSsoIdentity(mfa, TEST_ISSUER, "mfa-keep-sub")
        val beforeMfa = TestUsers.service.read(mfa)!!.credentialRevision
        TestUsers.service.setDisabledFeatures(mfa, emptySet())
        assertEquals(beforeMfa, TestUsers.service.read(mfa)!!.credentialRevision)
        assertEquals(mfa, TestUsers.service.findSsoUser(TEST_ISSUER, "mfa-keep-sub")?.first)

        val unlinked = TestUsers.seed(uniqueEmail("sso-unlinked"), "pw", role = UserRole.USER)
        val beforeUnlinked = TestUsers.service.read(unlinked)!!.credentialRevision
        val plain = TestUsers.service.read(unlinked)!!
        assertEquals(
            UserService.GuardedMutation.DONE,
            TestUsers.service.updateGuarded(unlinked, plain.name, plain.email, UserRole.ADMIN),
        )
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
            assertTrue(event.hasKeyValue("targetUserId", target.toLong()))
            assertTrue(event.keyValuePairs.none { it.key == "userId" }, "the subject is targetUserId, like the other user.* events")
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

    private fun ApplicationTestBuilder.ssoEnabled() {
        configureApp(
            "sso.enabled" to "true",
            "sso.issuer" to TEST_ISSUER,
            "sso.clientId" to "test-client",
            "sso.clientSecret" to "test-secret",
            "sso.redirectUri" to "https://app.test/api/v1/login/sso/callback",
        )
    }

    private suspend fun HttpResponse.problemType() = body<ProblemDetail>().type

    @Test
    fun `with single sign-on disabled an unknown id is 404 first, a link is a typed 409 and a clear is 204`() = testApplication {
        usePostgresTestcontainer()
        val admin = seededClient("sso-order-disabled", UserRole.ADMIN)
        val target = TestUsers.seed(uniqueEmail("sso-order-disabled-target"), "pw", role = UserRole.USER)
        // 404 before the 409; 400 (an unstorable subject) before both.
        assertEquals(HttpStatusCode.NotFound, admin.putJson("/api/v1/users/2000000000/sso", SsoIdentityUpdateRequest("any")).status)
        val unstorable = admin.putJson("/api/v1/users/2000000000/sso", SsoIdentityUpdateRequest("bad subject"))
        assertEquals(HttpStatusCode.BadRequest, unstorable.status)
        withAuditCapture { audit ->
            val refused = admin.putJson("/api/v1/users/$target/sso", SsoIdentityUpdateRequest("any"))
            assertEquals(HttpStatusCode.Conflict, refused.status)
            assertEquals(SSO_DISABLED_PROBLEM, refused.problemType())
            val event = audit.events.single { it.message == "user.sso_link_refused" }
            assertTrue(event.hasKeyValue("targetUserId", target.toLong()))
            assertTrue(event.hasKeyValue("reason", "sso_disabled"))
            assertFalse(event.formattedMessage.contains("any\""))
        }
        assertEquals(HttpStatusCode.NoContent, admin.putJson("/api/v1/users/$target/sso", SsoIdentityUpdateRequest(null)).status)
    }

    @Test
    fun `the three 409s are typed and audited, an identical re-link of an ineligible account included`() = testApplication {
        ssoEnabled()
        startApplication()
        val admin = seededClient("sso-order-typed", UserRole.ADMIN)
        val first = TestUsers.seed(uniqueEmail("sso-order-first"), "pw", role = UserRole.USER)
        val second = TestUsers.seed(uniqueEmail("sso-order-second"), "pw", role = UserRole.USER)
        val subject = "typed-${UUID.randomUUID()}"
        assertEquals(HttpStatusCode.NoContent, admin.putJson("/api/v1/users/$first/sso", SsoIdentityUpdateRequest(subject)).status)
        withAuditCapture { audit ->
            val taken = admin.putJson("/api/v1/users/$second/sso", SsoIdentityUpdateRequest(subject))
            assertEquals(HttpStatusCode.Conflict, taken.status)
            assertEquals(SSO_IDENTITY_TAKEN_PROBLEM, taken.problemType())

            val adminTarget = TestUsers.seed(uniqueEmail("sso-order-admin"), "pw", role = UserRole.ADMIN)
            val ineligible = admin.putJson("/api/v1/users/$adminTarget/sso", SsoIdentityUpdateRequest("other-${UUID.randomUUID()}"))
            assertEquals(HttpStatusCode.Conflict, ineligible.status)
            assertEquals(SSO_INELIGIBLE_PROBLEM, ineligible.problemType())

            // A dormant link on a now-ineligible account: the identical re-PUT is 409 (eligibility before "unchanged"), not 204.
            suspendTransaction(sharedDatabaseForTests()) {
                UserService.Users.update({ UserService.Users.id eq first }) { it[UserService.Users.role] = UserRole.ADMIN.name }
            }
            val identical = admin.putJson("/api/v1/users/$first/sso", SsoIdentityUpdateRequest(subject))
            assertEquals(HttpStatusCode.Conflict, identical.status)
            assertEquals(SSO_INELIGIBLE_PROBLEM, identical.problemType())

            assertEquals(
                listOf("identity_taken", "ineligible", "ineligible"),
                audit.events.filter { it.message == "user.sso_link_refused" }.map { e ->
                    e.keyValuePairs.single { it.key == "reason" }.value
                },
            )
            assertTrue(audit.events.none { it.formattedMessage.contains(subject) })
        }
    }

    @Test
    fun `two administrators linking one identity at once leave exactly one winner and a typed 409 for the other`() = testApplication {
        ssoEnabled()
        startApplication()
        val admin = seededClient("sso-race-admin", UserRole.ADMIN)
        repeat(5) {
            val a = TestUsers.seed(uniqueEmail("sso-race-a"), "pw", role = UserRole.USER)
            val b = TestUsers.seed(uniqueEmail("sso-race-b"), "pw", role = UserRole.USER)
            val subject = "race-${UUID.randomUUID()}"
            withAuditCapture { audit ->
                val replies = coroutineScope {
                    listOf(a, b).map { id ->
                        async { admin.putJson("/api/v1/users/$id/sso", SsoIdentityUpdateRequest(subject)) }
                    }.awaitAll()
                }
                assertEquals(1, replies.count { it.status == HttpStatusCode.NoContent })
                val loser = replies.single { it.status != HttpStatusCode.NoContent }
                assertEquals(HttpStatusCode.Conflict, loser.status)
                assertEquals(SSO_IDENTITY_TAKEN_PROBLEM, loser.problemType())
                // Whether the pre-check or `uq_users_sso_identity` itself stopped the loser, it is audited the same way.
                val refused = audit.events.filter { it.message == "user.sso_link_refused" }
                assertEquals(1, refused.size)
                assertTrue(refused.single().hasKeyValue("reason", "identity_taken"))
            }
        }
    }

    @Test
    fun `promoting a linked user through the route clears the binding and audits it as unlinked`() = testApplication {
        ssoEnabled()
        startApplication()
        val adminEmail = uniqueEmail("sso-promote-admin")
        val adminId = TestUsers.seed(adminEmail, "pw", role = UserRole.ADMIN)
        val admin = authedClient(adminEmail, "pw")
        val email = uniqueEmail("sso-promote-target")
        val target = TestUsers.seed(email, "pw", role = UserRole.USER)
        assertEquals(HttpStatusCode.NoContent, admin.putJson("/api/v1/users/$target/sso", SsoIdentityUpdateRequest("promote-route")).status)
        withAuditCapture { audit ->
            val reply = admin.putJson("/api/v1/users/$target", UserUpdateRequest("Promoted", email, listOf(UserRole.ADMIN)))
            assertEquals(HttpStatusCode.NoContent, reply.status)
            val event = audit.events.single { it.message == "user.sso_link_changed" }
            assertTrue(event.hasKeyValue("byUserId", adminId.toLong()))
            assertTrue(event.hasKeyValue("targetUserId", target.toLong()))
            assertTrue(event.hasKeyValue("linked", false))
        }
        assertEquals(
            SsoIdentityResponse(TEST_ISSUER, null, null),
            admin.get("/api/v1/users/$target/sso").body(),
        )
        assertFalse(admin.get("/api/v1/users/$target").body<UserResponse>().ssoLinked)
    }
}
