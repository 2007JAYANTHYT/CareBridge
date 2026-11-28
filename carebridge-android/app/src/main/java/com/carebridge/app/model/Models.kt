package com.carebridge.app.model

enum class UserRole(val value: String) {
    PATIENT("patient"),
    CAREGIVER("caregiver");

    companion object {
        fun from(raw: String?): UserRole =
            if (raw.equals("caregiver", ignoreCase = true)) CAREGIVER else PATIENT
    }
}

enum class AppLanguage(val code: String, val nativeName: String, val bcp47: String) {
    EN("en", "English", "en-IN"),
    TE("te", "తెలుగు", "te-IN"),
    HI("hi", "हिंदी", "hi-IN"),
    KN("kn", "ಕನ್ನಡ", "kn-IN");

    companion object {
        fun from(code: String?): AppLanguage =
            entries.firstOrNull { it.code.equals(code, ignoreCase = true) } ?: EN
    }
}

data class UserProfile(
    val id: String,
    val email: String,
    val name: String,
    val phone: String = "",
    val role: UserRole = UserRole.PATIENT,
    val preferredLanguage: AppLanguage = AppLanguage.EN,
    val bloodGroup: String = "O+",
    val allergies: String = "None",
    val connectionCode: String = "",
    val accessToken: String = "",
    val refreshToken: String = "",
    val roleConfirmed: Boolean = true
)

data class EmergencyContact(
    val id: Long = 0L,
    val patientId: String,
    val name: String,
    val phone: String,
    val relationship: String = "Family",
    val priority: Int = 1
)

data class ExtractedMedication(
    val medicineName: String,
    val dose: String,
    val timing: String,
    val frequency: String,
    val durationDays: Int = 7,
    val specialInstructions: String = "",
    val callLanguage: String = "en"
)

data class MedicationScheduleItem(
    val id: Long = 0L,
    val patientId: String,
    val medicineName: String,
    val dose: String,
    val timing: String,
    val frequency: String = "Daily",
    val durationDays: Int = 7,
    val specialInstructions: String = "",
    val callLanguage: AppLanguage = AppLanguage.EN,
    val isActive: Boolean = true
)

data class RecoveryPlan(
    val id: Long = 0L,
    val patientId: String,
    val fileName: String = "",
    val storageUrl: String = "",
    val doctorName: String = "",
    val hospitalName: String = "",
    val dischargeDate: String = "",
    val followUpDate: String = "",
    val warningSigns: List<String> = emptyList(),
    val medications: List<ExtractedMedication> = emptyList(),
    val verified: Boolean = false,
    val createdAt: String = ""
)

data class MedicationReminder(
    val id: Long = 0L,
    val medicationId: Long = 0L,
    val patientId: String,
    val medicineName: String,
    val dose: String,
    val specialInstructions: String = "",
    val callLanguage: String = "en",
    val scheduledTimeMillis: Long,
    val windowEndMillis: Long,
    val status: String = "pending", // pending, calling, completed, missed, snoozed
    val retryCount: Int = 0,
    val maxRetries: Int = 3,
    val patientResponse: String? = null
)

data class MedicationCallLog(
    val id: Long = 0L,
    val reminderId: Long,
    val patientId: String,
    val medicineName: String,
    val callStatus: String, // initiated, ringing, answered, completed, unanswered, failed
    val patientResponse: String? = null,
    val durationSeconds: Int = 0,
    val timestampMillis: Long = System.currentTimeMillis()
)

data class EmergencyCallLog(
    val id: Long = 0L,
    val emergencyEventId: Long,
    val contactId: Long = 0L,
    val contactName: String,
    val contactPhone: String,
    val callStatus: String = "ringing", // initiated, ringing, answered, unanswered, failed
    val answered: Boolean = false
)

data class EmergencyEvent(
    val id: Long = 0L,
    val patientId: String,
    val patientName: String = "",
    val status: String = "active", // active, acknowledged, resolved
    val latitude: Double? = null,
    val longitude: Double? = null,
    val triggeredAtMillis: Long = System.currentTimeMillis(),
    val resolutionNotes: String? = null,
    val callLogs: List<EmergencyCallLog> = emptyList()
)

data class AppNotification(
    val id: Long = 0L,
    val userId: String,
    val type: String, // medication_missed, medication_problem, emergency_sos, emergency_unanswered, consent_request
    val title: String,
    val message: String,
    val relatedEventId: Long? = null,
    val isRead: Boolean = false,
    val createdAtMillis: Long = System.currentTimeMillis()
)

data class CaregiverPatientLink(
    val relationshipId: Long = 0L,
    val patientId: String,
    val patientName: String,
    val patientEmail: String,
    val patientPhone: String = "",
    val bloodGroup: String = "N/A",
    val allergies: String = "None",
    val caregiverId: String = "",
    val caregiverName: String = "",
    val caregiverEmail: String = "",
    val relationship: String = "Family Caregiver",
    val status: String = "pending", // pending, active, revoked
    val consentGranted: Boolean = false,
    val preferredLanguage: AppLanguage = AppLanguage.EN
)

data class AdherenceSummary(
    val total: Int = 0,
    val taken: Int = 0,
    val pending: Int = 0,
    val snoozed: Int = 0,
    val missed: Int = 0
) {
    val adherencePercent: Int
        get() = if (total > 0) ((taken * 100f) / total).toInt() else 0
}
