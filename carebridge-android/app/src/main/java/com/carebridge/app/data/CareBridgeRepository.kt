package com.carebridge.app.data

import android.content.Context
import com.carebridge.app.model.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.OffsetDateTime

/**
 * Unified MediVox Repository.
 * Uses free Supabase Cloud (Auth + Postgres + Storage) when configured in local.properties,
 * and seamlessly uses local SQLite persistence otherwise so the app runs out-of-the-box.
 */
class CareBridgeRepository(context: Context) {

    private val localDb = LocalDatabaseHelper(context.applicationContext)
    private val supabase = SupabaseApi()
    private val authPrefs = context.applicationContext.getSharedPreferences("medivox_auth_prefs", Context.MODE_PRIVATE)

    val isCloudMode: Boolean get() = supabase.isConfigured

    private fun parseIsoMillis(raw: String?, fallback: Long = System.currentTimeMillis()): Long {
        if (raw.isNullOrBlank()) return fallback
        return runCatching { OffsetDateTime.parse(raw.trim()).toInstant().toEpochMilli() }
            .recoverCatching { Instant.parse(raw.trim()).toEpochMilli() }
            .getOrDefault(fallback)
    }

    fun saveSession(user: UserProfile) {
        val json = JSONObject().apply {
            put("id", user.id)
            put("email", user.email)
            put("name", user.name)
            put("phone", user.phone)
            put("role", user.role.value)
            put("preferredLanguage", user.preferredLanguage.code)
            put("bloodGroup", user.bloodGroup)
            put("allergies", user.allergies)
            put("connectionCode", user.connectionCode)
            put("accessToken", user.accessToken)
            put("refreshToken", user.refreshToken)
            put("roleConfirmed", user.roleConfirmed)
        }
        authPrefs.edit().putString("saved_session_user", json.toString()).apply()
    }

    fun loadSavedSession(): UserProfile? {
        val raw = authPrefs.getString("saved_session_user", null) ?: return null
        return runCatching {
            val o = JSONObject(raw)
            val id = o.optString("id")
            if (id.isBlank()) return null
            UserProfile(
                id = id,
                email = o.optString("email"),
                name = o.optString("name", "MediVox User"),
                phone = o.optString("phone"),
                role = UserRole.from(o.optString("role", "patient")),
                preferredLanguage = AppLanguage.from(o.optString("preferredLanguage", "en")),
                bloodGroup = o.optString("bloodGroup", "O+"),
                allergies = o.optString("allergies", "None"),
                connectionCode = o.optString("connectionCode"),
                accessToken = o.optString("accessToken"),
                refreshToken = o.optString("refreshToken"),
                roleConfirmed = o.optBoolean("roleConfirmed", true)
            )
        }.getOrNull()
    }

    fun clearSavedSession() {
        authPrefs.edit().remove("saved_session_user").apply()
    }

    suspend fun refreshSavedSessionIfNeeded(current: UserProfile): UserProfile = withContext(Dispatchers.IO) {
        if (!isCloudMode || current.refreshToken.isBlank()) return@withContext current
        val refreshed = runCatching { supabase.refreshSession(current) }.getOrNull() ?: current
        if (refreshed != current) saveSession(refreshed)
        refreshed
    }

    suspend fun register(
        email: String,
        password: String,
        name: String,
        phone: String,
        role: UserRole,
        language: AppLanguage
    ): UserProfile = withContext(Dispatchers.IO) {
        val user = if (isCloudMode) {
            supabase.signUp(email, password, name, phone, role, language)
        } else {
            localDb.registerUser(email, password, name, phone, role, language)
        }
        saveSession(user)
        user
    }

    suspend fun login(email: String, password: String): UserProfile = withContext(Dispatchers.IO) {
        val user = if (isCloudMode) {
            supabase.signIn(email, password)
        } else {
            localDb.loginUser(email, password)
        }
        saveSession(user)
        user
    }

    suspend fun sendEmailOtp(email: String, role: UserRole, language: AppLanguage): String = withContext(Dispatchers.IO) {
        val cleanEmail = email.trim().lowercase()
        if (!isCloudMode) {
            throw IllegalStateException("Email verification is not configured on this device yet. Please use Password Sign-In or Create Account.")
        }
        supabase.sendEmailOtp(cleanEmail, role, language)
        "Verification code sent to $cleanEmail. Check your email inbox or spam."
    }

    suspend fun verifyEmailOtp(email: String, code: String, role: UserRole, language: AppLanguage): UserProfile =
        withContext(Dispatchers.IO) {
            val cleanEmail = email.trim().lowercase()
            if (!isCloudMode) {
                throw IllegalStateException("Email verification is not configured on this device yet.")
            }
            val user = supabase.verifyEmailOtp(cleanEmail, code, role, language)
            saveSession(user)
            user
        }

    fun prepareGoogleSignInUrl(role: UserRole, language: AppLanguage): String? {
        if (!isCloudMode) return null
        val verifier = SupabaseAuthHelper.generateCodeVerifier()
        authPrefs.edit()
            .putString("pending_pkce_verifier", verifier)
            .putString("pending_oauth_role", role.value)
            .putString("pending_oauth_lang", language.code)
            .apply()
        return supabase.buildGoogleAuthorizeUrl(verifier)
    }

    suspend fun completeOAuthCallback(callbackUri: String): UserProfile = withContext(Dispatchers.IO) {
        if (!isCloudMode) {
            throw IllegalStateException("Google Sign-In is not configured on this device yet.")
        }
        val verifier = authPrefs.getString("pending_pkce_verifier", null)
        val role = UserRole.from(authPrefs.getString("pending_oauth_role", UserRole.PATIENT.value))
        val lang = AppLanguage.from(authPrefs.getString("pending_oauth_lang", AppLanguage.EN.code))
        authPrefs.edit().remove("pending_pkce_verifier").apply()
        val profile = supabase.completeOAuthCallback(callbackUri, verifier, role, lang)
        val locallyConfirmed = authPrefs.getBoolean("role_confirmed_${profile.id}", false)
        val resolved = profile.copy(roleConfirmed = profile.roleConfirmed || locallyConfirmed)
        saveSession(resolved)
        resolved
    }

