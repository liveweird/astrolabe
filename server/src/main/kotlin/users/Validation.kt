package ch.nokillswit.users

import ch.nokillswit.auth.MAX_PASSWORD_BYTES
import ch.nokillswit.auth.exceedsBcryptLimit
import ch.nokillswit.auth.sso.MAX_SSO_ISSUER_LENGTH
import io.ktor.server.plugins.BadRequestException

internal const val MAX_NAME_LENGTH = 50
internal const val MAX_EMAIL_LENGTH = 254
internal const val MAX_SSO_SUBJECT_LENGTH = 255

internal fun validateEmail(email: String) {
    if (email.isBlank()) throw BadRequestException("Email must not be blank")
    if (email.length > MAX_EMAIL_LENGTH) {
        throw BadRequestException("Email must be at most $MAX_EMAIL_LENGTH characters")
    }
    if ('@' !in email) throw BadRequestException("Email must contain '@'")
    if (email.any { it.isISOControl() }) {
        throw BadRequestException("Email must not contain control characters")
    }
}

/** The user language (V1) when provided: must be a supported code. Null = default. */
internal fun validateLanguage(language: String?) {
    if (language != null && language !in SUPPORTED_LANGUAGES) {
        throw BadRequestException("Unsupported language (supported: ${SUPPORTED_LANGUAGES.joinToString()})")
    }
}

internal fun validateNameAndEmail(name: String, email: String) {
    if (name.isBlank()) throw BadRequestException("Name must not be blank")
    if (name.length > MAX_NAME_LENGTH) {
        throw BadRequestException("Name must be at most $MAX_NAME_LENGTH characters")
    }
    validateEmail(email)
}

/** Exact OIDC identity storage rules: no trimming or Unicode normalization of the opaque subject. */
internal fun validateSsoIdentity(issuer: String, subject: String) {
    if (issuer.isEmpty() || issuer.length > MAX_SSO_ISSUER_LENGTH) {
        throw BadRequestException("SSO issuer must be between 1 and $MAX_SSO_ISSUER_LENGTH characters")
    }
    validateSsoSubject(subject)
}

internal fun validateSsoSubject(subject: String) {
    if (!isValidSsoSubject(subject)) {
        throw BadRequestException("SSO subject must be 1 to $MAX_SSO_SUBJECT_LENGTH printable ASCII characters without spaces")
    }
}

internal fun isValidSsoSubject(subject: String): Boolean =
    subject.isNotEmpty() && subject.length <= MAX_SSO_SUBJECT_LENGTH && subject.all { it.code in 0x21..0x7e }

/** Shared password rule for create, change, reset and bootstrap: the minimum plus bcrypt's byte ceiling. */
internal fun validatePassword(password: String) {
    if (password.length < MIN_PASSWORD_LENGTH) {
        throw BadRequestException("Password must be at least $MIN_PASSWORD_LENGTH characters")
    }
    // Longer input would make bcrypt throw (a 500) — see MAX_PASSWORD_BYTES in auth/Passwords.kt.
    if (exceedsBcryptLimit(password)) {
        throw BadRequestException("Password must be at most $MAX_PASSWORD_BYTES bytes in UTF-8")
    }
}
