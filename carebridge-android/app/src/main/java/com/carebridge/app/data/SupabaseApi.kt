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
import java.util.concurrent.TimeUnit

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
        val body = JSONObject().apply {
            put("email", email.trim())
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
        val userObj = respJson.optJSONObject("user") ?: respJson
        val userId = userObj.optString("id")
        if (userId.isBlank()) throw IllegalStateException("Supabase signup did not return user ID")

        if (token.isNotBlank()) {
            val profilePayload = JSONObject().apply {
                put("id", userId)
                put("email", email.trim().lowercase())
                put("name", name.trim())
                put("phone", phone.trim())
                put("role", role.value)
                put("preferred_language", language.code)
            }
            postRest("profiles", profilePayload, token)
        }

        UserProfile(
            id = userId,
            email = email.trim().lowercase(),
            name = name.trim(),
            phone = phone.trim(),
            role = role,
            preferredLanguage = language,
            accessToken = token
        )
    }

    suspend fun signIn(email: String, password: String): UserProfile = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("email", email.trim())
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
        val userObj = respJson.optJSONObject("user") ?: JSONObject()
        val userId = userObj.optString("id")
        if (token.isBlank() || userId.isBlank()) {
            throw IllegalStateException("Invalid Supabase login credentials")
        }

        val rows = getRest("profiles?id=eq.$userId&select=*", token)
        val profile = if (rows.length() > 0) rows.getJSONObject(0) else JSONObject()
        val meta = userObj.optJSONObject("user_metadata") ?: JSONObject()

        UserProfile(
            id = userId,
            email = profile.optString("email", email),
            name = profile.optString("name", meta.optString("name", "User")),
            phone = profile.optString("phone", meta.optString("phone", "")),
            role = UserRole.from(profile.optString("role", meta.optString("role", "patient"))),
            preferredLanguage = AppLanguage.from(profile.optString("preferred_language", meta.optString("preferred_language", "en"))),
            bloodGroup = profile.optString("blood_group", "O+"),
            allergies = profile.optString("allergies", "None"),
            accessToken = token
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
            if (!resp.isSuccessful) throw IllegalStateException("Supabase GET error ${resp.code}: $txt")
            JSONArray(txt.ifBlank { "[]" })
        }
    }

    suspend fun postRest(table: String, payload: JSONObject, token: String): JSONArray = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl()}/rest/v1/$table")
            .addHeader("apikey", anonKey())
            .addHeader("Authorization", "Bearer $token")
            .addHeader("Prefer", "return=representation")
            .post(payload.toString().toRequestBody(jsonMedia))
            .build()

        client.newCall(req).execute().use { resp ->
            val txt = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw IllegalStateException("Supabase POST error ${resp.code}: $txt")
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
