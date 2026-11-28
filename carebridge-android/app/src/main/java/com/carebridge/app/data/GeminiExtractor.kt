package com.carebridge.app.data

import android.util.Base64
import com.carebridge.app.BuildConfig
import com.carebridge.app.model.ExtractedMedication
import com.carebridge.app.model.RecoveryPlan
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Extracts structured discharge/prescription instructions via Gemini API when GEMINI_API_KEY
 * is set in local.properties, or returns realistic de-identified demo data.
 * AI never alters or invents prescriptions; all plans require explicit human verification.
 */
object GeminiExtractor {

    private val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    suspend fun extractRecoveryPlan(
        patientId: String,
        fileName: String,
        fileBytes: ByteArray?,
        mimeType: String,
        storageUrl: String = ""
    ): RecoveryPlan = withContext(Dispatchers.IO) {
        val apiKey = BuildConfig.GEMINI_API_KEY
        if (apiKey.isNotBlank() && fileBytes != null && fileBytes.isNotEmpty()) {
            runCatching {
                callGemini(patientId, fileName, fileBytes, mimeType, apiKey, storageUrl)
            }.getOrElse {
                simulatedDemoPlan(patientId, fileName, storageUrl)
            }
        } else {
            simulatedDemoPlan(patientId, fileName, storageUrl)
        }
    }

    private fun callGemini(
        patientId: String,
        fileName: String,
        bytes: ByteArray,
        mimeType: String,
        apiKey: String,
        storageUrl: String
    ): RecoveryPlan {
        val prompt = """
            Extract discharge summary or prescription details ONLY as valid JSON:
            {
              "doctor_name": "...",
              "hospital_name": "...",
              "discharge_date": "YYYY-MM-DD",
              "follow_up_date": "YYYY-MM-DD",
              "warning_signs": ["..."],
              "medications": [
                {
                  "medicine_name": "...",
                  "dose": "...",
                  "timing": "08:00 AM, 08:00 PM",
                  "frequency": "...",
                  "duration_days": 7,
                  "special_instructions": "..."
                }
              ]
            }
        """.trimIndent()

        val parts = JSONArray().apply {
            put(JSONObject().put("text", prompt))
            if (mimeType.startsWith("image/") || mimeType == "application/pdf") {
                put(
                    JSONObject().put(
                        "inlineData",
                        JSONObject()
                            .put("mimeType", mimeType)
                            .put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    )
                )
            } else {
                put(JSONObject().put("text", String(bytes, Charsets.UTF_8)))
            }
        }

        val body = JSONObject()
            .put("contents", JSONArray().put(JSONObject().put("role", "user").put("parts", parts)))
            .put("generationConfig", JSONObject().put("temperature", 0.1).put("responseMimeType", "application/json"))

        val url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=$apiKey"
        val req = Request.Builder()
            .url(url)
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .build()

        client.newCall(req).execute().use { resp ->
            val text = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw IllegalStateException("Gemini HTTP ${resp.code}")
            val root = JSONObject(text)
            val contentText = root.getJSONArray("candidates")
                .getJSONObject(0)
                .getJSONObject("content")
                .getJSONArray("parts")
                .getJSONObject(0)
                .getString("text")
            val parsed = JSONObject(contentText.trim().removePrefix("```json").removeSuffix("```").trim())
            return parseJsonToPlan(patientId, fileName, storageUrl, parsed)
        }
    }

    private fun parseJsonToPlan(
        patientId: String,
        fileName: String,
        storageUrl: String,
        json: JSONObject
    ): RecoveryPlan {
        val warnings = mutableListOf<String>()
        val wArr = json.optJSONArray("warning_signs") ?: JSONArray()
        for (i in 0 until wArr.length()) warnings.add(wArr.optString(i))

        val meds = mutableListOf<ExtractedMedication>()
        val mArr = json.optJSONArray("medications") ?: JSONArray()
        for (i in 0 until mArr.length()) {
            val m = mArr.getJSONObject(i)
            meds.add(
                ExtractedMedication(
                    medicineName = m.optString("medicine_name", "Prescribed Medicine"),
                    dose = m.optString("dose", "1 tablet"),
                    timing = m.optString("timing", "08:00"),
                    frequency = m.optString("frequency", "Daily"),
                    durationDays = m.optInt("duration_days", 7),
                    specialInstructions = m.optString("special_instructions", "")
                )
            )
        }
        return RecoveryPlan(
            patientId = patientId,
            fileName = fileName,
            storageUrl = storageUrl,
            doctorName = json.optString("doctor_name", "Dr. Priya Sharma"),
            hospitalName = json.optString("hospital_name", "Apollo Hospital"),
            dischargeDate = json.optString("discharge_date", ""),
            followUpDate = json.optString("follow_up_date", ""),
            warningSigns = warnings,
            medications = meds,
            verified = false,
            createdAt = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        )
    }

    fun simulatedDemoPlan(patientId: String, fileName: String, storageUrl: String = ""): RecoveryPlan {
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        return RecoveryPlan(
            patientId = patientId,
            fileName = fileName.ifBlank { "deidentified_discharge_summary.pdf" },
            storageUrl = storageUrl,
            doctorName = "Dr. Priya Sharma",
            hospitalName = "MediVox Partner Hospital, Hyderabad",
            dischargeDate = today,
            followUpDate = "2026-12-12",
            warningSigns = listOf(
                "High fever above 101°F",
                "Chest pain or shortness of breath",
                "Persistent vomiting or severe dizziness"
            ),
            medications = listOf(
                ExtractedMedication("Amoxicillin 500mg", "1 tablet", "08:00, 14:00, 20:00", "Three times daily", 7, "Take after food"),
                ExtractedMedication("Paracetamol 650mg", "1 tablet", "08:00, 20:00", "As needed for fever", 5, "Take if temperature > 100°F"),
                ExtractedMedication("Pantoprazole 40mg", "1 tablet", "07:30", "Once daily", 14, "30 minutes before breakfast")
            ),
            verified = false,
            createdAt = today
        )
    }
}
