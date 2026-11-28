package com.carebridge.app.data

import com.carebridge.app.BuildConfig
import com.carebridge.app.model.AppLanguage
import com.carebridge.app.model.UserProfile
import com.carebridge.app.model.UserRole
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.TimeUnit

const val OAUTH_REDIRECT_URI = "com.medivox.app://login-callback"

class EmailConfirmationRequiredException(
    val email: String,
    message: String
) : IllegalStateException(message)

object SupabaseAuthHelper {
    private val secureRandom = SecureRandom()
    private const val CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

    fun generateConnectionCode(): String {
        return buildString(6) {
            repeat(6) {
                append(CODE_ALPHABET[secureRandom.nextInt(CODE_ALPHABET.length)])
            }
        }
    }

    fun normalizeConnectionCode(raw: String): String =
        raw.trim().uppercase().replace(Regex("[^A-Z0-9]"), "")

    fun generateCodeVerifier(): String {
        val bytes = ByteArray(48)
        secureRandom.nextBytes(bytes)
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }

    fun generateCodeChallenge(codeVerifier: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(codeVerifier.toByteArray(Charsets.US_ASCII))
        return Base64.getUrlEncoder().withoutPadding().encodeToString(digest)
    }

    fun buildGoogleAuthorizeUrl(
        supabaseUrl: String,
        codeChallenge: String,
        redirectUri: String = OAUTH_REDIRECT_URI
    ): String {
        val cleanBase = supabaseUrl.trim().trimEnd('/')
        val encodedRedirect = URLEncoder.encode(redirectUri, "UTF-8")
        val encodedChallenge = URLEncoder.encode(codeChallenge, "UTF-8")
        return "$cleanBase/auth/v1/authorize?provider=google&redirect_to=$encodedRedirect&code_challenge=$encodedChallenge&code_challenge_method=S256"
    }

    fun parseOAuthCallbackParams(uriString: String): Map<String, String> {
        val params = linkedMapOf<String, String>()
        val hashIdx = uriString.indexOf('#')
        val beforeHash = if (hashIdx >= 0) uriString.substring(0, hashIdx) else uriString
        val fragmentPart = if (hashIdx >= 0) uriString.substring(hashIdx + 1) else null
        val qIdx = beforeHash.indexOf('?')
        val queryPart = if (qIdx >= 0) beforeHash.substring(qIdx + 1) else null
        parseQueryPart(queryPart, params)
        parseQueryPart(fragmentPart, params)
        return params
    }

    private fun parseQueryPart(raw: String?, out: MutableMap<String, String>) {
        if (raw.isNullOrBlank()) return
        raw.split("&").forEach { pair ->
            if (pair.isBlank()) return@forEach
            val idx = pair.indexOf('=')
            val key = if (idx >= 0) pair.substring(0, idx) else pair
            val value = if (idx >= 0) pair.substring(idx + 1) else ""
            val decodedKey = runCatching { URLDecoder.decode(key, "UTF-8") }.getOrDefault(key)
            val decodedValue = runCatching { URLDecoder.decode(value, "UTF-8") }.getOrDefault(value)
            if (decodedKey.isNotBlank()) {
                out[decodedKey] = decodedValue
            }
        }
    }
}

/**
 * Lightweight, zero-bloat Supabase GoTrue + PostgREST + Storage client over OkHttp.
 * Connects directly to your FREE Supabase PostgreSQL project when SUPABASE_URL & SUPABASE_ANON_KEY
 * are set in local.properties.
 */
class SupabaseApi {

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    val isConfigured: Boolean
        get() = BuildConfig.SUPABASE_URL.startsWith("http") &&
            BuildConfig.SUPABASE_ANON_KEY.length > 20 &&
            !BuildConfig.SUPABASE_URL.contains("YOUR_PROJECT_REF")

    private fun baseUrl(): String = BuildConfig.SUPABASE_URL.trimEnd('/')
    private fun anonKey(): String = BuildConfig.SUPABASE_ANON_KEY

