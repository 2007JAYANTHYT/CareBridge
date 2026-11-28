package com.carebridge.app.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.carebridge.app.model.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Local SQLite database helper providing immediate offline/demo persistence
 * on Android even before Supabase credentials are configured.
 */
class LocalDatabaseHelper(context: Context) :
    SQLiteOpenHelper(context, "carebridge_local.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE IF NOT EXISTS profiles (
                id TEXT PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                password TEXT NOT NULL,
                role TEXT NOT NULL,
                name TEXT NOT NULL,
                phone TEXT,
                preferred_language TEXT NOT NULL DEFAULT 'en',
                blood_group TEXT DEFAULT 'O+',
                allergies TEXT DEFAULT 'None'
            )
        """)
        db.execSQL("""
            CREATE TABLE IF NOT EXISTS caregiver_relationships (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                caregiver_id TEXT NOT NULL,
                patient_id TEXT NOT NULL,
                relationship TEXT DEFAULT 'Family Caregiver',
                status TEXT NOT NULL DEFAULT 'pending',
                consent_granted INTEGER NOT NULL DEFAULT 0,
                UNIQUE(caregiver_id, patient_id)
            )
        """)
        db.execSQL("""
            CREATE TABLE IF NOT EXISTS emergency_contacts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id TEXT NOT NULL,
                name TEXT NOT NULL,
                phone TEXT NOT NULL,
                relationship TEXT,
                priority INTEGER NOT NULL DEFAULT 1
            )
        """)
        db.execSQL("""
            CREATE TABLE IF NOT EXISTS recovery_plans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id TEXT NOT NULL,
                file_name TEXT,
                doctor_name TEXT,
                hospital_name TEXT,
                discharge_date TEXT,
                follow_up_date TEXT,
                warning_signs TEXT,
                medications_json TEXT,
                verified INTEGER NOT NULL DEFAULT 0,
                created_at TEXT
            )
        """)
        db.execSQL("""
            CREATE TABLE IF NOT EXISTS medication_reminders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                medication_id INTEGER NOT NULL DEFAULT 1,
                patient_id TEXT NOT NULL,
                medicine_name TEXT NOT NULL,
                dose TEXT NOT NULL,
                special_instructions TEXT,
                scheduled_time INTEGER NOT NULL,
                window_end INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                retry_count INTEGER NOT NULL DEFAULT 0,
                max_retries INTEGER NOT NULL DEFAULT 3,
                patient_response TEXT
            )
        """)
        db.execSQL("""
            CREATE TABLE IF NOT EXISTS medication_call_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                reminder_id INTEGER NOT NULL,
                patient_id TEXT NOT NULL,
                medicine_name TEXT NOT NULL,
                call_status TEXT NOT NULL,
                patient_response TEXT,
                duration_seconds INTEGER DEFAULT 0,
                timestamp_ms INTEGER NOT NULL
            )
        """)
        db.execSQL("""
            CREATE TABLE IF NOT EXISTS emergency_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id TEXT NOT NULL,
                patient_name TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active',
                latitude REAL,
                longitude REAL,
                triggered_at INTEGER NOT NULL,
                resolution_notes TEXT
            )
        """)
        db.execSQL("""
            CREATE TABLE IF NOT EXISTS emergency_call_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                emergency_event_id INTEGER NOT NULL,
                contact_id INTEGER,
                contact_name TEXT NOT NULL,
                contact_phone TEXT NOT NULL,
                call_status TEXT NOT NULL,
                answered INTEGER NOT NULL DEFAULT 0
            )
        """)
        db.execSQL("""
            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL,
                type TEXT NOT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                related_event_id INTEGER,
                is_read INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            )
        """)

        seedDefaultDemoAccounts(db)
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Keep data on version 1
    }

    private fun seedDefaultDemoAccounts(db: SQLiteDatabase) {
        val patientId = "demo-patient-1"
        val caregiverId = "demo-caregiver-1"

        db.execSQL("""
            INSERT OR IGNORE INTO profiles (id, email, password, role, name, phone, preferred_language, blood_group, allergies)
            VALUES ('$patientId', 'patient@medivox.demo', 'demo1234', 'patient', 'Rajesh Kumar', '+919876543210', 'en', 'B+', 'Penicillin')
        """)
        db.execSQL("""
            INSERT OR IGNORE INTO profiles (id, email, password, role, name, phone, preferred_language, blood_group, allergies)
            VALUES ('$caregiverId', 'caregiver@medivox.demo', 'demo1234', 'caregiver', 'Priya Sharma', '+919876543211', 'en', 'O+', 'None')
        """)
        db.execSQL("""
            INSERT OR IGNORE INTO caregiver_relationships (caregiver_id, patient_id, relationship, status, consent_granted)
            VALUES ('$caregiverId', '$patientId', 'Daughter', 'active', 1)
        """)
        db.execSQL("""
            INSERT OR IGNORE INTO emergency_contacts (id, patient_id, name, phone, relationship, priority)
            VALUES (1, '$patientId', 'Suresh Kumar', '+919876543212', 'Son', 1),
                   (2, '$patientId', 'Priya Sharma', '+919876543211', 'Daughter', 2)
        """)

        val now = System.currentTimeMillis()
        val windowEnd = now + 2 * 60 * 60 * 1000L
        db.execSQL("""
            INSERT OR IGNORE INTO medication_reminders (id, medication_id, patient_id, medicine_name, dose, special_instructions, scheduled_time, window_end, status, retry_count)
            VALUES (1, 1, '$patientId', 'Amoxicillin 500mg', '1 tablet', 'Take after food', $now, $windowEnd, 'pending', 0),
                   (2, 2, '$patientId', 'Pantoprazole 40mg', '1 tablet', '30 min before breakfast', ${now - 3600000}, $windowEnd, 'completed', 0),
                   (3, 3, '$patientId', 'Paracetamol 650mg', '1 tablet', 'If fever > 100F', ${now + 3600000}, ${windowEnd + 3600000}, 'pending', 0)
        """)
    }

    fun registerUser(email: String, password: String, name: String, phone: String, role: UserRole, lang: AppLanguage): UserProfile {
        val db = writableDatabase
        val cursor = db.rawQuery("SELECT id FROM profiles WHERE LOWER(email) = LOWER(?)", arrayOf(email.trim()))
        val exists = cursor.moveToFirst()
        cursor.close()
        if (exists) throw IllegalArgumentException("An account with this email already exists")

        val id = UUID.randomUUID().toString()
        val cv = ContentValues().apply {
            put("id", id)
            put("email", email.trim().lowercase())
            put("password", password)
            put("role", role.value)
            put("name", name.trim())
            put("phone", phone.trim())
            put("preferred_language", lang.code)
        }
        db.insertOrThrow("profiles", null, cv)
        return UserProfile(id = id, email = email.trim().lowercase(), name = name.trim(), phone = phone.trim(), role = role, preferredLanguage = lang)
    }

    fun loginUser(email: String, password: String): UserProfile {
        val db = readableDatabase
        val c = db.rawQuery("SELECT * FROM profiles WHERE LOWER(email) = LOWER(?) AND password = ?", arrayOf(email.trim(), password))
        c.use {
            if (!it.moveToFirst()) throw IllegalArgumentException("Invalid email or password")
            return UserProfile(
                id = it.getString(it.getColumnIndexOrThrow("id")),
                email = it.getString(it.getColumnIndexOrThrow("email")),
                name = it.getString(it.getColumnIndexOrThrow("name")),
                phone = it.getString(it.getColumnIndexOrThrow("phone")) ?: "",
                role = UserRole.from(it.getString(it.getColumnIndexOrThrow("role"))),
                preferredLanguage = AppLanguage.from(it.getString(it.getColumnIndexOrThrow("preferred_language"))),
                bloodGroup = it.getString(it.getColumnIndexOrThrow("blood_group")) ?: "O+",
                allergies = it.getString(it.getColumnIndexOrThrow("allergies")) ?: "None"
            )
        }
    }

    fun updateLanguage(userId: String, lang: AppLanguage) {
        val cv = ContentValues().apply { put("preferred_language", lang.code) }
        writableDatabase.update("profiles", cv, "id = ?", arrayOf(userId))
    }

    fun getEmergencyContacts(patientId: String): List<EmergencyContact> {
        val list = mutableListOf<EmergencyContact>()
        val c = readableDatabase.rawQuery(
            "SELECT * FROM emergency_contacts WHERE patient_id = ? ORDER BY priority ASC, id ASC",
            arrayOf(patientId)
        )
        c.use {
            while (it.moveToNext()) {
                list.add(
                    EmergencyContact(
                        id = it.getLong(it.getColumnIndexOrThrow("id")),
                        patientId = it.getString(it.getColumnIndexOrThrow("patient_id")),
                        name = it.getString(it.getColumnIndexOrThrow("name")),
                        phone = it.getString(it.getColumnIndexOrThrow("phone")),
                        relationship = it.getString(it.getColumnIndexOrThrow("relationship")) ?: "Family",
                        priority = it.getInt(it.getColumnIndexOrThrow("priority"))
                    )
                )
            }
        }
        return list
    }

    fun addEmergencyContact(patientId: String, name: String, phone: String, relationship: String, priority: Int): EmergencyContact {
        val cv = ContentValues().apply {
            put("patient_id", patientId)
            put("name", name)
            put("phone", phone)
            put("relationship", relationship)
            put("priority", priority)
        }
        val id = writableDatabase.insertOrThrow("emergency_contacts", null, cv)
        return EmergencyContact(id, patientId, name, phone, relationship, priority)
    }

    fun deleteEmergencyContact(contactId: Long) {
        writableDatabase.delete("emergency_contacts", "id = ?", arrayOf(contactId.toString()))
    }

    fun saveRecoveryPlan(plan: RecoveryPlan): RecoveryPlan {
        val warningsJson = JSONArray(plan.warningSigns).toString()
        val medsArray = JSONArray()
        plan.medications.forEach { m ->
            medsArray.put(JSONObject().apply {
                put("medicine_name", m.medicineName)
                put("dose", m.dose)
                put("timing", m.timing)
                put("frequency", m.frequency)
                put("duration_days", m.durationDays)
                put("special_instructions", m.specialInstructions)
            })
        }
        val cv = ContentValues().apply {
            put("patient_id", plan.patientId)
            put("file_name", plan.fileName)
            put("doctor_name", plan.doctorName)
            put("hospital_name", plan.hospitalName)
            put("discharge_date", plan.dischargeDate)
            put("follow_up_date", plan.followUpDate)
            put("warning_signs", warningsJson)
            put("medications_json", medsArray.toString())
            put("verified", if (plan.verified) 1 else 0)
            put("created_at", plan.createdAt)
        }
        val id = writableDatabase.insertOrThrow("recovery_plans", null, cv)
        return plan.copy(id = id)
    }

    fun getLatestRecoveryPlan(patientId: String): RecoveryPlan? {
        val c = readableDatabase.rawQuery(
            "SELECT * FROM recovery_plans WHERE patient_id = ? ORDER BY id DESC LIMIT 1",
            arrayOf(patientId)
        )
        c.use {
            if (!it.moveToFirst()) return null
            val warnings = mutableListOf<String>()
            val wArr = JSONArray(it.getString(it.getColumnIndexOrThrow("warning_signs")) ?: "[]")
            for (i in 0 until wArr.length()) warnings.add(wArr.getString(i))

            val meds = mutableListOf<ExtractedMedication>()
            val mArr = JSONArray(it.getString(it.getColumnIndexOrThrow("medications_json")) ?: "[]")
            for (i in 0 until mArr.length()) {
                val obj = mArr.getJSONObject(i)
                meds.add(
                    ExtractedMedication(
                        medicineName = obj.optString("medicine_name"),
                        dose = obj.optString("dose", "1 tablet"),
                        timing = obj.optString("timing", "08:00"),
                        frequency = obj.optString("frequency", "Daily"),
                        durationDays = obj.optInt("duration_days", 7),
                        specialInstructions = obj.optString("special_instructions", "")
                    )
                )
            }
            return RecoveryPlan(
                id = it.getLong(it.getColumnIndexOrThrow("id")),
                patientId = patientId,
                fileName = it.getString(it.getColumnIndexOrThrow("file_name")) ?: "",
                doctorName = it.getString(it.getColumnIndexOrThrow("doctor_name")) ?: "",
                hospitalName = it.getString(it.getColumnIndexOrThrow("hospital_name")) ?: "",
                dischargeDate = it.getString(it.getColumnIndexOrThrow("discharge_date")) ?: "",
                followUpDate = it.getString(it.getColumnIndexOrThrow("follow_up_date")) ?: "",
                warningSigns = warnings,
                medications = meds,
                verified = it.getInt(it.getColumnIndexOrThrow("verified")) == 1,
                createdAt = it.getString(it.getColumnIndexOrThrow("created_at")) ?: ""
            )
        }
    }

    fun verifyRecoveryPlanAndCreateReminders(plan: RecoveryPlan): List<MedicationReminder> {
        val db = writableDatabase
        val cv = ContentValues().apply {
            put("verified", 1)
            put("doctor_name", plan.doctorName)
            put("hospital_name", plan.hospitalName)
            put("discharge_date", plan.dischargeDate)
            put("follow_up_date", plan.followUpDate)
        }
        db.update("recovery_plans", cv, "id = ?", arrayOf(plan.id.toString()))

        val created = mutableListOf<MedicationReminder>()
        val now = System.currentTimeMillis()
        plan.medications.forEachIndexed { idx, med ->
            val sched = now + (idx * 30 * 60 * 1000L)
            val winEnd = sched + (2 * 60 * 60 * 1000L)
            val remCv = ContentValues().apply {
                put("medication_id", idx + 10L)
                put("patient_id", plan.patientId)
                put("medicine_name", med.medicineName)
                put("dose", med.dose)
                put("special_instructions", med.specialInstructions)
                put("scheduled_time", sched)
                put("window_end", winEnd)
                put("status", "pending")
                put("retry_count", 0)
            }
            val id = db.insertOrThrow("medication_reminders", null, remCv)
            created.add(
                MedicationReminder(
                    id = id,
                    medicationId = idx + 10L,
                    patientId = plan.patientId,
                    medicineName = med.medicineName,
                    dose = med.dose,
                    specialInstructions = med.specialInstructions,
                    scheduledTimeMillis = sched,
                    windowEndMillis = winEnd
                )
            )
        }
        return created
    }

    fun getReminders(patientId: String): List<MedicationReminder> {
        val list = mutableListOf<MedicationReminder>()
        val c = readableDatabase.rawQuery(
            "SELECT * FROM medication_reminders WHERE patient_id = ? ORDER BY scheduled_time ASC",
            arrayOf(patientId)
        )
        c.use {
            while (it.moveToNext()) {
                list.add(
                    MedicationReminder(
                        id = it.getLong(it.getColumnIndexOrThrow("id")),
                        medicationId = it.getLong(it.getColumnIndexOrThrow("medication_id")),
                        patientId = it.getString(it.getColumnIndexOrThrow("patient_id")),
                        medicineName = it.getString(it.getColumnIndexOrThrow("medicine_name")),
                        dose = it.getString(it.getColumnIndexOrThrow("dose")),
                        specialInstructions = it.getString(it.getColumnIndexOrThrow("special_instructions")) ?: "",
                        scheduledTimeMillis = it.getLong(it.getColumnIndexOrThrow("scheduled_time")),
                        windowEndMillis = it.getLong(it.getColumnIndexOrThrow("window_end")),
                        status = it.getString(it.getColumnIndexOrThrow("status")),
                        retryCount = it.getInt(it.getColumnIndexOrThrow("retry_count")),
                        maxRetries = it.getInt(it.getColumnIndexOrThrow("max_retries")),
                        patientResponse = it.getString(it.getColumnIndexOrThrow("patient_response"))
                    )
                )
            }
        }
        return list
    }

    fun updateReminderStatus(reminderId: Long, status: String, response: String?, retryCount: Int? = null, nextTime: Long? = null) {
        val cv = ContentValues().apply {
            put("status", status)
            if (response != null) put("patient_response", response)
            if (retryCount != null) put("retry_count", retryCount)
            if (nextTime != null) put("scheduled_time", nextTime)
        }
        writableDatabase.update("medication_reminders", cv, "id = ?", arrayOf(reminderId.toString()))
    }

    fun insertCallLog(reminderId: Long, patientId: String, medicineName: String, callStatus: String, response: String?, durationSec: Int): MedicationCallLog {
        val now = System.currentTimeMillis()
        val cv = ContentValues().apply {
            put("reminder_id", reminderId)
            put("patient_id", patientId)
            put("medicine_name", medicineName)
            put("call_status", callStatus)
            if (response != null) put("patient_response", response)
            put("duration_seconds", durationSec)
            put("timestamp_ms", now)
        }
        val id = writableDatabase.insertOrThrow("medication_call_logs", null, cv)
        return MedicationCallLog(id, reminderId, patientId, medicineName, callStatus, response, durationSec, now)
    }

    fun getCallLogs(patientId: String): List<MedicationCallLog> {
        val list = mutableListOf<MedicationCallLog>()
        val c = readableDatabase.rawQuery(
            "SELECT * FROM medication_call_logs WHERE patient_id = ? ORDER BY id DESC LIMIT 30",
            arrayOf(patientId)
        )
        c.use {
            while (it.moveToNext()) {
                list.add(
                    MedicationCallLog(
                        id = it.getLong(it.getColumnIndexOrThrow("id")),
                        reminderId = it.getLong(it.getColumnIndexOrThrow("reminder_id")),
                        patientId = it.getString(it.getColumnIndexOrThrow("patient_id")),
                        medicineName = it.getString(it.getColumnIndexOrThrow("medicine_name")),
                        callStatus = it.getString(it.getColumnIndexOrThrow("call_status")),
                        patientResponse = it.getString(it.getColumnIndexOrThrow("patient_response")),
                        durationSeconds = it.getInt(it.getColumnIndexOrThrow("duration_seconds")),
                        timestampMillis = it.getLong(it.getColumnIndexOrThrow("timestamp_ms"))
                    )
                )
            }
        }
        return list
    }

    fun createEmergencyEvent(patientId: String, patientName: String, lat: Double?, lng: Double?): EmergencyEvent {
        val now = System.currentTimeMillis()
        val cv = ContentValues().apply {
            put("patient_id", patientId)
            put("patient_name", patientName)
            put("status", "active")
            if (lat != null) put("latitude", lat)
            if (lng != null) put("longitude", lng)
            put("triggered_at", now)
        }
        val eventId = writableDatabase.insertOrThrow("emergency_events", null, cv)
        val contacts = getEmergencyContacts(patientId)
        val callLogs = contacts.map { contact ->
            val logCv = ContentValues().apply {
                put("emergency_event_id", eventId)
                put("contact_id", contact.id)
                put("contact_name", contact.name)
                put("contact_phone", contact.phone)
                put("call_status", "ringing")
                put("answered", 0)
            }
            val logId = writableDatabase.insertOrThrow("emergency_call_logs", null, logCv)
            EmergencyCallLog(logId, eventId, contact.id, contact.name, contact.phone, "ringing", false)
        }
        return EmergencyEvent(eventId, patientId, patientName, "active", lat, lng, now, null, callLogs)
    }

    fun updateEmergencyCallStatus(callLogId: Long, answered: Boolean, status: String) {
        val cv = ContentValues().apply {
            put("call_status", status)
            put("answered", if (answered) 1 else 0)
        }
        writableDatabase.update("emergency_call_logs", cv, "id = ?", arrayOf(callLogId.toString()))
    }

    fun updateEmergencyEventStatus(eventId: Long, status: String, notes: String? = null) {
        val cv = ContentValues().apply {
            put("status", status)
            if (notes != null) put("resolution_notes", notes)
        }
        writableDatabase.update("emergency_events", cv, "id = ?", arrayOf(eventId.toString()))
    }

    fun getEmergencyEventsForPatient(patientId: String): List<EmergencyEvent> {
        val list = mutableListOf<EmergencyEvent>()
        val c = readableDatabase.rawQuery(
            "SELECT * FROM emergency_events WHERE patient_id = ? ORDER BY id DESC",
            arrayOf(patientId)
        )
        c.use {
            while (it.moveToNext()) {
                val eventId = it.getLong(it.getColumnIndexOrThrow("id"))
                list.add(
                    EmergencyEvent(
                        id = eventId,
                        patientId = it.getString(it.getColumnIndexOrThrow("patient_id")),
                        patientName = it.getString(it.getColumnIndexOrThrow("patient_name")),
                        status = it.getString(it.getColumnIndexOrThrow("status")),
                        latitude = if (it.isNull(it.getColumnIndexOrThrow("latitude"))) null else it.getDouble(it.getColumnIndexOrThrow("latitude")),
                        longitude = if (it.isNull(it.getColumnIndexOrThrow("longitude"))) null else it.getDouble(it.getColumnIndexOrThrow("longitude")),
                        triggeredAtMillis = it.getLong(it.getColumnIndexOrThrow("triggered_at")),
                        resolutionNotes = it.getString(it.getColumnIndexOrThrow("resolution_notes")),
                        callLogs = getEmergencyCallLogs(eventId)
                    )
                )
            }
        }
        return list
    }

    private fun getEmergencyCallLogs(eventId: Long): List<EmergencyCallLog> {
        val logs = mutableListOf<EmergencyCallLog>()
        val c = readableDatabase.rawQuery(
            "SELECT * FROM emergency_call_logs WHERE emergency_event_id = ? ORDER BY id ASC",
            arrayOf(eventId.toString())
        )
        c.use {
            while (it.moveToNext()) {
                logs.add(
                    EmergencyCallLog(
                        id = it.getLong(it.getColumnIndexOrThrow("id")),
                        emergencyEventId = eventId,
                        contactId = it.getLong(it.getColumnIndexOrThrow("contact_id")),
                        contactName = it.getString(it.getColumnIndexOrThrow("contact_name")),
                        contactPhone = it.getString(it.getColumnIndexOrThrow("contact_phone")),
                        callStatus = it.getString(it.getColumnIndexOrThrow("call_status")),
                        answered = it.getInt(it.getColumnIndexOrThrow("answered")) == 1
                    )
                )
            }
        }
        return logs
    }

    fun createNotification(userId: String, type: String, title: String, message: String, relatedEventId: Long? = null) {
        val cv = ContentValues().apply {
            put("user_id", userId)
            put("type", type)
            put("title", title)
            put("message", message)
            if (relatedEventId != null) put("related_event_id", relatedEventId)
            put("created_at", System.currentTimeMillis())
        }
        writableDatabase.insertOrThrow("notifications", null, cv)
    }

    fun getNotifications(userId: String): List<AppNotification> {
        val list = mutableListOf<AppNotification>()
        val c = readableDatabase.rawQuery(
            "SELECT * FROM notifications WHERE user_id = ? ORDER BY is_read ASC, id DESC LIMIT 40",
            arrayOf(userId)
        )
        c.use {
            while (it.moveToNext()) {
                list.add(
                    AppNotification(
                        id = it.getLong(it.getColumnIndexOrThrow("id")),
                        userId = it.getString(it.getColumnIndexOrThrow("user_id")),
                        type = it.getString(it.getColumnIndexOrThrow("type")),
                        title = it.getString(it.getColumnIndexOrThrow("title")),
                        message = it.getString(it.getColumnIndexOrThrow("message")),
                        relatedEventId = if (it.isNull(it.getColumnIndexOrThrow("related_event_id"))) null else it.getLong(it.getColumnIndexOrThrow("related_event_id")),
                        isRead = it.getInt(it.getColumnIndexOrThrow("is_read")) == 1,
                        createdAtMillis = it.getLong(it.getColumnIndexOrThrow("created_at"))
                    )
                )
            }
        }
        return list
    }

    fun markNotificationRead(notificationId: Long) {
        val cv = ContentValues().apply { put("is_read", 1) }
        writableDatabase.update("notifications", cv, "id = ?", arrayOf(notificationId.toString()))
    }

    fun getCaregiversForPatient(patientId: String): List<CaregiverPatientLink> {
        val list = mutableListOf<CaregiverPatientLink>()
        val c = readableDatabase.rawQuery(
            """
            SELECT cr.id AS rel_id, cr.caregiver_id, cr.relationship, cr.status, cr.consent_granted,
                   p.name AS caregiver_name, p.email AS caregiver_email
            FROM caregiver_relationships cr
            JOIN profiles p ON p.id = cr.caregiver_id
            WHERE cr.patient_id = ? AND cr.status != 'revoked'
            """,
            arrayOf(patientId)
        )
        c.use {
            while (it.moveToNext()) {
                list.add(
                    CaregiverPatientLink(
                        relationshipId = it.getLong(it.getColumnIndexOrThrow("rel_id")),
                        patientId = patientId,
                        patientName = "",
                        patientEmail = "",
                        caregiverId = it.getString(it.getColumnIndexOrThrow("caregiver_id")),
                        caregiverName = it.getString(it.getColumnIndexOrThrow("caregiver_name")),
                        caregiverEmail = it.getString(it.getColumnIndexOrThrow("caregiver_email")),
                        relationship = it.getString(it.getColumnIndexOrThrow("relationship")) ?: "Caregiver",
                        status = it.getString(it.getColumnIndexOrThrow("status")),
                        consentGranted = it.getInt(it.getColumnIndexOrThrow("consent_granted")) == 1
                    )
                )
            }
        }
        return list
    }

    fun getPatientsForCaregiver(caregiverId: String): List<CaregiverPatientLink> {
        val list = mutableListOf<CaregiverPatientLink>()
        val c = readableDatabase.rawQuery(
            """
            SELECT cr.id AS rel_id, cr.patient_id, cr.relationship, cr.status, cr.consent_granted,
                   p.name AS patient_name, p.email AS patient_email, p.phone, p.blood_group, p.allergies
            FROM caregiver_relationships cr
            JOIN profiles p ON p.id = cr.patient_id
            WHERE cr.caregiver_id = ? AND cr.status != 'revoked'
            """,
            arrayOf(caregiverId)
        )
        c.use {
            while (it.moveToNext()) {
                list.add(
                    CaregiverPatientLink(
                        relationshipId = it.getLong(it.getColumnIndexOrThrow("rel_id")),
                        patientId = it.getString(it.getColumnIndexOrThrow("patient_id")),
                        patientName = it.getString(it.getColumnIndexOrThrow("patient_name")),
                        patientEmail = it.getString(it.getColumnIndexOrThrow("patient_email")),
                        patientPhone = it.getString(it.getColumnIndexOrThrow("phone")) ?: "",
                        bloodGroup = it.getString(it.getColumnIndexOrThrow("blood_group")) ?: "N/A",
                        allergies = it.getString(it.getColumnIndexOrThrow("allergies")) ?: "None",
                        caregiverId = caregiverId,
                        relationship = it.getString(it.getColumnIndexOrThrow("relationship")) ?: "Caregiver",
                        status = it.getString(it.getColumnIndexOrThrow("status")),
                        consentGranted = it.getInt(it.getColumnIndexOrThrow("consent_granted")) == 1
                    )
                )
            }
        }
        return list
    }

    fun setCaregiverConsentByEmail(patientId: String, caregiverEmail: String, granted: Boolean) {
        val c = readableDatabase.rawQuery("SELECT id FROM profiles WHERE LOWER(email) = LOWER(?) AND role = 'caregiver'", arrayOf(caregiverEmail.trim()))
        var cgId: String? = null
        c.use { if (it.moveToFirst()) cgId = it.getString(0) }
        val resolvedId = cgId ?: throw IllegalArgumentException("Caregiver account not found for $caregiverEmail")

        val cv = ContentValues().apply {
            put("caregiver_id", resolvedId)
            put("patient_id", patientId)
            put("status", if (granted) "active" else "revoked")
            put("consent_granted", if (granted) 1 else 0)
        }
        writableDatabase.insertWithOnConflict("caregiver_relationships", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun linkPatientByEmail(caregiverId: String, patientEmail: String) {
        val c = readableDatabase.rawQuery("SELECT id FROM profiles WHERE LOWER(email) = LOWER(?) AND role = 'patient'", arrayOf(patientEmail.trim()))
        var pId: String? = null
        c.use { if (it.moveToFirst()) pId = it.getString(0) }
        val resolvedPatientId = pId ?: throw IllegalArgumentException("Patient account not found for $patientEmail")

        val cv = ContentValues().apply {
            put("caregiver_id", caregiverId)
            put("patient_id", resolvedPatientId)
            put("status", "pending")
            put("consent_granted", 0)
        }
        writableDatabase.insertWithOnConflict("caregiver_relationships", null, cv, SQLiteDatabase.CONFLICT_IGNORE)
        createNotification(
            resolvedPatientId,
            "consent_request",
            "Caregiver Access Request",
            "A caregiver requested access to your MediVox recovery plan. Grant consent under Connected Caregivers."
        )
    }
}
