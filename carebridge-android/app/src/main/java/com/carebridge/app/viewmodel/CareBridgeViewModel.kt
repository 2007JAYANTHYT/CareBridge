package com.carebridge.app.viewmodel

import android.Manifest
import android.app.Application
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.content.ContextCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.carebridge.app.data.CareBridgeRepository
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.*
import com.carebridge.app.voice.VoiceAssistantManager
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class MainTab { DASHBOARD, RECOVERY, EMERGENCY, CAREGIVER }

data class ActiveCallUiState(
    val reminder: MedicationReminder,
    val isAnswered: Boolean = false,
    val elapsedSeconds: Int = 0,
    val scriptText: String = "",
    val voiceStatus: String = ""
)

data class CareBridgeUiState(
    val user: UserProfile? = null,
    val language: AppLanguage = AppLanguage.EN,
    val isCloudMode: Boolean = false,
    val isLoading: Boolean = false,
    val activeTab: MainTab = MainTab.DASHBOARD,
    val reminders: List<MedicationReminder> = emptyList(),
    val callLogs: List<MedicationCallLog> = emptyList(),
    val contacts: List<EmergencyContact> = emptyList(),
    val latestPlan: RecoveryPlan? = null,
    val emergencyEvents: List<EmergencyEvent> = emptyList(),
    val notifications: List<AppNotification> = emptyList(),
    val linkedCaregivers: List<CaregiverPatientLink> = emptyList(),
    val caregiverPatients: List<CaregiverPatientLink> = emptyList(),
    val selectedCaregiverPatient: CaregiverPatientLink? = null,
    val selectedPatientReminders: List<MedicationReminder> = emptyList(),
    val selectedPatientEmergencies: List<EmergencyEvent> = emptyList(),
    val activeCall: ActiveCallUiState? = null,
    val sosCountdown: Int? = null,
    val statusMessage: String? = null,
    val errorMessage: String? = null
)

class CareBridgeViewModel(application: Application) : AndroidViewModel(application) {

    private val repo = CareBridgeRepository(application)
    val voiceManager = VoiceAssistantManager(application)

    private val _uiState = MutableStateFlow(
        CareBridgeUiState(isCloudMode = repo.isCloudMode)
    )
    val uiState: StateFlow<CareBridgeUiState> = _uiState.asStateFlow()

    private var callTimerRunning = false
    private var sosCancelled = false

    fun clearBanner() {
        _uiState.update { it.copy(statusMessage = null, errorMessage = null) }
    }

    fun selectTab(tab: MainTab) {
        _uiState.update { it.copy(activeTab = tab) }
    }