    suspend fun signUp(
        email: String,
        password: String,
        name: String,
        phone: String,
        role: UserRole,
        language: AppLanguage
    ): UserProfile = withContext(Dispatchers.IO) {
        val cleanEmail = email.trim().lowercase()
        val body = JSONObject().apply {
            put("email", cleanEmail)
            put("password", password)
            put("data", JSONObject().apply {
                put("name", name.trim())
                put("phone", phone.trim())
                put("role", role.value)
                put("preferred_language", language.code)
            })
        }

        val req = Request.Builder()
            .url("${baseUrl()}/auth/v1/signup")
            .addHeader("apikey", anonKey())
            .addHeader("Content-Type", "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()

        val respJson = executeJsonObject(req)
        val token = respJson.optString("access_token", "")
        val refreshTok = respJson.optString("refresh_token", "")
        val userObj = respJson.optJSONObject("user") ?: respJson
        val userId = userObj.optString("id")
        if (userId.isBlank()) throw IllegalStateException("Supabase signup did not return user ID")

        if (token.isBlank()) {
            throw EmailConfirmationRequiredException(
                email = cleanEmail,
                message = "Verification email sent to $cleanEmail. Confirm your email link or enter the verification code via Email OTP, then sign in."
            )
        }

        ensureProfile(
            userId = userId,
            fallbackEmail = cleanEmail,
            userObj = userObj,
            token = token,
            preferredRole = role,
            preferredLanguage = language,
            fallbackName = name.trim(),
            fallbackPhone = phone.trim(),
            refreshToken = refreshTok
        )
    }

    suspend fun signIn(email: String, password: String): UserProfile = withContext(Dispatchers.IO) {
        val cleanEmail = email.trim().lowercase()
        val body = JSONObject().apply {
            put("email", cleanEmail)
            put("password", password)
        }
        val req = Request.Builder()
            .url("${baseUrl()}/auth/v1/token?grant_type=password")
            .addHeader("apikey", anonKey())
            .addHeader("Content-Type", "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()

        val respJson = executeJsonObject(req)
        val token = respJson.optString("access_token")
        val refreshTok = respJson.optString("refresh_token", "")
        if (token.isBlank()) {
            throw IllegalStateException("Invalid Supabase login credentials")
        }
        val userObj = respJson.optJSONObject("user")?.takeIf { it.optString("id").isNotBlank() }
            ?: fetchAuthUser(token)
        val userId = userObj.optString("id")
        if (userId.isBlank()) {
            throw IllegalStateException("Supabase login did not return user ID")
        }

        ensureProfile(
            userId = userId,
            fallbackEmail = cleanEmail,
            userObj = userObj,
            token = token,
            refreshToken = refreshTok
        )
    }

    suspend fun sendEmailOtp(
        email: String,
        role: UserRole,
        language: AppLanguage
    ) = withContext(Dispatchers.IO) {
        val cleanEmail = email.trim().lowercase()
        val defaultName = cleanEmail.substringBefore("@").ifBlank { "MediVox User" }
        val body = JSONObject().apply {
            put("email", cleanEmail)
            put("create_user", true)
            put("data", JSONObject().apply {
                put("name", defaultName)
                put("role", role.value)
                put("preferred_language", language.code)
            })
        }
        val encodedRedirect = URLEncoder.encode(OAUTH_REDIRECT_URI, "UTF-8")
        val req = Request.Builder()
            .url("${baseUrl()}/auth/v1/otp?redirect_to=$encodedRedirect")
            .addHeader("apikey", anonKey())
            .addHeader("Content-Type", "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()

        executeJsonObject(req)
        Unit
    }

    suspend fun verifyEmailOtp(
        email: String,
        otpCode: String,
        role: UserRole,
        language: AppLanguage
    ): UserProfile = withContext(Dispatchers.IO) {
        val cleanEmail = email.trim().lowercase()
        val cleanCode = otpCode.trim()
        val respJson = try {
            verifyOtpWithType(cleanEmail, cleanCode, "email")
        } catch (emailErr: Throwable) {
            try {
                verifyOtpWithType(cleanEmail, cleanCode, "signup")
            } catch (_: Throwable) {
                throw emailErr
            }
        }

        val token = respJson.optString("access_token")
        val refreshTok = respJson.optString("refresh_token", "")
        if (token.isBlank()) {
            throw IllegalStateException("Verification succeeded without access token. Please try signing in.")
        }
        val userObj = respJson.optJSONObject("user")?.takeIf { it.optString("id").isNotBlank() }
            ?: fetchAuthUser(token)
        val userId = userObj.optString("id")
        if (userId.isBlank()) {
            throw IllegalStateException("Supabase verification did not return user ID")
        }

        ensureProfile(
            userId = userId,
            fallbackEmail = cleanEmail,
            userObj = userObj,
            token = token,
            preferredRole = role,
            preferredLanguage = language,
            refreshToken = refreshTok
        )
    }

    fun buildGoogleAuthorizeUrl(codeVerifier: String): String {
        val challenge = SupabaseAuthHelper.generateCodeChallenge(codeVerifier)
        return SupabaseAuthHelper.buildGoogleAuthorizeUrl(baseUrl(), challenge, OAUTH_REDIRECT_URI)
    }

    suspend fun isGoogleProviderEnabled(): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val req = Request.Builder()
                .url("${baseUrl()}/auth/v1/settings")
                .addHeader("apikey", anonKey())
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use true
                val json = JSONObject(resp.body?.string().orEmpty())
                val external = json.optJSONObject("external") ?: return@use true
                external.optBoolean("google", true)
            }
        }.getOrDefault(true)
    }

