package ch.nokillswit

import ch.nokillswit.users.UserRole
import ch.nokillswit.users.UserService
import ch.nokillswit.users.isOktaOnly
import ch.nokillswit.users.notOktaOnlyOp
import ch.nokillswit.users.oktaOnlyOp
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.jetbrains.exposed.v1.core.and
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.r2dbc.select
import org.jetbrains.exposed.v1.r2dbc.transactions.suspendTransaction
import org.jetbrains.exposed.v1.r2dbc.update

private const val ISSUER = "https://identity.test/oauth2/default"

/** The ONE rule of the password door (`isOktaOnly`) agrees with what the Okta door accepts (`findSsoUser`), in code and in SQL. */
class OktaOnlyTest {
    @Test
    fun `the predicate is exactly what the callback lookup accepts, as a function and as SQL`() = testApplication {
        usePostgresTestcontainer()
        val db = sharedDatabaseForTests()
        for (role in UserRole.entries) {
            val id = TestUsers.seed(uniqueEmail("okta-only-${role.name.lowercase()}"), "pw", role = UserRole.USER)
            val subject = "sub-okta-only-$id"
            TestUsers.service.setSsoIdentity(id, ISSUER, subject)
            suspendTransaction(db) { UserService.Users.update({ UserService.Users.id eq id }) { it[UserService.Users.role] = role.name } }
            val user = checkNotNull(TestUsers.service.read(id))
            for (configured in listOf(ISSUER, "https://other.test/oauth2/default", null)) {
                val accepted = configured != null && TestUsers.service.findSsoUser(configured, subject)?.first == id
                assertEquals(accepted, user.isOktaOnly(configured), "role=$role configured=$configured")
                val inSql = suspendTransaction(db) {
                    UserService.Users.select(UserService.Users.id).where { (UserService.Users.id eq id) and oktaOnlyOp(configured) }.count()
                } == 1L
                assertEquals(accepted, inSql, "SQL: role=$role configured=$configured")
                val negated = suspendTransaction(db) {
                    UserService.Users.select(UserService.Users.id)
                        .where { (UserService.Users.id eq id) and notOktaOnlyOp(configured) }.count()
                } == 1L
                assertEquals(!accepted, negated, "negation: role=$role configured=$configured")
            }
        }
    }

    @Test
    fun `an unbound account is never Okta-only, also in the negated SQL form`() = testApplication {
        usePostgresTestcontainer()
        val id = TestUsers.seed(uniqueEmail("okta-only-unbound"), "pw", role = UserRole.USER)
        assertFalse(checkNotNull(TestUsers.service.read(id)).isOktaOnly(ISSUER))
        val negated = suspendTransaction(sharedDatabaseForTests()) {
            UserService.Users.select(UserService.Users.id).where { (UserService.Users.id eq id) and notOktaOnlyOp(ISSUER) }.count()
        }
        assertTrue(negated == 1L, "NULL issuer must not turn the negation into NULL")
    }
}