    suspend fun isGoogleProviderEnabled(): Boolean = withContext(Dispatchers.IO) {
        if (!isCloudMode) return@withContext false
        supabase.isGoogleProviderEnabled()
    }

    suspend fun updateUserRole(user: UserProfile, role: UserRole): UserProfile = withContext(Dispatchers.IO) {
        val updated = if (isCloudMode) {
            supabase.updateUserRole(user, role)
        } else {
            user.copy(role = role, roleConfirmed = true)
        }
        authPrefs.edit().putBoolean("role_confirmed_${updated.id}", true).apply()
        saveSession(updated)
        updated
    }

    suspend fun loginLocalGoogleDemo(role: UserRole, language: AppLanguage): UserProfile = withContext(Dispatchers.IO) {
        throw IllegalStateException("Google Sign-In requires Supabase Cloud OAuth setup. Please sign in with email and password or create an account.")
    }

    suspend fun updateLanguage(user: UserProfile, language: AppLanguage) = withContext(Dispatchers.IO) {
        if (isCloudMode && user.accessToken.isNotBlank()) {
            supabase.patchRest(
                "profiles?id=eq.${user.id}",
                JSONObject().put("preferred_language", language.code),
                user.accessToken
            )
        } else {
            localDb.updateLanguage(user.id, language)
        }
        saveSession(user.copy(preferredLanguage = language))
    }

    suspend fun updateUserName(user: UserProfile, newName: String): UserProfile = withContext(Dispatchers.IO) {
        val cleanName = newName.trim()
        if (cleanName.isBlank()) throw IllegalArgumentException("Name cannot be empty")
        if (isCloudMode && user.accessToken.isNotBlank()) {
            supabase.patchRest(
                "profiles?id=eq.${user.id}",
                JSONObject().put("name", cleanName),
                user.accessToken
            )
            runCatching { supabase.updateAuthUserName(cleanName, user.accessToken) }
        } else {
            localDb.updateUserName(user.id, cleanName)
        }
        val updated = user.copy(name = cleanName)
        saveSession(updated)
        updated
    }