    suspend fun updateUserRole(user: UserProfile, newRole: UserRole): UserProfile = withContext(Dispatchers.IO) {
        val token = user.accessToken
        val resolvedCode = if (newRole == UserRole.PATIENT) {
            user.connectionCode.ifBlank { SupabaseAuthHelper.generateConnectionCode() }
        } else {
            user.connectionCode
        }
        if (token.isNotBlank()) {
            val patchPayload = JSONObject().apply {
                put("role", newRole.value)
                if (newRole == UserRole.PATIENT && resolvedCode.isNotBlank()) {
                    put("connection_code", resolvedCode)
                }
            }
            patchRest("profiles?id=eq.${user.id}", patchPayload, token)

            val metaPayload = JSONObject().put(
                "data",
                JSONObject().apply {
                    put("role", newRole.value)
                    put("role_confirmed", true)
                }
            )
            val req = Request.Builder()
                .url("${baseUrl()}/auth/v1/user")
                .addHeader("apikey", anonKey())
                .addHeader("Authorization", "Bearer $token")
                .addHeader("Content-Type", "application/json")
                .put(metaPayload.toString().toRequestBody(jsonMedia))
                .build()
            runCatching { client.newCall(req).execute().close() }
        }
        user.copy(role = newRole, connectionCode = resolvedCode, roleConfirmed = true)
    }

