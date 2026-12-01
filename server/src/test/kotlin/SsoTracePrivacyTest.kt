package ch.nokillswit

import ch.nokillswit.auth.sso.SSO_CALLBACK_PATH
import ch.nokillswit.plugins.installRequestTelemetry
import io.ktor.client.request.get
import io.ktor.http.HttpStatusCode
import io.ktor.server.response.respond
import io.ktor.server.response.respondRedirect
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import io.ktor.server.testing.testApplication
import io.opentelemetry.api.common.AttributeKey
import io.opentelemetry.sdk.OpenTelemetrySdk
import io.opentelemetry.sdk.common.CompletableResultCode
import io.opentelemetry.sdk.trace.SdkTracerProvider
import io.opentelemetry.sdk.trace.data.SpanData
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor
import io.opentelemetry.sdk.trace.export.SpanExporter
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class SsoTracePrivacyTest {
    @Test
    fun `server spans retain the route but omit the SSO callback query`() = testApplication {
        val spans = CopyOnWriteArrayList<SpanData>()
        val exporter = object : SpanExporter {
            override fun export(exported: Collection<SpanData>): CompletableResultCode {
                spans.addAll(exported)
                return CompletableResultCode.ofSuccess()
            }

            override fun flush(): CompletableResultCode = CompletableResultCode.ofSuccess()
            override fun shutdown(): CompletableResultCode = CompletableResultCode.ofSuccess()
        }
        OpenTelemetrySdk.builder().setTracerProvider(
            SdkTracerProvider.builder().addSpanProcessor(SimpleSpanProcessor.create(exporter)).build(),
        ).build().use { sdk ->
            application {
                installRequestTelemetry(sdk)
                routing {
                    get(SSO_CALLBACK_PATH) { call.respondRedirect("/login#sso_error=failed") }
                    get("/trace-probe") { call.respond(HttpStatusCode.NoContent) }
                }
            }

            val browser = createClient {
                followRedirects = false
                testClientDefaults()
            }
            assertEquals(HttpStatusCode.Found, browser.get("$SSO_CALLBACK_PATH?code=test-code&state=test-state").status)
            assertEquals(HttpStatusCode.NoContent, browser.get("/trace-probe?query=ordinary").status)

            val routeKey = AttributeKey.stringKey("http.route")
            val callback = spans.single { it.attributes.get(routeKey) == SSO_CALLBACK_PATH }
            val leakedKeys = callback.attributes.asMap().filterValues { "test-code" in it.toString() || "test-state" in it.toString() }.keys
            assertTrue(leakedKeys.isEmpty(), "Callback query appeared in $leakedKeys")
            val ordinary = spans.single { it.attributes.get(routeKey) == "/trace-probe" }
            assertTrue(ordinary.attributes.asMap().values.any { "query=ordinary" in it.toString() })
        }
    }
}
