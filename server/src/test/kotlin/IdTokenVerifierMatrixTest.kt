package ch.nokillswit.auth.sso

import com.auth0.jwt.JWT
import com.auth0.jwt.JWTCreator
import com.auth0.jwt.algorithms.Algorithm
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.interfaces.RSAPrivateKey
import java.security.interfaces.RSAPublicKey
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.Base64
import java.util.Date
import kotlinx.coroutines.runBlocking
import io.ktor.server.config.MapApplicationConfig
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/** The ID-token failure matrix: every claim and key rule of [IdTokenVerifier], each against a passing control in the same fixture. */
class IdTokenVerifierMatrixTest {
    private val issuer = "https://issuer.example.test"
    private val clientId = "client-id"
    private val config = checkNotNull(
        SsoConfig.fromConfig(
            MapApplicationConfig(
                "sso.enabled" to "true",
                "sso.issuer" to issuer,
                "sso.clientId" to clientId,
                "sso.clientSecret" to "client-secret",
                "sso.redirectUri" to "https://astrolabe.test/api/v1/login/sso/callback",
            ),
            development = false,
            mailAppUrl = null,
        ),
    )
    private val now = System.currentTimeMillis()
    private val pair = rsa(2048)
    private val otherPair = rsa(2048)

    private fun rsa(bits: Int): KeyPair = KeyPairGenerator.getInstance("RSA").apply { initialize(bits) }.generateKeyPair()

    private fun encoded(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    private fun jwk(key: KeyPair, kid: String = "key-1", use: String? = "sig"): String {
        val public = key.public as RSAPublicKey
        val modulus = public.modulus.toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
        val usePart = use?.let { ""","use":"$it"""" } ?: ""
        return """{"kty":"RSA"$usePart,"kid":"$kid","n":"${encoded(modulus)}","e":"${encoded(public.publicExponent.toByteArray())}"}"""
    }

    private fun verifier(vararg jwks: String): IdTokenVerifier {
        val http = object : SsoHttp {
            override suspend fun getJson(url: String): SsoHttpResponse = if (url.endsWith("openid-configuration")) {
                SsoHttpResponse(
                    200,
                    """{"issuer":"$issuer","authorization_endpoint":"$issuer/auth","token_endpoint":"$issuer/token",""" +
                        """"jwks_uri":"$issuer/keys"}""",
                )
            } else {
                SsoHttpResponse(200, """{"keys":[${jwks.joinToString(",")}]}""")
            }

            override suspend fun postForm(url: String, fields: Map<String, String>, basicAuth: Pair<String, String>): SsoHttpResponse =
                error("not used")
        }
        return IdTokenVerifier(config, SsoDiscovery(config, { http }), { http })
    }

    private fun token(
        key: KeyPair = pair,
        algorithm: Algorithm = Algorithm.RSA256(null, key.private as RSAPrivateKey),
        kid: String? = "key-1",
        tamper: JWTCreator.Builder.() -> Unit = {},
        withSubject: Boolean = true,
        withExpiry: Boolean = true,
        withIssuedAt: Boolean = true,
        issuedAt: Long = now,
        expiresAt: Long = now + 60_000,
        tokenIssuer: String = issuer,
        audience: Array<String> = arrayOf(clientId),
    ): String = JWT.create().apply {
        if (kid != null) withKeyId(kid)
        withIssuer(tokenIssuer)
        withAudience(*audience)
        if (withSubject) withSubject("opaque-subject")
        withClaim("nonce", "nonce")
        if (withIssuedAt) withIssuedAt(Date(issuedAt))
        if (withExpiry) withExpiresAt(Date(expiresAt))
        tamper()
    }.sign(algorithm)

    private fun accepted(verifier: IdTokenVerifier, raw: String) = runBlocking {
        assertEquals("opaque-subject", verifier.verify(raw, "nonce").subject)
    }

    private fun refused(verifier: IdTokenVerifier, raw: String) {
        runBlocking { assertFailsWith<IdTokenRejectedException> { verifier.verify(raw, "nonce") } }
    }

    @Test
    fun `the control token passes and each single deviation is refused`() {
        val verifier = verifier(jwk(pair))
        accepted(verifier, token())
        refused(verifier, token(tokenIssuer = "https://other.example.test"))
        refused(verifier, token(audience = arrayOf("another-client")))
        refused(verifier, token(audience = arrayOf(clientId, "another-client")))
        refused(verifier, token(tamper = { withClaim("azp", "another-client") }))
        refused(verifier, token(withSubject = false))
        refused(verifier, token(withExpiry = false))
        refused(verifier, token(withIssuedAt = false))
        refused(verifier, token(issuedAt = now + 3_600_000))
    }

    @Test
    fun `a matching azp is accepted`() {
        accepted(verifier(jwk(pair)), token(tamper = { withClaim("azp", clientId) }))
    }

    @Test
    fun `keys and algorithms the verifier must not trust are refused`() {
        val verifier = verifier(jwk(pair))
        refused(verifier, token(key = otherPair, kid = "key-1"))
        refused(verifier, token(kid = "unknown-key"))
        refused(verifier, token(kid = null))
        refused(verifier, token(algorithm = Algorithm.none()))
        refused(verifier, token(algorithm = Algorithm.HMAC256("not-the-provider-key")))
    }

    @Test
    fun `a published key that is too small or not for signatures is refused`() {
        val weak = rsa(1024)
        refused(verifier(jwk(weak)), token(key = weak))
        refused(verifier(jwk(pair, use = "enc")), token())
        accepted(verifier(jwk(pair, use = null)), token())
    }

    @Test
    fun `a withdrawn key is served stale for at most ten minutes past its hour while the keys endpoint errors`() {
        var keysUp = true
        var millis = now
        val clock = object : Clock() {
            override fun getZone() = ZoneOffset.UTC
            override fun withZone(zone: java.time.ZoneId?): Clock = this
            override fun instant(): Instant = Instant.ofEpochMilli(millis)
        }
        val http = object : SsoHttp {
            override suspend fun getJson(url: String): SsoHttpResponse = when {
                url.endsWith("openid-configuration") -> SsoHttpResponse(
                    200,
                    """{"issuer":"$issuer","authorization_endpoint":"$issuer/auth","token_endpoint":"$issuer/token",""" +
                        """"jwks_uri":"$issuer/keys"}""",
                )
                keysUp -> SsoHttpResponse(200, """{"keys":[${jwk(pair)}]}""")
                else -> SsoHttpResponse(503, "{}")
            }

            override suspend fun postForm(url: String, fields: Map<String, String>, basicAuth: Pair<String, String>): SsoHttpResponse =
                error("not used")
        }
        val verifier = IdTokenVerifier(config, SsoDiscovery(config, { http }, clock::millis), { http }, clock)
        val raw = token(expiresAt = now + 4 * 3_600_000L)
        accepted(verifier, raw)
        keysUp = false
        millis = now + 60 * 60_000L + JWKS_MAX_STALE_MILLIS - 1
        accepted(verifier, raw)
        millis += 1
        runBlocking { assertFailsWith<SsoUpstreamException> { verifier.verify(raw, "nonce") } }
    }
}