    fun setLanguage(lang: AppLanguage) {
        _uiState.update { it.copy(language = lang) }
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.updateLanguage(user, lang) }
        }
    }

    fun login(email: String, password: String) {
        if (email.isBlank() || password.isBlank()) {
            _uiState.update { it.copy(errorMessage = "Please enter email and password") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            runCatching { repo.login(email, password) }
                .onSuccess { user ->
                    val defaultTab = if (user.role == UserRole.CAREGIVER) MainTab.CAREGIVER else MainTab.DASHBOARD
                    _uiState.update {
                        it.copy(
                            user = user,
                            language = user.preferredLanguage,
                            activeTab = defaultTab,
                            isLoading = false,
                            statusMessage = "Welcome, ${user.name}"
                        )
                    }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Login failed") }
                }
        }
    }

    fun register(email: String, password: String, name: String, phone: String, role: UserRole, lang: AppLanguage) {
        if (name.isBlank() || email.isBlank() || password.length < 6) {
            _uiState.update { it.copy(errorMessage = "Fill all fields (password min 6 chars)") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            runCatching { repo.register(email, password, name, phone, role, lang) }
                .onSuccess { user ->
                    val defaultTab = if (user.role == UserRole.CAREGIVER) MainTab.CAREGIVER else MainTab.DASHBOARD
                    _uiState.update {
                        it.copy(
                            user = user,
                            language = lang,
                            activeTab = defaultTab,
                            isLoading = false,
                            statusMessage = "Account created for ${user.name}"
                        )
                    }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Registration failed") }
                }
        }
    }

    fun logout() {
        endCallCleanup()
        _uiState.value = CareBridgeUiState(isCloudMode = repo.isCloudMode)
    }

    fun refreshAll() {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            if (user.role == UserRole.PATIENT) {
                val reminders = runCatching { repo.getReminders(user) }.getOrDefault(emptyList())
                val calls = runCatching { repo.getCallLogs(user) }.getOrDefault(emptyList())
                val contacts = runCatching { repo.getEmergencyContacts(user) }.getOrDefault(emptyList())
                val plan = runCatching { repo.getLatestRecoveryPlan(user) }.getOrNull()
                val emergencies = runCatching { repo.getEmergencyEvents(user) }.getOrDefault(emptyList())
                val notifications = runCatching { repo.getNotifications(user) }.getOrDefault(emptyList())
                val caregivers = runCatching { repo.getCaregiversForPatient(user) }.getOrDefault(emptyList())

                _uiState.update {
                    it.copy(
                        reminders = reminders,
                        callLogs = calls,
                        contacts = contacts,
                        latestPlan = plan,
                        emergencyEvents = emergencies,
                        notifications = notifications,
                        linkedCaregivers = caregivers
                    )
                }
            } else {
                val patients = runCatching { repo.getPatientsForCaregiver(user) }.getOrDefault(emptyList())
                val notifications = runCatching { repo.getNotifications(user) }.getOrDefault(emptyList())
                val currentSel = _uiState.value.selectedCaregiverPatient?.let { prev ->
                    patients.firstOrNull { it.patientId == prev.patientId }
                } ?: patients.firstOrNull()

                _uiState.update {
                    it.copy(
                        caregiverPatients = patients,
                        selectedCaregiverPatient = currentSel,
                        notifications = notifications
                    )
                }
                currentSel?.let { loadCaregiverPatientDetail(it) }
            }
        }
    }

    fun selectCaregiverPatient(link: CaregiverPatientLink) {
        _uiState.update { it.copy(selectedCaregiverPatient = link) }
        viewModelScope.launch { loadCaregiverPatientDetail(link) }
    }

    private suspend fun loadCaregiverPatientDetail(link: CaregiverPatientLink) {
        val user = _uiState.value.user ?: return
        if (!link.consentGranted) {
            _uiState.update { it.copy(selectedPatientReminders = emptyList(), selectedPatientEmergencies = emptyList()) }
            return
        }
        val meds = runCatching { repo.getReminders(user, link.patientId) }.getOrDefault(emptyList())
        val emergencies = runCatching { repo.getEmergencyEvents(user, link.patientId) }.getOrDefault(emptyList())
        _uiState.update {
            it.copy(selectedPatientReminders = meds, selectedPatientEmergencies = emergencies)
        }
    }

    fun addEmergencyContact(name: String, phone: String, relationship: String, priority: Int) {
        val user = _uiState.value.user ?: return
        if (name.isBlank() || phone.isBlank()) {
            _uiState.update { it.copy(errorMessage = "Contact name and phone are required") }
            return
        }
        viewModelScope.launch {
            runCatching { repo.addEmergencyContact(user, name.trim(), phone.trim(), relationship.trim(), priority) }
                .onSuccess {
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = "Emergency contact added") }
                }
                .onFailure { e -> _uiState.update { it.copy(errorMessage = e.message) } }
        }
    }

    fun deleteEmergencyContact(contactId: Long) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.deleteEmergencyContact(user, contactId) }
                .onSuccess { refreshAll() }
        }
    }

    fun uploadRecoveryDocument(uri: Uri?) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true) }
            val ctx = getApplication<Application>()
            var fileName = "demo_discharge_summary.pdf"
            var mimeType = "application/pdf"
            var bytes: ByteArray? = null

            if (uri != null) {
                runCatching {
                    mimeType = ctx.contentResolver.getType(uri) ?: "application/pdf"
                    fileName = uri.lastPathSegment ?: "prescription_upload"
                    bytes = ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                }
            }

            runCatching { repo.uploadAndExtractRecoveryPlan(user, fileName, bytes, mimeType) }
                .onSuccess { plan ->
                    _uiState.update {
                        it.copy(
                            latestPlan = plan,
                            isLoading = false,
                            activeTab = MainTab.RECOVERY,
                            statusMessage = "Instructions extracted. Please review & verify."
                        )
                    }
                }
                .onFailure { e ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = e.message) }
                }
        }
    }

    fun verifyRecoveryPlan(plan: RecoveryPlan) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true) }
            runCatching { repo.verifyRecoveryPlan(user, plan) }
                .onSuccess {
                    refreshAll()
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            statusMessage = "Recovery plan verified & medication reminders scheduled!"
                        )
                    }
                }
                .onFailure { e ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = e.message) }
                }
        }
    }

    fun respondToMedication(reminder: MedicationReminder, response: String) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.handleMedicationResponse(user, reminder, response) }
                .onSuccess { msg ->
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = msg) }
                }
                .onFailure { e -> _uiState.update { it.copy(errorMessage = e.message) } }
        }
    }

    // ── In-App AI Voice Call Controls ────────────────────────────────────

    fun startInAppCall(reminder: MedicationReminder? = null) {
        val user = _uiState.value.user ?: return
        val target = reminder
            ?: _uiState.value.reminders.firstOrNull { it.status == "pending" || it.status == "snoozed" }
            ?: _uiState.value.reminders.firstOrNull()
            ?: MedicationReminder(
                id = 1L,
                medicationId = 1L,
                patientId = user.id,
                medicineName = "Amoxicillin 500mg",
                dose = "1 tablet",
                specialInstructions = "Take after food",
                scheduledTimeMillis = System.currentTimeMillis(),
                windowEndMillis = System.currentTimeMillis() + 7200000L
            )

        val script = Strings.buildMedicationSpeechScript(
            lang = _uiState.value.language,
            patientName = user.name,
            medicineName = target.medicineName,
            dose = target.dose,
            instructions = target.specialInstructions
        )

        _uiState.update {
            it.copy(
                activeCall = ActiveCallUiState(
                    reminder = target,
                    isAnswered = false,
                    elapsedSeconds = 0,
                    scriptText = script
                )
            )
        }
        voiceManager.startRingtone()
    }

    fun answerInAppCall() {
        val call = _uiState.value.activeCall ?: return
        voiceManager.stopRingtone()
        _uiState.update { it.copy(activeCall = call.copy(isAnswered = true)) }
        voiceManager.speak(call.scriptText, _uiState.value.language)

        if (!callTimerRunning) {
            callTimerRunning = true
            viewModelScope.launch {
                while (callTimerRunning && _uiState.value.activeCall != null) {
                    delay(1000)
                    _uiState.update { s ->
                        s.activeCall?.let { ac -> s.copy(activeCall = ac.copy(elapsedSeconds = ac.elapsedSeconds + 1)) } ?: s
                    }
                }
            }
        }
    }

    fun replayCallAudio() {
        val call = _uiState.value.activeCall ?: return
        voiceManager.speak(call.scriptText, _uiState.value.language)
    }

    fun listenVoiceReply() {
        val lang = _uiState.value.language
        voiceManager.startListening(
            language = lang,
            onStatus = { status ->
                _uiState.update { s ->
                    s.activeCall?.let { ac -> s.copy(activeCall = ac.copy(voiceStatus = status)) } ?: s
                }
            },
            onMappedResponse = { mapped ->
                submitInAppCallResponse(mapped)
            }
        )
    }

    fun submitInAppCallResponse(response: String) {
        val user = _uiState.value.user ?: return
        val call = _uiState.value.activeCall ?: return
        val lang = _uiState.value.language
        val duration = call.elapsedSeconds
        endCallCleanup()

        val confirmSpeech = Strings.buildConfirmationSpeech(lang, response)
        voiceManager.speak(confirmSpeech, lang)

        viewModelScope.launch {
            runCatching { repo.handleMedicationResponse(user, call.reminder, response, duration) }
                .onSuccess { msg ->
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = msg) }
                }
                .onFailure { e -> _uiState.update { it.copy(errorMessage = e.message) } }
        }
    }

    fun dismissCallUnanswered() {
        val user = _uiState.value.user ?: return
        val call = _uiState.value.activeCall ?: return
        endCallCleanup()

        viewModelScope.launch {
            runCatching { repo.recordUnansweredCall(user, call.reminder) }
                .onSuccess { msg ->
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = msg) }
                }
        }
    }

    private fun endCallCleanup() {
        callTimerRunning = false
        voiceManager.stopRingtone()
        voiceManager.stopListening()
        _uiState.update { it.copy(activeCall = null) }
    }

    // ── Emergency SOS Workflow ──────────────────────────────────────────

    fun startSosCountdown() {
        if (_uiState.value.sosCountdown != null) return
        sosCancelled = false
        vibrateBriefly()

        viewModelScope.launch {
            for (sec in 3 downTo 1) {
                if (sosCancelled) return@launch
                _uiState.update { it.copy(sosCountdown = sec) }
                delay(1000)
            }
            if (!sosCancelled) {
                _uiState.update { it.copy(sosCountdown = null) }
                dispatchEmergencySos()
            }
        }
    }

    fun cancelSosCountdown() {
        sosCancelled = true
        _uiState.update { it.copy(sosCountdown = null, statusMessage = "Emergency SOS cancelled") }
    }

    private fun dispatchEmergencySos() {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true) }
            val loc = getLastKnownLocation(getApplication())
            runCatching { repo.triggerEmergencySos(user, loc?.latitude, loc?.longitude) }
                .onSuccess { event ->
                    refreshAll()
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            activeTab = MainTab.EMERGENCY,
                            statusMessage = "SOS Activated! Calling ${event.callLogs.size} contact(s) & alerted caregiver."
                        )
                    }
                    voiceManager.speak(
                        "Emergency SOS activated. Calling your emergency contacts and notifying your caregiver.",
                        AppLanguage.EN
                    )
                }
                .onFailure { e ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = e.message) }
                }
        }
    }

    fun simulateEmergencyContactOutcome(event: EmergencyEvent, callLog: EmergencyCallLog, answered: Boolean) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.respondEmergencyContactCall(user, event, callLog, answered) }
                .onSuccess {
                    refreshAll()
                    _uiState.update {
                        it.copy(
                            statusMessage = if (answered) {
                                "${callLog.contactName} answered emergency call."
                            } else {
                                "${callLog.contactName} did not answer — Caregiver alerted immediately!"
                            }
                        )
                    }
                }
        }
    }

    fun acknowledgeEmergency(eventId: Long) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.updateEmergencyEventStatus(user, eventId, "acknowledged") }
                .onSuccess {
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = "Emergency acknowledged") }
                }
        }
    }

    fun resolveEmergency(eventId: Long, notes: String) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.updateEmergencyEventStatus(user, eventId, "resolved", notes) }
                .onSuccess {
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = "Emergency resolved") }
                }
        }
    }

    // ── Consent & Alerts ────────────────────────────────────────────────

    fun grantOrRevokeCaregiverConsent(caregiverEmail: String, granted: Boolean) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.setCaregiverConsentByEmail(user, caregiverEmail, granted) }
                .onSuccess {
                    refreshAll()
                    _uiState.update {
                        it.copy(statusMessage = if (granted) "Caregiver consent granted" else "Caregiver consent revoked")
                    }
                }
                .onFailure { e -> _uiState.update { it.copy(errorMessage = e.message) } }
        }
    }

    fun linkPatientByEmail(patientEmail: String) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.linkPatientByEmail(user, patientEmail) }
                .onSuccess {
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = "Link request sent. Waiting for patient consent.") }
                }
                .onFailure { e -> _uiState.update { it.copy(errorMessage = e.message) } }
        }
    }

    fun markNotificationRead(notificationId: Long) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.markNotificationRead(user, notificationId) }
                .onSuccess { refreshAll() }
        }
    }

    private fun getLastKnownLocation(ctx: Context): Location? {
        val fine = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!fine && !coarse) return null

        val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        return runCatching {
            lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)
                ?: lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)
        }.getOrNull()
    }

    private fun vibrateBriefly() {
        val ctx = getApplication<Application>()
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator?.vibrate(VibrationEffect.createOneShot(250, VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                @Suppress("DEPRECATION")
                val v = ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                v?.vibrate(VibrationEffect.createOneShot(250, VibrationEffect.DEFAULT_AMPLITUDE))
            }
        }
    }

    override fun onCleared() {
        super.onCleared()
        voiceManager.release()
    }
}