    suspend fun completeOAuthCallback(
        callbackUri: String,
        codeVerifier: String?,
        defaultRole: UserRole,
        defaultLanguage: AppLanguage
    ): UserProfile = withContext(Dispatchers.IO) {
        val params = SupabaseAuthHelper.parseOAuthCallbackParams(callbackUri)
        val errorMsg = params["error_description"] ?: params["error"]
        if (!errorMsg.isNullOrBlank()) {
            throw IllegalStateException("Google Sign-In failed: $errorMsg")
        }

        val authCode = params["code"]
        val fragmentToken = params["access_token"]

        val (token, refreshTok, userObj) = when {
            !authCode.isNullOrBlank() -> {
                if (codeVerifier.isNullOrBlank()) {
                    throw IllegalStateException("Missing PKCE verifier for Google Sign-In. Please retry.")
                }
                val body = JSONObject().apply {
                    put("auth_code", authCode)
                    put("code_verifier", codeVerifier)
                }
                val req = Request.Builder()
                    .url("${baseUrl()}/auth/v1/token?grant_type=pkce")
                    .addHeader("apikey", anonKey())
                    .addHeader("Content-Type", "application/json")
                    .post(body.toString().toRequestBody(jsonMedia))
                    .build()
                val resp = executeJsonObject(req)
                val accessToken = resp.optString("access_token")
                val refToken = resp.optString("refresh_token", "")
                if (accessToken.isBlank()) {
                    throw IllegalStateException("Google Sign-In PKCE exchange did not return a token")
                }
                val user = resp.optJSONObject("user")?.takeIf { it.optString("id").isNotBlank() }
                    ?: fetchAuthUser(accessToken)
                Triple(accessToken, refToken, user)
            }
            !fragmentToken.isNullOrBlank() -> {
                Triple(fragmentToken, params["refresh_token"].orEmpty(), fetchAuthUser(fragmentToken))
            }
            else -> throw IllegalStateException("Google Sign-In did not return an authorization code or access token.")
        }

        val userId = userObj.optString("id")
        if (userId.isBlank()) {
            throw IllegalStateException("Google Sign-In did not return user ID")
        }
        val userEmail = userObj.optString("email", "")
        val oauthMeta = userObj.optJSONObject("user_metadata") ?: JSONObject()
        val confirmedRole = oauthMeta.optBoolean("role_confirmed", false)
        ensureProfile(
            userId = userId,
            fallbackEmail = userEmail,
            userObj = userObj,
            token = token,
            preferredRole = defaultRole,
            preferredLanguage = defaultLanguage,
            roleConfirmed = confirmedRole,
            refreshToken = refreshTok
        )
    }