    suspend fun getEmergencyContacts(user: UserProfile, patientId: String = user.id): List<EmergencyContact> =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                val arr = supabase.getRest("emergency_contacts?patient_id=eq.$patientId&order=priority.asc", user.accessToken)
                (0 until arr.length()).map { i ->
                    val o = arr.getJSONObject(i)
                    EmergencyContact(
                        id = o.optLong("id"),
                        patientId = o.optString("patient_id"),
                        name = o.optString("name"),
                        phone = o.optString("phone"),
                        relationship = o.optString("relationship", "Family"),
                        priority = o.optInt("priority", 1)
                    )
                }
            } else {
                localDb.getEmergencyContacts(patientId)
            }
        }

    suspend fun addEmergencyContact(user: UserProfile, name: String, phone: String, relationship: String, priority: Int) =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                val payload = JSONObject().apply {
                    put("patient_id", user.id)
                    put("name", name)
                    put("phone", phone)
                    put("relationship", relationship)
                    put("priority", priority)
                }
                supabase.postRest("emergency_contacts", payload, user.accessToken)
            } else {
                localDb.addEmergencyContact(user.id, name, phone, relationship, priority)
            }
        }

    suspend fun deleteEmergencyContact(user: UserProfile, contactId: Long) = withContext(Dispatchers.IO) {
        if (isCloudMode && user.accessToken.isNotBlank()) {
            supabase.deleteRest("emergency_contacts?id=eq.$contactId", user.accessToken)
        } else {
            localDb.deleteEmergencyContact(contactId)
        }
    }

    suspend fun uploadAndExtractRecoveryPlan(
        user: UserProfile,
        fileName: String,
        fileBytes: ByteArray?,
        mimeType: String,
        targetPatientId: String = user.id
    ): RecoveryPlan = withContext(Dispatchers.IO) {
        var storageUrl = ""
        if (isCloudMode && user.accessToken.isNotBlank() && fileBytes != null) {
            runCatching {
                storageUrl = supabase.uploadStorageObject(fileName, fileBytes, mimeType, user.accessToken)
            }
        }

        val extracted = GeminiExtractor.extractRecoveryPlan(targetPatientId, fileName, fileBytes, mimeType, storageUrl)

        if (isCloudMode && user.accessToken.isNotBlank()) {
            val payload = JSONObject().apply {
                put("patient_id", targetPatientId)
                put("file_name", extracted.fileName)
                put("storage_url", storageUrl)
                put("doctor_name", extracted.doctorName)
                put("hospital_name", extracted.hospitalName)
                put("discharge_date", extracted.dischargeDate)
                put("follow_up_date", extracted.followUpDate)
                put("warning_signs", JSONArray(extracted.warningSigns))
                val medsArr = JSONArray()
                extracted.medications.forEach { m ->
                    medsArr.put(JSONObject().apply {
                        put("medicine_name", m.medicineName)
                        put("dose", m.dose)
                        put("timing", m.timing)
                        put("frequency", m.frequency)
                        put("duration_days", m.durationDays)
                        put("special_instructions", m.specialInstructions)
                    })
                }
                put("extracted_medications", medsArr)
                put("verified", false)
            }
            val rows = supabase.postRest("recovery_plans", payload, user.accessToken)
            val id = if (rows.length() > 0) rows.getJSONObject(0).optLong("id") else 0L
            extracted.copy(id = id)
        } else {
            localDb.saveRecoveryPlan(extracted)
        }
    }

    suspend fun getLatestRecoveryPlan(user: UserProfile, patientId: String = user.id): RecoveryPlan? =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                val arr = supabase.getRest("recovery_plans?patient_id=eq.$patientId&order=id.desc&limit=1", user.accessToken)
                if (arr.length() == 0) return@withContext null
                val o = arr.getJSONObject(0)
                val warnings = mutableListOf<String>()
                val wArr = o.optJSONArray("warning_signs") ?: JSONArray()
                for (i in 0 until wArr.length()) warnings.add(wArr.optString(i))

                val meds = mutableListOf<ExtractedMedication>()
                val mArr = o.optJSONArray("extracted_medications") ?: JSONArray()
                for (i in 0 until mArr.length()) {
                    val m = mArr.getJSONObject(i)
                    meds.add(
                        ExtractedMedication(
                            medicineName = m.optString("medicine_name"),
                            dose = m.optString("dose", "1 tablet"),
                            timing = m.optString("timing", "08:00"),
                            frequency = m.optString("frequency", "Daily"),
                            durationDays = m.optInt("duration_days", 7),
                            specialInstructions = m.optString("special_instructions", "")
                        )
                    )
                }
                RecoveryPlan(
                    id = o.optLong("id"),
                    patientId = patientId,
                    fileName = o.optString("file_name"),
                    storageUrl = o.optString("storage_url"),
                    doctorName = o.optString("doctor_name"),
                    hospitalName = o.optString("hospital_name"),
                    dischargeDate = o.optString("discharge_date"),
                    followUpDate = o.optString("follow_up_date"),
                    warningSigns = warnings,
                    medications = meds,
                    verified = o.optBoolean("verified", false),
                    createdAt = o.optString("created_at")
                )
            } else {
                localDb.getLatestRecoveryPlan(patientId)
            }
        }

    suspend fun verifyRecoveryPlan(user: UserProfile, plan: RecoveryPlan): List<MedicationReminder> =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                supabase.patchRest(
                    "recovery_plans?id=eq.${plan.id}",
                    JSONObject().apply {
                        put("verified", true)
                        put("verified_by", user.id)
                        put("verified_at", Instant.now().toString())
                        put("doctor_name", plan.doctorName)
                        put("hospital_name", plan.hospitalName)
                        put("follow_up_date", plan.followUpDate)
                    },
                    user.accessToken
                )
                val reminders = mutableListOf<MedicationReminder>()
                val now = System.currentTimeMillis()
                plan.medications.forEachIndexed { idx, med ->
                    val medLang = med.callLanguage.ifBlank { user.preferredLanguage.code }
                    val medRow = supabase.postRest(
                        "medications",
                        JSONObject().apply {
                            put("recovery_plan_id", plan.id)
                            put("patient_id", plan.patientId)
                            put("medicine_name", med.medicineName)
                            put("dose", med.dose)
                            put("timing", med.timing)
                            put("frequency", med.frequency)
                            put("duration_days", med.durationDays)
                            put("special_instructions", med.specialInstructions)
                            put("call_language", medLang)
                        },
                        user.accessToken
                    )
                    val medId = if (medRow.length() > 0) medRow.getJSONObject(0).optLong("id") else 0L
                    val schedMs = now + idx * 30 * 60 * 1000L
                    val winEndMs = schedMs + 2 * 60 * 60 * 1000L
                    val remRow = supabase.postRest(
                        "medication_reminders",
                        JSONObject().apply {
                            put("medication_id", medId)
                            put("patient_id", plan.patientId)
                            put("medicine_name", med.medicineName)
                            put("dose", med.dose)
                            put("special_instructions", med.specialInstructions)
                            put("call_language", medLang)
                            put("scheduled_time", Instant.ofEpochMilli(schedMs).toString())
                            put("reminder_window_end", Instant.ofEpochMilli(winEndMs).toString())
                            put("status", "pending")
                        },
                        user.accessToken
                    )
                    val remId = if (remRow.length() > 0) remRow.getJSONObject(0).optLong("id") else 0L
                    reminders.add(
                        MedicationReminder(
                            id = remId,
                            medicationId = medId,
                            patientId = plan.patientId,
                            medicineName = med.medicineName,
                            dose = med.dose,
                            specialInstructions = med.specialInstructions,
                            callLanguage = medLang,
                            scheduledTimeMillis = schedMs,
                            windowEndMillis = winEndMs
                        )
                    )
                }
                reminders
            } else {
                localDb.verifyRecoveryPlanAndCreateReminders(plan)
            }
        }

    suspend fun getReminders(user: UserProfile, patientId: String = user.id): List<MedicationReminder> =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                val activeMedIds = runCatching {
                    val mArr = supabase.getRest("medications?patient_id=eq.$patientId&is_active=eq.true&select=id", user.accessToken)
                    (0 until mArr.length()).map { mArr.getJSONObject(it).optLong("id") }.toSet()
                }.getOrNull()

                val arr = supabase.getRest("medication_reminders?patient_id=eq.$patientId&status=neq.cancelled&order=scheduled_time.asc", user.accessToken)
                (0 until arr.length()).mapNotNull { i ->
                    val o = arr.getJSONObject(i)
                    val medId = o.optLong("medication_id")
                    if (activeMedIds != null && medId > 0L && medId !in activeMedIds) {
                        return@mapNotNull null
                    }
                    val schedMs = parseIsoMillis(o.optString("scheduled_time"))
                    val winMs = parseIsoMillis(o.optString("reminder_window_end"), schedMs + 7200000L)
                    MedicationReminder(
                        id = o.optLong("id"),
                        medicationId = medId,
                        patientId = o.optString("patient_id"),
                        medicineName = o.optString("medicine_name"),
                        dose = o.optString("dose"),
                        specialInstructions = o.optString("special_instructions"),
                        callLanguage = o.optString("call_language", "en").ifBlank { "en" },
                        scheduledTimeMillis = schedMs,
                        windowEndMillis = winMs,
                        status = o.optString("status", "pending"),
                        retryCount = o.optInt("retry_count", 0),
                        maxRetries = o.optInt("max_retries", 3),
                        patientResponse = o.optString("patient_response").ifBlank { null }
                    )
                }
            } else {
                localDb.getReminders(patientId)
            }
        }

    suspend fun handleMedicationResponse(
        user: UserProfile,
        reminder: MedicationReminder,
        response: String,
        durationSeconds: Int = 0
    ): String = withContext(Dispatchers.IO) {
        when (response) {
            "taken" -> {
                updateReminderCloudOrLocal(user, reminder.id, "completed", "taken", null, null)
                recordCallLogCloudOrLocal(user, reminder, "completed", "taken", durationSeconds)
                "Recorded that ${reminder.medicineName} was taken."
            }
            "not_taken" -> {
                updateReminderCloudOrLocal(user, reminder.id, "completed", "not_taken", null, null)
                recordCallLogCloudOrLocal(user, reminder, "completed", "not_taken", durationSeconds)
                notifyLinkedCaregivers(
                    user,
                    reminder.patientId,
                    "medication_missed",
                    "Medication Not Taken: ${user.name}",
                    "${user.name} reported not taking ${reminder.medicineName} (${reminder.dose})."
                )
                "Recorded not taken and notified your caregiver."
            }
            "remind_later" -> {
                val now = System.currentTimeMillis()
                val nextRetry = reminder.retryCount + 1
                val snoozeAt = now + 10 * 60 * 1000L
                val withinWindow = snoozeAt <= reminder.windowEndMillis && reminder.retryCount < reminder.maxRetries
                if (!withinWindow) {
                    updateReminderCloudOrLocal(user, reminder.id, "missed", "remind_later", null, null)
                    notifyLinkedCaregivers(
                        user,
                        reminder.patientId,
                        "medication_missed",
                        "Medication Window Expired: ${user.name}",
                        "${user.name} exceeded the approved reminder window for ${reminder.medicineName}."
                    )
                    return@withContext "Reminder window expired; caregiver alerted."
                }
                if (reminder.status == "snoozed") {
                    return@withContext "A 10-minute reminder is already scheduled."
                }
                updateReminderCloudOrLocal(user, reminder.id, "snoozed", "remind_later", nextRetry, snoozeAt)
                recordCallLogCloudOrLocal(user, reminder, "completed", "remind_later", durationSeconds)
                "Reminder rescheduled in 10 minutes (retry #$nextRetry)."
            }
            "problem" -> {
                updateReminderCloudOrLocal(user, reminder.id, "completed", "problem", null, null)
                recordCallLogCloudOrLocal(user, reminder, "completed", "problem", durationSeconds)
                notifyLinkedCaregivers(
                    user,
                    reminder.patientId,
                    "medication_problem",
                    "URGENT: Medication Problem (${user.name})",
                    "${user.name} reported a problem taking ${reminder.medicineName} (${reminder.dose})."
                )
                "Reported problem and alerted your caregiver immediately."
            }
            else -> "Recorded."
        }
    }

    suspend fun recordIncomingCallNotification(
        user: UserProfile,
        reminder: MedicationReminder
    ) = withContext(Dispatchers.IO) {
        val title = "Incoming AI Voice Call: ${reminder.medicineName}"
        val doseLabel = reminder.dose.takeIf { it.isNotBlank() }?.let { " ($it)" } ?: ""
        val msg = "MediVox voice reminder call is ringing for ${reminder.medicineName}$doseLabel."
        if (isCloudMode && user.accessToken.isNotBlank()) {
            runCatching {
                supabase.postRest(
                    "notifications",
                    JSONObject().apply {
                        put("user_id", user.id)
                        put("type", "medication_call")
                        put("title", title)
                        put("message", msg)
                    },
                    user.accessToken
                )
            }
        } else {
            localDb.createNotification(user.id, "medication_call", title, msg)
        }
    }

    suspend fun recordUnansweredCall(user: UserProfile, reminder: MedicationReminder): String =
        withContext(Dispatchers.IO) {
            recordCallLogCloudOrLocal(user, reminder, "unanswered", null, 0)
            val nextRetry = reminder.retryCount + 1
            val now = System.currentTimeMillis()
            val retryAt = now + 10 * 60 * 1000L
            if (nextRetry <= reminder.maxRetries && retryAt <= reminder.windowEndMillis) {
                updateReminderCloudOrLocal(user, reminder.id, "pending", null, nextRetry, retryAt)
            } else {
                updateReminderCloudOrLocal(user, reminder.id, "missed", null, nextRetry, null)
            }
            // Immediately alert linked caregivers when a reminder call is not lifted / unanswered
            notifyLinkedCaregivers(
                user,
                reminder.patientId,
                "medication_missed",
                "Missed Call (Not Lifted): ${user.name}",
                "${user.name} did not lift the voice reminder call for ${reminder.medicineName} (${reminder.dose}) (attempt #$nextRetry)."
            )
            "Call marked unanswered and guardian alerted."
        }

    suspend fun getCallLogs(user: UserProfile, patientId: String = user.id): List<MedicationCallLog> =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                val arr = supabase.getRest("medication_call_logs?patient_id=eq.$patientId&order=id.desc&limit=30", user.accessToken)
                (0 until arr.length()).map { i ->
                    val o = arr.getJSONObject(i)
                    val ts = parseIsoMillis(o.optString("started_at"))
                    MedicationCallLog(
                        id = o.optLong("id"),
                        reminderId = o.optLong("reminder_id"),
                        patientId = o.optString("patient_id"),
                        medicineName = o.optString("medicine_name"),
                        callStatus = o.optString("call_status"),
                        patientResponse = o.optString("patient_response").ifBlank { null },
                        durationSeconds = o.optInt("duration_seconds", 0),
                        timestampMillis = ts
                    )
                }
            } else {
                localDb.getCallLogs(patientId)
            }
        }

    suspend fun triggerEmergencySos(user: UserProfile, lat: Double?, lng: Double?): EmergencyEvent =
        withContext(Dispatchers.IO) {
            val contacts = getEmergencyContacts(user)
            val event = if (isCloudMode && user.accessToken.isNotBlank()) {
                val evRows = supabase.postRest(
                    "emergency_events",
                    JSONObject().apply {
                        put("patient_id", user.id)
                        put("patient_name", user.name)
                        put("status", "active")
                        if (lat != null) put("latitude", lat)
                        if (lng != null) put("longitude", lng)
                    },
                    user.accessToken
                )
                val eventId = if (evRows.length() > 0) evRows.getJSONObject(0).optLong("id") else 0L
                val callLogs = contacts.map { c ->
                    val logRows = supabase.postRest(
                        "emergency_call_logs",
                        JSONObject().apply {
                            put("emergency_event_id", eventId)
                            put("contact_id", c.id)
                            put("contact_name", c.name)
                            put("contact_phone", c.phone)
                            put("call_status", "ringing")
                            put("answered", false)
                        },
                        user.accessToken
                    )
                    val logId = if (logRows.length() > 0) logRows.getJSONObject(0).optLong("id") else 0L
                    EmergencyCallLog(logId, eventId, c.id, c.name, c.phone, "ringing", false)
                }
                EmergencyEvent(eventId, user.id, user.name, "active", lat, lng, System.currentTimeMillis(), null, callLogs)
            } else {
                localDb.createEmergencyEvent(user.id, user.name, lat, lng)
            }

            // Immediately alert caregivers on SOS trigger (do not wait 10 minutes!)
            val locText = if (lat != null && lng != null) " Location: ${"%.4f".format(lat)}, ${"%.4f".format(lng)}." else " Location unavailable."
            notifyLinkedCaregivers(
                user,
                user.id,
                "emergency_sos",
                "URGENT SOS: ${user.name}",
                "${user.name} triggered Emergency SOS!$locText",
                event.id
            )
            if (contacts.isEmpty()) {
                notifyLinkedCaregivers(
                    user,
                    user.id,
                    "emergency_unanswered",
                    "URGENT: No Emergency Contacts (${user.name})",
                    "Emergency SOS triggered with 0 contacts registered. Immediate caregiver response required.",
                    event.id
                )
            }
            event
        }

    suspend fun respondEmergencyContactCall(
        user: UserProfile,
        event: EmergencyEvent,
        callLog: EmergencyCallLog,
        answered: Boolean
    ) = withContext(Dispatchers.IO) {
        val status = if (answered) "answered" else "unanswered"
        if (isCloudMode && user.accessToken.isNotBlank()) {
            supabase.patchRest(
                "emergency_call_logs?id=eq.${callLog.id}",
                JSONObject().apply {
                    put("call_status", status)
                    put("answered", answered)
                    put("ended_at", Instant.now().toString())
                },
                user.accessToken
            )
        } else {
            localDb.updateEmergencyCallStatus(callLog.id, answered, status)
        }

        if (!answered) {
            // Immediate caregiver escalation without waiting 10 minutes
            notifyLinkedCaregivers(
                user,
                event.patientId,
                "emergency_unanswered",
                "URGENT: Emergency Contact Unanswered",
                "${callLog.contactName} (${callLog.contactPhone}) did not answer Emergency SOS call for ${event.patientName.ifBlank { user.name }}.",
                event.id
            )
        }
    }

    suspend fun getEmergencyEvents(user: UserProfile, patientId: String = user.id): List<EmergencyEvent> =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                val arr = supabase.getRest("emergency_events?patient_id=eq.$patientId&order=id.desc", user.accessToken)
                (0 until arr.length()).map { i ->
                    val o = arr.getJSONObject(i)
                    val evId = o.optLong("id")
                    val cArr = supabase.getRest("emergency_call_logs?emergency_event_id=eq.$evId&order=id.asc", user.accessToken)
                    val logs = (0 until cArr.length()).map { j ->
                        val l = cArr.getJSONObject(j)
                        EmergencyCallLog(
                            id = l.optLong("id"),
                            emergencyEventId = evId,
                            contactId = l.optLong("contact_id"),
                            contactName = l.optString("contact_name"),
                            contactPhone = l.optString("contact_phone"),
                            callStatus = l.optString("call_status"),
                            answered = l.optBoolean("answered", false)
                        )
                    }
                    EmergencyEvent(
                        id = evId,
                        patientId = o.optString("patient_id"),
                        patientName = o.optString("patient_name"),
                        status = o.optString("status"),
                        latitude = if (o.isNull("latitude")) null else o.optDouble("latitude"),
                        longitude = if (o.isNull("longitude")) null else o.optDouble("longitude"),
                        triggeredAtMillis = parseIsoMillis(o.optString("triggered_at")),
                        resolutionNotes = o.optString("resolution_notes").ifBlank { null },
                        callLogs = logs
                    )
                }
            } else {
                localDb.getEmergencyEventsForPatient(patientId)
            }
        }

    suspend fun updateEmergencyEventStatus(user: UserProfile, eventId: Long, status: String, notes: String? = null) =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                supabase.patchRest(
                    "emergency_events?id=eq.$eventId",
                    JSONObject().apply {
                        put("status", status)
                        if (status == "acknowledged") {
                            put("acknowledged_at", Instant.now().toString())
                            put("acknowledged_by", user.id)
                        }
                        if (status == "resolved") {
                            put("resolved_at", Instant.now().toString())
                            put("resolved_by", user.id)
                            if (notes != null) put("resolution_notes", notes)
                        }
                    },
                    user.accessToken
                )
            } else {
                localDb.updateEmergencyEventStatus(eventId, status, notes)
            }
        }

    suspend fun getCaregiversForPatient(user: UserProfile): List<CaregiverPatientLink> =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                val arr = supabase.getRest("caregiver_relationships?patient_id=eq.${user.id}&status=neq.revoked", user.accessToken)
                (0 until arr.length()).map { i ->
                    val o = arr.getJSONObject(i)
                    val cgId = o.optString("caregiver_id")
                    val prof = supabase.getRest("profiles?id=eq.$cgId", user.accessToken)
                    val cg = if (prof.length() > 0) prof.getJSONObject(0) else JSONObject()
                    CaregiverPatientLink(
                        relationshipId = o.optLong("id"),
                        patientId = user.id,
                        patientName = user.name,
                        patientEmail = user.email,
                        caregiverId = cgId,
                        caregiverName = cg.optString("name", "Caregiver"),
                        caregiverEmail = cg.optString("email"),
                        relationship = o.optString("relationship", "Caregiver"),
                        status = o.optString("status"),
                        consentGranted = o.optBoolean("consent_granted", false)
                    )
                }
            } else {
                localDb.getCaregiversForPatient(user.id)
            }
        }

    suspend fun setCaregiverConsentByEmail(user: UserProfile, caregiverEmail: String, granted: Boolean) =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                val profs = supabase.getRest("profiles?email=eq.${caregiverEmail.trim().lowercase()}&role=eq.caregiver", user.accessToken)
                if (profs.length() == 0) throw IllegalArgumentException("Caregiver account not found")
                val cgId = profs.getJSONObject(0).getString("id")
                val existing = supabase.getRest("caregiver_relationships?patient_id=eq.${user.id}&caregiver_id=eq.$cgId", user.accessToken)
                if (existing.length() > 0) {
                    supabase.patchRest(
                        "caregiver_relationships?patient_id=eq.${user.id}&caregiver_id=eq.$cgId",
                        JSONObject().apply {
                            put("status", if (granted) "active" else "revoked")
                            put("consent_granted", granted)
                        },
                        user.accessToken
                    )
                } else {
                    supabase.postRest(
                        "caregiver_relationships",
                        JSONObject().apply {
                            put("patient_id", user.id)
                            put("caregiver_id", cgId)
                            put("status", if (granted) "active" else "revoked")
                            put("consent_granted", granted)
                        },
                        user.accessToken
                    )
                }
            } else {
                localDb.setCaregiverConsentByEmail(user.id, caregiverEmail, granted)
            }
        }

    suspend fun getPatientsForCaregiver(user: UserProfile): List<CaregiverPatientLink> =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                val arr = supabase.getRest("caregiver_relationships?caregiver_id=eq.${user.id}&status=neq.revoked", user.accessToken)
                (0 until arr.length()).map { i ->
                    val o = arr.getJSONObject(i)
                    val pId = o.optString("patient_id")
                    val prof = supabase.getRest("profiles?id=eq.$pId", user.accessToken)
                    val p = if (prof.length() > 0) prof.getJSONObject(0) else JSONObject()
                    CaregiverPatientLink(
                        relationshipId = o.optLong("id"),
                        patientId = pId,
                        patientName = p.optString("name", "Patient"),
                        patientEmail = p.optString("email"),
                        patientPhone = if (p.isNull("phone")) "" else p.optString("phone"),
                        bloodGroup = if (p.isNull("blood_group")) "O+" else p.optString("blood_group", "O+").ifBlank { "O+" },
                        allergies = if (p.isNull("allergies")) "None" else p.optString("allergies", "None").ifBlank { "None" },
                        caregiverId = user.id,
                        relationship = o.optString("relationship", "Guardian"),
                        status = o.optString("status"),
                        consentGranted = o.optBoolean("consent_granted", false),
                        preferredLanguage = AppLanguage.from(p.optString("preferred_language", "en"))
                    )
                }
            } else {
                localDb.getPatientsForCaregiver(user.id)
            }
        }

    suspend fun linkPatientByEmail(user: UserProfile, patientEmail: String) = withContext(Dispatchers.IO) {
        if (isCloudMode && user.accessToken.isNotBlank()) {
            val profs = supabase.getRest("profiles?email=eq.${patientEmail.trim().lowercase()}&role=eq.patient", user.accessToken)
            if (profs.length() == 0) throw IllegalArgumentException("Patient not found")
            val pId = profs.getJSONObject(0).getString("id")
            supabase.postRest(
                "caregiver_relationships",
                JSONObject().apply {
                    put("caregiver_id", user.id)
                    put("patient_id", pId)
                    put("status", "pending")
                    put("consent_granted", false)
                },
                user.accessToken
            )
            supabase.postRest(
                "notifications",
                JSONObject().apply {
                    put("user_id", pId)
                    put("type", "consent_request")
                    put("title", "Caregiver Access Request")
                    put("message", "${user.name} (${user.email}) requested access to your MediVox recovery plan.")
                },
                user.accessToken
            )
        } else {
            localDb.linkPatientByEmail(user.id, patientEmail)
        }
    }

    suspend fun regenerateConnectionCode(user: UserProfile): String = withContext(Dispatchers.IO) {
        val code = if (isCloudMode && user.accessToken.isNotBlank()) {
            val newCode = SupabaseAuthHelper.generateConnectionCode()
            supabase.patchRest(
                "profiles?id=eq.${user.id}",
                JSONObject().put("connection_code", newCode),
                user.accessToken
            )
            newCode
        } else {
            localDb.regenerateConnectionCode(user.id)
        }
        code
    }

    suspend fun linkPatientByCode(
        user: UserProfile,
        rawCode: String,
        relationship: String = "Family Guardian"
    ): CaregiverPatientLink = withContext(Dispatchers.IO) {
        val normalized = SupabaseAuthHelper.normalizeConnectionCode(rawCode)
        if (normalized.length < 4) {
            throw IllegalArgumentException("Please enter a valid 6-character patient connection code")
        }
        val relLabel = relationship.trim().ifBlank { "Family Guardian" }

        if (isCloudMode && user.accessToken.isNotBlank()) {
            val profs = supabase.getRest("profiles?connection_code=eq.$normalized&role=eq.patient", user.accessToken)
            if (profs.length() == 0) {
                throw IllegalArgumentException("No patient found with connection code $normalized")
            }
            val p = profs.getJSONObject(0)
            val pId = p.getString("id")
            val existing = supabase.getRest(
                "caregiver_relationships?patient_id=eq.$pId&caregiver_id=eq.${user.id}",
                user.accessToken
            )
            val relId = if (existing.length() > 0) {
                val id = existing.getJSONObject(0).optLong("id")
                supabase.patchRest(
                    "caregiver_relationships?id=eq.$id",
                    JSONObject().apply {
                        put("relationship", relLabel)
                        put("status", "active")
                        put("consent_granted", true)
                    },
                    user.accessToken
                )
                id
            } else {
                val created = supabase.postRest(
                    "caregiver_relationships",
                    JSONObject().apply {
                        put("caregiver_id", user.id)
                        put("patient_id", pId)
                        put("relationship", relLabel)
                        put("status", "active")
                        put("consent_granted", true)
                    },
                    user.accessToken
                )
                if (created.length() > 0) created.getJSONObject(0).optLong("id") else 0L
            }
            runCatching {
                supabase.postRest(
                    "notifications",
                    JSONObject().apply {
                        put("user_id", pId)
                        put("type", "consent_request")
                        put("title", "Guardian Connected via Code")
                        put("message", "${user.name} ($relLabel) connected with your code and can now help manage tablets & alerts.")
                    },
                    user.accessToken
                )
            }
            CaregiverPatientLink(
                relationshipId = relId,
                patientId = pId,
                patientName = p.optString("name", "Patient"),
                patientEmail = p.optString("email"),
                patientPhone = if (p.isNull("phone")) "" else p.optString("phone"),
                bloodGroup = if (p.isNull("blood_group")) "O+" else p.optString("blood_group", "O+").ifBlank { "O+" },
                allergies = if (p.isNull("allergies")) "None" else p.optString("allergies", "None").ifBlank { "None" },
                caregiverId = user.id,
                relationship = relLabel,
                status = "active",
                consentGranted = true,
                preferredLanguage = AppLanguage.from(p.optString("preferred_language", "en"))
            )
        } else {
            localDb.linkPatientByConnectionCode(user.id, user.name, normalized, relLabel)
        }
    }

    suspend fun addMedicationForPatient(
        user: UserProfile,
        patientId: String,
        med: ExtractedMedication
    ): MedicationReminder = withContext(Dispatchers.IO) {
        val cleanName = med.medicineName.trim()
        if (cleanName.isBlank()) throw IllegalArgumentException("Medicine name is required")
        val cleanDose = med.dose.trim().ifBlank { "1 tablet" }
        val cleanTiming = LocalDatabaseHelper.formatTiming12Hour(med.timing.trim().ifBlank { "08:00 AM" })
        val cleanFreq = med.frequency.trim().ifBlank { "Daily" }
        val cleanInstr = med.specialInstructions.trim()
        val callLang = AppLanguage.from(med.callLanguage).code
        val days = med.durationDays.coerceIn(1, 90)
        val slotTimes = LocalDatabaseHelper.computeScheduleTimestamps(cleanTiming, days)

        val reminder = if (isCloudMode && user.accessToken.isNotBlank()) {
            val medRows = supabase.postRest(
                "medications",
                JSONObject().apply {
                    put("patient_id", patientId)
                    put("medicine_name", cleanName)
                    put("dose", cleanDose)
                    put("timing", cleanTiming)
                    put("frequency", cleanFreq)
                    put("duration_days", days)
                    put("special_instructions", cleanInstr)
                    put("call_language", callLang)
                    put("is_active", true)
                },
                user.accessToken
            )
            val medId = if (medRows.length() > 0) medRows.getJSONObject(0).optLong("id") else 0L
            val now = System.currentTimeMillis()
            val remBatch = JSONArray()
            slotTimes.forEach { schedMs ->
                val winEnd = schedMs + 2 * 60 * 60 * 1000L
                remBatch.put(JSONObject().apply {
                    put("medication_id", medId)
                    put("patient_id", patientId)
                    put("medicine_name", cleanName)
                    put("dose", cleanDose)
                    put("special_instructions", cleanInstr)
                    put("call_language", callLang)
                    put("scheduled_time", Instant.ofEpochMilli(schedMs).toString())
                    put("reminder_window_end", Instant.ofEpochMilli(winEnd).toString())
                    put("status", "pending")
                })
            }
            val remRows = supabase.postRestArray("medication_reminders", remBatch, user.accessToken)
            val firstSched = slotTimes.firstOrNull() ?: now
            val firstWin = firstSched + 2 * 60 * 60 * 1000L
            val remId = if (remRows.length() > 0) remRows.getJSONObject(0).optLong("id") else 0L
            MedicationReminder(remId, medId, patientId, cleanName, cleanDose, cleanInstr, callLang, firstSched, firstWin)
        } else {
            localDb.addMedicationForPatient(
                patientId,
                ExtractedMedication(cleanName, cleanDose, cleanTiming, cleanFreq, days, cleanInstr, callLang)
            )
        }

        if (user.id != patientId) {
            val langNative = AppLanguage.from(callLang).nativeName
            val title = "New Medicine Scheduled"
            val msg = "${user.name} scheduled $cleanName ($cleanDose) at $cleanTiming for $days day(s) • Call language: $langNative."
            if (isCloudMode && user.accessToken.isNotBlank()) {
                runCatching {
                    supabase.postRest(
                        "notifications",
                        JSONObject().apply {
                            put("user_id", patientId)
                            put("type", "medication_added")
                            put("title", title)
                            put("message", msg)
                        },
                        user.accessToken
                    )
                }
            } else {
                localDb.createNotification(patientId, "medication_added", title, msg)
            }
        }
        reminder
    }

    suspend fun getMedicationSchedule(user: UserProfile, patientId: String = user.id): List<MedicationScheduleItem> =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                val arr = supabase.getRest("medications?patient_id=eq.$patientId&is_active=eq.true&order=id.desc", user.accessToken)
                (0 until arr.length()).map { i ->
                    val o = arr.getJSONObject(i)
                    MedicationScheduleItem(
                        id = o.optLong("id"),
                        patientId = o.optString("patient_id", patientId),
                        medicineName = o.optString("medicine_name"),
                        dose = o.optString("dose", "1 tablet"),
                        timing = o.optString("timing", "08:00"),
                        frequency = o.optString("frequency", "Daily"),
                        durationDays = o.optInt("duration_days", 7),
                        specialInstructions = o.optString("special_instructions", ""),
                        callLanguage = AppLanguage.from(o.optString("call_language", "en")),
                        isActive = o.optBoolean("is_active", true)
                    )
                }
            } else {
                localDb.getMedicationsSchedule(patientId)
            }
        }

    suspend fun updateMedicationCallLanguage(user: UserProfile, medicationId: Long, callLang: AppLanguage) =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                supabase.patchRest(
                    "medications?id=eq.$medicationId",
                    JSONObject().put("call_language", callLang.code),
                    user.accessToken
                )
                supabase.patchRest(
                    "medication_reminders?medication_id=eq.$medicationId&status=in.(pending,snoozed)",
                    JSONObject().put("call_language", callLang.code),
                    user.accessToken
                )
            } else {
                localDb.updateMedicationCallLanguage(medicationId, callLang)
            }
        }

    suspend fun removeMedicationSchedule(user: UserProfile, medicationId: Long) =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                supabase.patchRest(
                    "medications?id=eq.$medicationId",
                    JSONObject().put("is_active", false),
                    user.accessToken
                )
                supabase.patchRest(
                    "medication_reminders?medication_id=eq.$medicationId&status=neq.cancelled",
                    JSONObject().put("status", "cancelled"),
                    user.accessToken
                )
            } else {
                localDb.deactivateMedicationSchedule(medicationId)
            }
        }

    suspend fun clearAllMedicationSchedules(user: UserProfile, patientId: String = user.id) =
        withContext(Dispatchers.IO) {
            if (isCloudMode && user.accessToken.isNotBlank()) {
                supabase.patchRest(
                    "medications?patient_id=eq.$patientId&is_active=eq.true",
                    JSONObject().put("is_active", false),
                    user.accessToken
                )
                supabase.patchRest(
                    "medication_reminders?patient_id=eq.$patientId&status=neq.cancelled",
                    JSONObject().put("status", "cancelled"),
                    user.accessToken
                )
            } else {
                localDb.clearAllMedicationSchedules(patientId)
            }
        }

    suspend fun getNotifications(user: UserProfile): List<AppNotification> = withContext(Dispatchers.IO) {
        if (isCloudMode && user.accessToken.isNotBlank()) {
            val arr = supabase.getRest("notifications?user_id=eq.${user.id}&order=is_read.asc,id.desc&limit=40", user.accessToken)
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                AppNotification(
                    id = o.optLong("id"),
                    userId = o.optString("user_id"),
                    type = o.optString("type"),
                    title = o.optString("title"),
                    message = o.optString("message"),
                    relatedEventId = if (o.isNull("related_event_id")) null else o.optLong("related_event_id"),
                    isRead = o.optBoolean("is_read", false),
                    createdAtMillis = parseIsoMillis(o.optString("created_at"))
                )
            }
        } else {
            localDb.getNotifications(user.id)
        }
    }

    suspend fun markNotificationRead(user: UserProfile, notificationId: Long) = withContext(Dispatchers.IO) {
        if (isCloudMode && user.accessToken.isNotBlank()) {
            supabase.patchRest("notifications?id=eq.$notificationId", JSONObject().put("is_read", true), user.accessToken)
        } else {
            localDb.markNotificationRead(notificationId)
        }
    }

    private suspend fun updateReminderCloudOrLocal(
        user: UserProfile,
        reminderId: Long,
        status: String,
        response: String?,
        retryCount: Int?,
        nextTimeMs: Long?
    ) {
        if (isCloudMode && user.accessToken.isNotBlank()) {
            val payload = JSONObject().put("status", status)
            if (response != null) payload.put("patient_response", response)
            if (retryCount != null) payload.put("retry_count", retryCount)
            if (nextTimeMs != null) payload.put("scheduled_time", Instant.ofEpochMilli(nextTimeMs).toString())
            supabase.patchRest("medication_reminders?id=eq.$reminderId", payload, user.accessToken)
        } else {
            localDb.updateReminderStatus(reminderId, status, response, retryCount, nextTimeMs)
        }
    }

    private suspend fun recordCallLogCloudOrLocal(
        user: UserProfile,
        reminder: MedicationReminder,
        callStatus: String,
        response: String?,
        durationSec: Int
    ) {
        if (isCloudMode && user.accessToken.isNotBlank()) {
            supabase.postRest(
                "medication_call_logs",
                JSONObject().apply {
                    put("reminder_id", reminder.id)
                    put("patient_id", reminder.patientId)
                    put("medicine_name", reminder.medicineName)
                    put("call_status", callStatus)
                    if (response != null) put("patient_response", response)
                    put("duration_seconds", durationSec)
                    put("ended_at", Instant.now().toString())
                },
                user.accessToken
            )
        } else {
            localDb.insertCallLog(reminder.id, reminder.patientId, reminder.medicineName, callStatus, response, durationSec)
        }
    }

    private suspend fun notifyLinkedCaregivers(
        user: UserProfile,
        patientId: String,
        type: String,
        title: String,
        message: String,
        relatedEventId: Long? = null
    ) {
        if (isCloudMode && user.accessToken.isNotBlank()) {
            runCatching {
                val links = supabase.getRest("caregiver_relationships?patient_id=eq.$patientId&status=eq.active", user.accessToken)
                for (i in 0 until links.length()) {
                    val cgId = links.getJSONObject(i).optString("caregiver_id")
                    if (cgId.isBlank()) continue
                    runCatching {
                        supabase.postRest(
                            "notifications",
                            JSONObject().apply {
                                put("user_id", cgId)
                                put("type", type)
                                put("title", title)
                                put("message", message)
                                if (relatedEventId != null) put("related_event_id", relatedEventId)
                            },
                            user.accessToken
                        )
                    }
                }
            }
        } else {
            val caregivers = localDb.getCaregiversForPatient(patientId).filter { it.consentGranted }
            caregivers.forEach { cg ->
                localDb.createNotification(cg.caregiverId, type, title, message, relatedEventId)
            }
        }
    }
}