    private fun verifyOtpWithType(email: String, code: String, verifyType: String): JSONObject {
        val body = JSONObject().apply {
            put("email", email)
            put("token", code)
            put("type", verifyType)
        }
        val req = Request.Builder()
            .url("${baseUrl()}/auth/v1/verify")
            .addHeader("apikey", anonKey())
            .addHeader("Content-Type", "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()
        return executeJsonObject(req)
    }

    private fun fetchAuthUser(token: String): JSONObject {
        val req = Request.Builder()
            .url("${baseUrl()}/auth/v1/user")
            .addHeader("apikey", anonKey())
            .addHeader("Authorization", "Bearer $token")
            .get()
            .build()
        return executeJsonObject(req)
    }

    suspend fun refreshSession(current: UserProfile): UserProfile = withContext(Dispatchers.IO) {
        if (!isConfigured || current.refreshToken.isBlank()) return@withContext current
        val body = JSONObject().put("refresh_token", current.refreshToken)
        val req = Request.Builder()
            .url("${baseUrl()}/auth/v1/token?grant_type=refresh_token")
            .addHeader("apikey", anonKey())
            .addHeader("Content-Type", "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()
        val resp = executeJsonObject(req)
        val newAccess = resp.optString("access_token").ifBlank { return@withContext current }
        val newRefresh = resp.optString("refresh_token").ifBlank { current.refreshToken }
        val userObj = resp.optJSONObject("user")?.takeIf { it.optString("id").isNotBlank() }
            ?: runCatching { fetchAuthUser(newAccess) }.getOrNull()
        if (userObj != null && userObj.optString("id").isNotBlank()) {
            val meta = userObj.optJSONObject("user_metadata") ?: JSONObject()
            ensureProfile(
                userId = userObj.optString("id"),
                fallbackEmail = current.email,
                userObj = userObj,
                token = newAccess,
                refreshToken = newRefresh,
                roleConfirmed = current.roleConfirmed || meta.optBoolean("role_confirmed", false)
            )
        } else {
            current.copy(accessToken = newAccess, refreshToken = newRefresh)
        }
    }

    private suspend fun ensureProfile(
        userId: String,
        fallbackEmail: String,
        userObj: JSONObject,
        token: String,
        preferredRole: UserRole? = null,
        preferredLanguage: AppLanguage? = null,
        fallbackName: String = "",
        fallbackPhone: String = "",
        roleConfirmed: Boolean = true,
        refreshToken: String = ""
    ): UserProfile {
        val meta = userObj.optJSONObject("user_metadata") ?: JSONObject()
        val resolvedEmail = userObj.optString("email", fallbackEmail).ifBlank { fallbackEmail }.lowercase()
        val resolvedName = fallbackName.ifBlank {
            meta.optString("full_name").ifBlank { meta.optString("name") }
        }.ifBlank { resolvedEmail.substringBefore("@") }.ifBlank { "MediVox User" }
        val resolvedPhone = fallbackPhone.ifBlank {
            meta.optString("phone").ifBlank { userObj.optString("phone", "") }
        }
        val resolvedRole = preferredRole ?: UserRole.from(meta.optString("role", "patient"))
        val resolvedLanguage = preferredLanguage ?: AppLanguage.from(meta.optString("preferred_language", "en"))

        var rows = runCatching { getRest("profiles?id=eq.$userId&select=*", token) }.getOrDefault(JSONArray())
        val generatedCode = if (resolvedRole == UserRole.PATIENT) SupabaseAuthHelper.generateConnectionCode() else ""
        if (rows.length() == 0) {
            val profilePayload = JSONObject().apply {
                put("id", userId)
                put("email", resolvedEmail)
                put("name", resolvedName)
                put("phone", resolvedPhone)
                put("role", resolvedRole.value)
                put("preferred_language", resolvedLanguage.code)
                if (generatedCode.isNotBlank()) put("connection_code", generatedCode)
            }
            runCatching { postRest("profiles", profilePayload, token) }
            rows = runCatching { getRest("profiles?id=eq.$userId&select=*", token) }.getOrDefault(JSONArray())
        }

        val profile = if (rows.length() > 0) rows.getJSONObject(0) else JSONObject()
        val finalRole = UserRole.from(profile.optString("role", resolvedRole.value))
        var resolvedCode = profile.optString("connection_code", "")
        if (finalRole == UserRole.PATIENT && resolvedCode.isBlank()) {
            resolvedCode = generatedCode.ifBlank { SupabaseAuthHelper.generateConnectionCode() }
            runCatching {
                patchRest("profiles?id=eq.$userId", JSONObject().put("connection_code", resolvedCode), token)
            }
        }
        val safeBlood = if (profile.isNull("blood_group")) "O+" else profile.optString("blood_group", "O+").ifBlank { "O+" }
        val safeAllergies = if (profile.isNull("allergies")) "None" else profile.optString("allergies", "None").ifBlank { "None" }
        val safePhone = if (profile.isNull("phone")) resolvedPhone else profile.optString("phone", resolvedPhone)
        return UserProfile(
            id = userId,
            email = profile.optString("email", resolvedEmail).ifBlank { resolvedEmail },
            name = profile.optString("name", resolvedName).ifBlank { resolvedName },
            phone = safePhone,
            role = finalRole,
            preferredLanguage = AppLanguage.from(profile.optString("preferred_language", resolvedLanguage.code)),
            bloodGroup = safeBlood,
            allergies = safeAllergies,
            connectionCode = resolvedCode,
            accessToken = token,
            refreshToken = refreshToken,
            roleConfirmed = roleConfirmed
        )
    }

    suspend fun getRest(pathAndQuery: String, token: String): JSONArray = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl()}/rest/v1/$pathAndQuery")
            .addHeader("apikey", anonKey())
            .addHeader("Authorization", "Bearer $token")
            .get()
            .build()

        client.newCall(req).execute().use { resp ->
            val txt = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw IllegalStateException(formatRestError("GET", resp.code, txt))
            JSONArray(txt.ifBlank { "[]" })
        }
    }

    private fun formatRestError(method: String, code: Int, body: String): String {
        if (code == 404 && (body.contains("PGRST205") || body.contains("Could not find the table"))) {
            return "Supabase database tables are not created yet. Open Supabase SQL Editor and run carebridge-android/supabase/schema.sql once."
        }
        val parsedMsg = runCatching { JSONObject(body).optString("message") }.getOrNull()
            ?.takeIf { it.isNotBlank() }
        return "Supabase $method error $code: ${parsedMsg ?: body}"
    }

    suspend fun postRest(table: String, payload: JSONObject, token: String): JSONArray = withContext(Dispatchers.IO) {
        val preferHeader = if (table.startsWith("notifications")) "return=minimal" else "return=representation"
        val req = Request.Builder()
            .url("${baseUrl()}/rest/v1/$table")
            .addHeader("apikey", anonKey())
            .addHeader("Authorization", "Bearer $token")
            .addHeader("Prefer", preferHeader)
            .post(payload.toString().toRequestBody(jsonMedia))
            .build()

        client.newCall(req).execute().use { resp ->
            val txt = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw IllegalStateException(formatRestError("POST", resp.code, txt))
            if (txt.trim().startsWith("[")) JSONArray(txt) else JSONArray()
        }
    }

    suspend fun postRestArray(table: String, payload: JSONArray, token: String): JSONArray = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl()}/rest/v1/$table")
            .addHeader("apikey", anonKey())
            .addHeader("Authorization", "Bearer $token")
            .addHeader("Prefer", "return=representation")
            .post(payload.toString().toRequestBody(jsonMedia))
            .build()

        client.newCall(req).execute().use { resp ->
            val txt = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw IllegalStateException(formatRestError("POST", resp.code, txt))
            if (txt.trim().startsWith("[")) JSONArray(txt) else JSONArray()
        }
    }

    suspend fun patchRest(tableAndFilter: String, payload: JSONObject, token: String) = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl()}/rest/v1/$tableAndFilter")
            .addHeader("apikey", anonKey())
            .addHeader("Authorization", "Bearer $token")
            .patch(payload.toString().toRequestBody(jsonMedia))
            .build()

        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("Supabase PATCH error ${resp.code}: ${resp.body?.string().orEmpty()}")
            }
        }
    }

    suspend fun updateAuthUserName(newName: String, token: String) = withContext(Dispatchers.IO) {
        val body = JSONObject().put(
            "data",
            JSONObject()
                .put("name", newName)
                .put("full_name", newName)
        )
        val req = Request.Builder()
            .url("${baseUrl()}/auth/v1/user")
            .addHeader("apikey", anonKey())
            .addHeader("Authorization", "Bearer $token")
            .addHeader("Content-Type", "application/json")
            .put(body.toString().toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().close()
    }

    suspend fun deleteRest(tableAndFilter: String, token: String) = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl()}/rest/v1/$tableAndFilter")
            .addHeader("apikey", anonKey())
            .addHeader("Authorization", "Bearer $token")
            .delete()
            .build()

        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("Supabase DELETE error ${resp.code}: ${resp.body?.string().orEmpty()}")
            }
        }
    }

    suspend fun uploadStorageObject(fileName: String, bytes: ByteArray, mimeType: String, token: String): String =
        withContext(Dispatchers.IO) {
            val safeName = "${System.currentTimeMillis()}_${fileName.replace(Regex("[^A-Za-z0-9._-]"), "_")}"
            val req = Request.Builder()
                .url("${baseUrl()}/storage/v1/object/recovery-docs/$safeName")
                .addHeader("apikey", anonKey())
                .addHeader("Authorization", "Bearer $token")
                .post(bytes.toRequestBody(mimeType.toMediaType()))
                .build()

            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException("Supabase Storage upload failed (${resp.code})")
                }
                "${baseUrl()}/storage/v1/object/recovery-docs/$safeName"
            }
        }

    private fun executeJsonObject(req: Request): JSONObject {
        client.newCall(req).execute().use { resp ->
            val txt = resp.body?.string().orEmpty()
            val parsed = runCatching { JSONObject(txt) }.getOrNull()
            if (!resp.isSuccessful) {
                val msg = parsed?.optString("msg")
                    ?: parsed?.optString("error_description")
                    ?: parsed?.optString("message")
                    ?: "Supabase error (${resp.code})"
                throw IllegalStateException(msg)
            }
            return parsed ?: JSONObject()
        }
    }
}
