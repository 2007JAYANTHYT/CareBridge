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
import com.carebridge.app.data.EmailConfirmationRequiredException
import com.carebridge.app.data.OAUTH_REDIRECT_URI
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.*
import com.carebridge.app.voice.ReminderAlarmScheduler
import com.carebridge.app.voice.VoiceAssistantManager
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class MainTab { DASHBOARD, RECOVERY, EMERGENCY, CAREGIVER }

data class ActiveCallUiState(
    val reminder: MedicationReminder,
    val callLanguage: AppLanguage = AppLanguage.EN,
    val isAnswered: Boolean = false,
    val isAiSpeaking: Boolean = false,
    val isVoiceListening: Boolean = false,
    val elapsedSeconds: Int = 0,
    val scriptText: String = "",
    val voiceStatus: String = ""
)

data class CaregiverPatientDetail(
    val link: CaregiverPatientLink,
    val schedule: List<MedicationScheduleItem> = emptyList(),
    val reminders: List<MedicationReminder> = emptyList(),
    val callLogs: List<MedicationCallLog> = emptyList(),
    val emergencies: List<EmergencyEvent> = emptyList(),
    val plan: RecoveryPlan? = null
)

data class CareBridgeUiState(
    val user: UserProfile? = null,
    val language: AppLanguage = AppLanguage.EN,
    val isCloudMode: Boolean = false,
    val isLoading: Boolean = false,
    val activeTab: MainTab = MainTab.DASHBOARD,
    val medicationSchedule: List<MedicationScheduleItem> = emptyList(),
    val reminders: List<MedicationReminder> = emptyList(),
    val callLogs: List<MedicationCallLog> = emptyList(),
    val contacts: List<EmergencyContact> = emptyList(),
    val latestPlan: RecoveryPlan? = null,
    val emergencyEvents: List<EmergencyEvent> = emptyList(),
    val notifications: List<AppNotification> = emptyList(),
    val linkedCaregivers: List<CaregiverPatientLink> = emptyList(),
    val caregiverPatients: List<CaregiverPatientLink> = emptyList(),
    val caregiverPatientDetails: Map<String, CaregiverPatientDetail> = emptyMap(),
    val selectedCaregiverPatient: CaregiverPatientLink? = null,
    val selectedPatientSchedule: List<MedicationScheduleItem> = emptyList(),
    val selectedPatientReminders: List<MedicationReminder> = emptyList(),
    val selectedPatientCallLogs: List<MedicationCallLog> = emptyList(),
    val selectedPatientEmergencies: List<EmergencyEvent> = emptyList(),
    val selectedPatientPlan: RecoveryPlan? = null,
    val activeCall: ActiveCallUiState? = null,
    val sosCountdown: Int? = null,
    val otpPendingEmail: String? = null,
    val pendingGoogleUser: UserProfile? = null,
    val googleAuthUrlEvent: String? = null,
    val emergencyDialNumberEvent: String? = null,
    val darkMode: Boolean = false,
    val statusMessage: String? = null,
    val errorMessage: String? = null
)

class CareBridgeViewModel(application: Application) : AndroidViewModel(application) {

    private val repo = CareBridgeRepository(application)
    val voiceManager = VoiceAssistantManager(application)
    private val themePrefs = application.getSharedPreferences("medivox_theme_prefs", android.content.Context.MODE_PRIVATE)

    private val _uiState = MutableStateFlow(
        CareBridgeUiState(
            isCloudMode = repo.isCloudMode,
            darkMode = themePrefs.getBoolean("dark_mode", false)
        )
    )
    val uiState: StateFlow<CareBridgeUiState> = _uiState.asStateFlow()

    private var callTimerRunning = false
    private var ringTimeoutJob: kotlinx.coroutines.Job? = null
    private var sosCancelled = false
    private var schedulerStarted = false
    private val autoTriggeredReminderIds = mutableSetOf<Long>()
    private val notifiedAlertIds = mutableSetOf<Long>()
    private var alertsSeeded = false

    init {
        val saved = repo.loadSavedSession()
        if (saved != null) {
            if (!saved.roleConfirmed) {
                _uiState.update {
                    it.copy(
                        pendingGoogleUser = saved,
                        language = saved.preferredLanguage
                    )
                }
            } else {
                val defaultTab = if (saved.role == UserRole.CAREGIVER) MainTab.CAREGIVER else MainTab.DASHBOARD
                _uiState.update {
                    it.copy(
                        user = saved,
                        language = saved.preferredLanguage,
                        activeTab = defaultTab
                    )
                }
                viewModelScope.launch {
                    val refreshed = repo.refreshSavedSessionIfNeeded(saved)
                    _uiState.update { it.copy(user = refreshed, language = refreshed.preferredLanguage) }
                    refreshAll()
                    startScheduledReminderMonitor()
                }
            }
        }
    }

    private fun dispatchAlertNotifications(alerts: List<AppNotification>) {
        val now = System.currentTimeMillis()
        alerts.forEach { n ->
            if (!n.isRead && n.id !in notifiedAlertIds) {
                val isRecent = (now - n.createdAtMillis) <= 5 * 60_000L
                if (alertsSeeded || isRecent) {
                    val isUrgent = n.type.startsWith("emergency") ||
                        n.type == "medication_missed" ||
                        n.type == "medication_problem"
                    ReminderAlarmScheduler.showAlertNotification(
                        context = getApplication(),
                        alertId = n.id,
                        title = n.title,
                        message = n.message,
                        urgent = isUrgent
                    )
                }
            }
            notifiedAlertIds.add(n.id)
        }
        alertsSeeded = true
    }

    private fun startScheduledReminderMonitor() {
        if (schedulerStarted) return
        schedulerStarted = true
        viewModelScope.launch {
            var tick = 0
            while (true) {
                val user = _uiState.value.user
                if (user != null && user.role == UserRole.PATIENT) {
                    if (tick % 5 == 0 && (tick > 0 || _uiState.value.reminders.isEmpty())) {
                        val prevReminders = _uiState.value.reminders
                        runCatching { repo.getReminders(user) }.onSuccess { latest ->
                            val latestIds = latest.map { it.id }.toSet()
                            val removed = prevReminders.filter { it.id !in latestIds }
                            if (removed.isNotEmpty()) {
                                ReminderAlarmScheduler.cancelUpcomingAlarms(getApplication(), removed)
                                removed.forEach { autoTriggeredReminderIds.remove(it.id) }
                                val currentCallId = _uiState.value.activeCall?.reminder?.id
                                if (currentCallId != null && removed.any { it.id == currentCallId }) {
                                    endCallCleanup()
                                }
                            }
                            _uiState.update { it.copy(reminders = latest) }
                            ReminderAlarmScheduler.scheduleUpcomingAlarms(getApplication(), latest)
                        }
                        runCatching { repo.getMedicationSchedule(user) }.onSuccess { sched ->
                            _uiState.update { it.copy(medicationSchedule = sched) }
                        }
                    }
                    if (_uiState.value.activeCall == null) {
                        val now = System.currentTimeMillis()
                        val due = _uiState.value.reminders.firstOrNull { rem ->
                            (rem.status == "pending" || rem.status == "snoozed") &&
                                rem.id !in autoTriggeredReminderIds &&
                                rem.scheduledTimeMillis <= now &&
                                rem.windowEndMillis >= now
                        }
                        if (due != null) {
                            autoTriggeredReminderIds.add(due.id)
                            startInAppCall(due)
                        }
                    }
                    tick += 1
                } else if (user != null && user.role == UserRole.CAREGIVER) {
                    if (tick % 10 == 0 && tick > 0) {
                        runCatching { repo.getNotifications(user) }.onSuccess { notifs ->
                            _uiState.update { it.copy(notifications = notifs) }
                            dispatchAlertNotifications(notifs)
                        }
                    }
                    tick += 1
                }
                delay(1000)
            }
        }
    }

    fun triggerReminderFromNotification(reminderId: Long) {
        viewModelScope.launch {
            val user = _uiState.value.user ?: repo.loadSavedSession() ?: return@launch
            val reminders = _uiState.value.reminders.ifEmpty {
                runCatching { repo.getReminders(user) }.getOrDefault(emptyList())
            }
            val match = reminders.firstOrNull { it.id == reminderId }
                ?: reminders.firstOrNull { it.status == "pending" || it.status == "snoozed" }
                ?: return@launch
            if (_uiState.value.activeCall == null) {
                autoTriggeredReminderIds.add(match.id)
                startInAppCall(match)
            }
        }
    }

    fun consumeEmergencyDialNumber() {
        _uiState.update { it.copy(emergencyDialNumberEvent = null) }
    }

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
                    startScheduledReminderMonitor()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Login failed") }
                }
        }
    }

    fun clearOtpPrompt() {
        _uiState.update { it.copy(otpPendingEmail = null) }
    }

    fun consumeGoogleAuthUrl() {
        _uiState.update { it.copy(googleAuthUrlEvent = null) }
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
                            otpPendingEmail = null,
                            isLoading = false,
                            statusMessage = "Account created for ${user.name}"
                        )
                    }
                    refreshAll()
                    startScheduledReminderMonitor()
                }
                .onFailure { err ->
                    if (err is EmailConfirmationRequiredException) {
                        _uiState.update {
                            it.copy(
                                isLoading = false,
                                otpPendingEmail = err.email,
                                statusMessage = err.message
                            )
                        }
                    } else {
                        _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Registration failed") }
                    }
                }
        }
    }

    fun sendEmailOtp(email: String, role: UserRole) {
        if (email.isBlank() || !email.contains("@")) {
            _uiState.update { it.copy(errorMessage = "Enter a valid email address") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            runCatching { repo.sendEmailOtp(email, role, _uiState.value.language) }
                .onSuccess { msg ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            otpPendingEmail = email.trim().lowercase(),
                            statusMessage = msg
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Failed to send email code") }
                }
        }
    }

    fun verifyEmailOtp(email: String, code: String, role: UserRole) {
        if (email.isBlank() || code.trim().length < 4) {
            _uiState.update { it.copy(errorMessage = "Enter your email and verification code") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            runCatching { repo.verifyEmailOtp(email, code, role, _uiState.value.language) }
                .onSuccess { user ->
                    val defaultTab = if (user.role == UserRole.CAREGIVER) MainTab.CAREGIVER else MainTab.DASHBOARD
                    _uiState.update {
                        it.copy(
                            user = user,
                            language = user.preferredLanguage,
                            activeTab = defaultTab,
                            otpPendingEmail = null,
                            isLoading = false,
                            statusMessage = "Signed in via Email (${user.name})"
                        )
                    }
                    refreshAll()
                    startScheduledReminderMonitor()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Invalid verification code") }
                }
        }
    }

    fun startGoogleSignIn(role: UserRole) {
        viewModelScope.launch {
            if (repo.isCloudMode && !repo.isGoogleProviderEnabled()) {
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        errorMessage = Strings.forLang(it.language).googleProviderDisabledMsg
                    )
                }
                return@launch
            }
            val url = repo.prepareGoogleSignInUrl(role, _uiState.value.language)
            if (url != null) {
                _uiState.update { it.copy(googleAuthUrlEvent = url, errorMessage = null) }
            } else {
                _uiState.update { it.copy(isLoading = true, errorMessage = null) }
                runCatching { repo.loginLocalGoogleDemo(role, _uiState.value.language) }
                    .onSuccess { user ->
                        _uiState.update {
                            it.copy(
                                pendingGoogleUser = user,
                                language = user.preferredLanguage,
                                isLoading = false
                            )
                        }
                    }
                    .onFailure { err ->
                        _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Google sign-in failed") }
                    }
            }
        }
    }

    fun handleOAuthCallback(callbackUri: String) {
        if (!callbackUri.startsWith(OAUTH_REDIRECT_URI)) return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            runCatching { repo.completeOAuthCallback(callbackUri) }
                .onSuccess { user ->
                    if (!user.roleConfirmed) {
                        _uiState.update {
                            it.copy(
                                pendingGoogleUser = user,
                                language = user.preferredLanguage,
                                otpPendingEmail = null,
                                isLoading = false
                            )
                        }
                    } else {
                        val s = Strings.forLang(user.preferredLanguage)
                        val roleLabel = if (user.role == UserRole.CAREGIVER) s.roleCaregiver else s.rolePatient
                        val defaultTab = if (user.role == UserRole.CAREGIVER) MainTab.CAREGIVER else MainTab.DASHBOARD
                        _uiState.update {
                            it.copy(
                                user = user,
                                pendingGoogleUser = null,
                                language = user.preferredLanguage,
                                activeTab = defaultTab,
                                otpPendingEmail = null,
                                isLoading = false,
                                statusMessage = "Signed in as $roleLabel (${user.name})"
                            )
                        }
                        refreshAll()
                        startScheduledReminderMonitor()
                    }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Google sign-in failed") }
                }
        }
    }

    fun confirmGoogleRole(selectedRole: UserRole) {
        val pendingUser = _uiState.value.pendingGoogleUser ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            runCatching { repo.updateUserRole(pendingUser, selectedRole) }
                .onSuccess { updatedUser ->
                    val s = Strings.forLang(updatedUser.preferredLanguage)
                    val roleLabel = if (updatedUser.role == UserRole.CAREGIVER) s.roleCaregiver else s.rolePatient
                    val defaultTab = if (updatedUser.role == UserRole.CAREGIVER) MainTab.CAREGIVER else MainTab.DASHBOARD
                    _uiState.update {
                        it.copy(
                            user = updatedUser,
                            pendingGoogleUser = null,
                            language = updatedUser.preferredLanguage,
                            activeTab = defaultTab,
                            isLoading = false,
                            statusMessage = "Signed in as $roleLabel (${updatedUser.name})"
                        )
                    }
                    refreshAll()
                    startScheduledReminderMonitor()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Could not save account role") }
                }
        }
    }

    fun dismissPendingGoogleRole() {
        repo.clearSavedSession()
        _uiState.update { it.copy(pendingGoogleUser = null, isLoading = false) }
    }

    fun logout() {
        endCallCleanup()
        repo.clearSavedSession()
        autoTriggeredReminderIds.clear()
        notifiedAlertIds.clear()
        alertsSeeded = false
        _uiState.value = CareBridgeUiState(isCloudMode = repo.isCloudMode)
    }

    fun updateDisplayName(newName: String) {
        val user = _uiState.value.user ?: return
        val clean = newName.trim()
        if (clean.isBlank()) {
            _uiState.update { it.copy(errorMessage = "Name cannot be empty") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            runCatching { repo.updateUserName(user, clean) }
                .onSuccess { updated ->
                    _uiState.update {
                        it.copy(
                            user = updated,
                            isLoading = false,
                            statusMessage = "Profile name updated to ${updated.name}"
                        )
                    }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = err.message ?: "Failed to update name"
                        )
                    }
                }
        }
    }

    fun refreshAll() {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            if (user.role == UserRole.PATIENT) {
                coroutineScope {
                    val scheduleDef = async { runCatching { repo.getMedicationSchedule(user) }.getOrDefault(emptyList()) }
                    val remindersDef = async { runCatching { repo.getReminders(user) }.getOrDefault(emptyList()) }
                    val callsDef = async { runCatching { repo.getCallLogs(user) }.getOrDefault(emptyList()) }
                    val contactsDef = async { runCatching { repo.getEmergencyContacts(user) }.getOrDefault(emptyList()) }
                    val planDef = async { runCatching { repo.getLatestRecoveryPlan(user) }.getOrNull() }
                    val emergenciesDef = async { runCatching { repo.getEmergencyEvents(user) }.getOrDefault(emptyList()) }
                    val notificationsDef = async { runCatching { repo.getNotifications(user) }.getOrDefault(emptyList()) }
                    val caregiversDef = async { runCatching { repo.getCaregiversForPatient(user) }.getOrDefault(emptyList()) }

                    val schedule = scheduleDef.await()
                    val reminders = remindersDef.await()
                    val calls = callsDef.await()
                    val contacts = contactsDef.await()
                    val plan = planDef.await()
                    val emergencies = emergenciesDef.await()
                    val notifications = notificationsDef.await()
                    val caregivers = caregiversDef.await()

                    ReminderAlarmScheduler.scheduleUpcomingAlarms(getApplication(), reminders)
                    dispatchAlertNotifications(notifications)

                    _uiState.update {
                        it.copy(
                            medicationSchedule = schedule,
                            reminders = reminders,
                            callLogs = calls,
                            contacts = contacts,
                            latestPlan = plan,
                            emergencyEvents = emergencies,
                            notifications = notifications,
                            linkedCaregivers = caregivers
                        )
                    }
                }
            } else {
                coroutineScope {
                    val patientsDef = async { runCatching { repo.getPatientsForCaregiver(user) }.getOrDefault(emptyList()) }
                    val notificationsDef = async { runCatching { repo.getNotifications(user) }.getOrDefault(emptyList()) }
                    val patients = patientsDef.await()
                    val notifications = notificationsDef.await()
                    dispatchAlertNotifications(notifications)
                    val currentSel = _uiState.value.selectedCaregiverPatient?.let { prev ->
                        patients.firstOrNull { it.patientId == prev.patientId }
                    } ?: patients.firstOrNull()

                    val detailsById = patients.map { link ->
                        link.patientId to async { fetchCaregiverPatientDetail(user, link) }
                    }.associate { (id, def) -> id to def.await() }

                    val selDetail = currentSel?.let { detailsById[it.patientId] }

                    _uiState.update {
                        it.copy(
                            caregiverPatients = patients,
                            caregiverPatientDetails = detailsById,
                            selectedCaregiverPatient = currentSel,
                            selectedPatientSchedule = selDetail?.schedule ?: emptyList(),
                            selectedPatientReminders = selDetail?.reminders ?: emptyList(),
                            selectedPatientCallLogs = selDetail?.callLogs ?: emptyList(),
                            selectedPatientEmergencies = selDetail?.emergencies ?: emptyList(),
                            selectedPatientPlan = selDetail?.plan,
                            notifications = notifications
                        )
                    }
                }
            }
        }
    }

    fun selectCaregiverPatient(link: CaregiverPatientLink) {
        val cached = _uiState.value.caregiverPatientDetails[link.patientId]
        _uiState.update {
            it.copy(
                selectedCaregiverPatient = link,
                selectedPatientSchedule = cached?.schedule ?: emptyList(),
                selectedPatientReminders = cached?.reminders ?: emptyList(),
                selectedPatientCallLogs = cached?.callLogs ?: emptyList(),
                selectedPatientEmergencies = cached?.emergencies ?: emptyList(),
                selectedPatientPlan = cached?.plan
            )
        }
        viewModelScope.launch { loadCaregiverPatientDetail(link) }
    }

    private suspend fun fetchCaregiverPatientDetail(
        user: UserProfile,
        link: CaregiverPatientLink
    ): CaregiverPatientDetail {
        if (!link.consentGranted) {
            return CaregiverPatientDetail(link = link)
        }
        return coroutineScope {
            val scheduleDef = async { runCatching { repo.getMedicationSchedule(user, link.patientId) }.getOrDefault(emptyList()) }
            val medsDef = async { runCatching { repo.getReminders(user, link.patientId) }.getOrDefault(emptyList()) }
            val callLogsDef = async { runCatching { repo.getCallLogs(user, link.patientId) }.getOrDefault(emptyList()) }
            val emergenciesDef = async { runCatching { repo.getEmergencyEvents(user, link.patientId) }.getOrDefault(emptyList()) }
            val planDef = async { runCatching { repo.getLatestRecoveryPlan(user, link.patientId) }.getOrNull() }
            CaregiverPatientDetail(
                link = link,
                schedule = scheduleDef.await(),
                reminders = medsDef.await(),
                callLogs = callLogsDef.await(),
                emergencies = emergenciesDef.await(),
                plan = planDef.await()
            )
        }
    }

    private suspend fun loadCaregiverPatientDetail(link: CaregiverPatientLink) {
        val user = _uiState.value.user ?: return
        val detail = fetchCaregiverPatientDetail(user, link)
        _uiState.update { state ->
            val updatedMap = state.caregiverPatientDetails.toMutableMap().apply {
                put(link.patientId, detail)
            }
            state.copy(
                caregiverPatientDetails = updatedMap,
                selectedPatientSchedule = if (state.selectedCaregiverPatient?.patientId == link.patientId) detail.schedule else state.selectedPatientSchedule,
                selectedPatientReminders = if (state.selectedCaregiverPatient?.patientId == link.patientId) detail.reminders else state.selectedPatientReminders,
                selectedPatientCallLogs = if (state.selectedCaregiverPatient?.patientId == link.patientId) detail.callLogs else state.selectedPatientCallLogs,
                selectedPatientEmergencies = if (state.selectedCaregiverPatient?.patientId == link.patientId) detail.emergencies else state.selectedPatientEmergencies,
                selectedPatientPlan = if (state.selectedCaregiverPatient?.patientId == link.patientId) detail.plan else state.selectedPatientPlan
            )
        }
    }

    fun updateMedicineCallLanguage(medicationId: Long, callLang: AppLanguage) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.updateMedicationCallLanguage(user, medicationId, callLang) }
                .onSuccess {
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = "AI call language set to ${callLang.nativeName}") }
                }
                .onFailure { e -> _uiState.update { it.copy(errorMessage = e.message) } }
        }
    }

    fun removeMedicineFromSchedule(medicationId: Long) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.removeMedicationSchedule(user, medicationId) }
                .onSuccess {
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = "Medicine removed from schedule") }
                }
                .onFailure { e -> _uiState.update { it.copy(errorMessage = e.message) } }
        }
    }

    fun clearAllMedicines(targetPatientId: String? = null) {
        val user = _uiState.value.user ?: return
        val patientId = targetPatientId ?: user.id
        viewModelScope.launch {
            val existingReminders = if (patientId == user.id) {
                _uiState.value.reminders
            } else {
                _uiState.value.caregiverPatientDetails[patientId]?.reminders ?: _uiState.value.selectedPatientReminders
            }
            ReminderAlarmScheduler.cancelUpcomingAlarms(getApplication(), existingReminders)
            existingReminders.forEach { autoTriggeredReminderIds.remove(it.id) }
            if (_uiState.value.activeCall?.reminder?.patientId == patientId) {
                endCallCleanup()
            }
            runCatching { repo.clearAllMedicationSchedules(user, patientId) }
                .onSuccess {
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = "All scheduled medicines cleared") }
                }
                .onFailure { e -> _uiState.update { it.copy(errorMessage = e.message) } }
        }
    }

    fun clearAllLinkedPatientMedicines() {
        val user = _uiState.value.user ?: return
        val consented = _uiState.value.caregiverPatients.filter { it.consentGranted }
        if (consented.isEmpty()) return
        viewModelScope.launch {
            runCatching {
                consented.forEach { link ->
                    val rems = _uiState.value.caregiverPatientDetails[link.patientId]?.reminders.orEmpty()
                    ReminderAlarmScheduler.cancelUpcomingAlarms(getApplication(), rems)
                    rems.forEach { autoTriggeredReminderIds.remove(it.id) }
                    repo.clearAllMedicationSchedules(user, link.patientId)
                }
            }.onSuccess {
                refreshAll()
                _uiState.update { it.copy(statusMessage = "Cleared medicines for all linked patients") }
            }.onFailure { e ->
                _uiState.update { it.copy(errorMessage = e.message) }
            }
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
        performUploadRecoveryDocument(uri, user.id, switchToRecoveryTab = true)
    }

    fun uploadRecoveryDocumentForPatient(uri: Uri?, patientId: String) {
        performUploadRecoveryDocument(uri, patientId, switchToRecoveryTab = false)
    }

    private fun performUploadRecoveryDocument(uri: Uri?, patientId: String, switchToRecoveryTab: Boolean) {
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

            runCatching { repo.uploadAndExtractRecoveryPlan(user, fileName, bytes, mimeType, patientId) }
                .onSuccess { plan ->
                    _uiState.update {
                        it.copy(
                            latestPlan = if (switchToRecoveryTab) plan else it.latestPlan,
                            selectedPatientPlan = if (!switchToRecoveryTab) plan else it.selectedPatientPlan,
                            isLoading = false,
                            activeTab = if (switchToRecoveryTab) MainTab.RECOVERY else it.activeTab,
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
        if (_uiState.value.activeCall != null) return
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
                callLanguage = _uiState.value.language.code,
                scheduledTimeMillis = System.currentTimeMillis(),
                windowEndMillis = System.currentTimeMillis() + 7200000L
            )

        val effectiveLang = target.callLanguage.takeIf { it.isNotBlank() }?.let { AppLanguage.from(it) }
            ?: _uiState.value.language

        val script = Strings.buildMedicationSpeechScript(
            lang = effectiveLang,
            patientName = user.name,
            medicineName = target.medicineName,
            dose = target.dose,
            instructions = target.specialInstructions
        )

        _uiState.update {
            it.copy(
                activeCall = ActiveCallUiState(
                    reminder = target,
                    callLanguage = effectiveLang,
                    isAnswered = false,
                    elapsedSeconds = 0,
                    scriptText = script
                )
            )
        }
        ReminderAlarmScheduler.showIncomingCallNotification(
            context = getApplication(),
            reminderId = target.id,
            medicineName = target.medicineName,
            dose = target.dose,
            silent = true
        )
        voiceManager.startRingtone()
        viewModelScope.launch {
            runCatching { repo.recordIncomingCallNotification(user, target) }
        }
        ringTimeoutJob?.cancel()
        ringTimeoutJob = viewModelScope.launch {
            delay(30_000L)
            if (_uiState.value.activeCall?.isAnswered == false) {
                dismissCallUnanswered()
            }
        }
    }

    fun answerInAppCall() {
        val call = _uiState.value.activeCall ?: return
        if (call.isAnswered) return
        ringTimeoutJob?.cancel()
        ReminderAlarmScheduler.cancelAllCallNotifications(getApplication())
        voiceManager.stopRingtone()
        _uiState.update {
            it.copy(
                activeCall = call.copy(
                    isAnswered = true,
                    isAiSpeaking = true,
                    isVoiceListening = false,
                    voiceStatus = "AI is speaking (${call.callLanguage.nativeName})..."
                )
            )
        }
        voiceManager.speak(call.scriptText, call.callLanguage) {
            if (_uiState.value.activeCall != null) {
                listenVoiceReply()
            }
        }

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
        _uiState.update { s ->
            s.activeCall?.let { ac ->
                s.copy(activeCall = ac.copy(isAiSpeaking = true, isVoiceListening = false, voiceStatus = "AI is speaking (${ac.callLanguage.nativeName})..."))
            } ?: s
        }
        voiceManager.speak(call.scriptText, call.callLanguage) {
            if (_uiState.value.activeCall != null) {
                listenVoiceReply()
            }
        }
    }

    fun listenVoiceReply() {
        val call = _uiState.value.activeCall ?: return
        val lang = call.callLanguage
        _uiState.update { s ->
            s.activeCall?.let { ac -> s.copy(activeCall = ac.copy(isAiSpeaking = false, isVoiceListening = true, voiceStatus = "Listening (${lang.nativeName})...")) } ?: s
        }
        voiceManager.startListening(
            language = lang,
            onStatus = { status ->
                val stillListening = status.startsWith("Listening", ignoreCase = true) ||
                    status.startsWith("Hearing", ignoreCase = true) ||
                    status.startsWith("Preparing", ignoreCase = true)
                _uiState.update { s ->
                    s.activeCall?.let { ac ->
                        s.copy(activeCall = ac.copy(isAiSpeaking = false, isVoiceListening = stillListening, voiceStatus = status))
                    } ?: s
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
        val lang = call.callLanguage
        val duration = call.elapsedSeconds
        if (response == "remind_later") {
            autoTriggeredReminderIds.remove(call.reminder.id)
        }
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
        autoTriggeredReminderIds.remove(call.reminder.id)
        endCallCleanup()

        viewModelScope.launch {
            runCatching { repo.recordUnansweredCall(user, call.reminder) }
                .onSuccess { msg ->
                    refreshAll()
                    _uiState.update { it.copy(statusMessage = msg) }
                }
        }
    }

    fun toggleDarkMode() {
        val next = !_uiState.value.darkMode
        themePrefs.edit().putBoolean("dark_mode", next).apply()
        _uiState.update { it.copy(darkMode = next) }
    }

    private fun endCallCleanup() {
        ringTimeoutJob?.cancel()
        ringTimeoutJob = null
        ReminderAlarmScheduler.cancelAllCallNotifications(getApplication())
        callTimerRunning = false
        voiceManager.stopRingtone()
        voiceManager.stopSpeaking()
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
                    val dialTarget = event.callLogs.firstOrNull { it.contactPhone.isNotBlank() }?.contactPhone
                        ?: _uiState.value.contacts.firstOrNull { it.phone.isNotBlank() }?.phone
                        ?: "112"
                    refreshAll()
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            activeTab = MainTab.EMERGENCY,
                            emergencyDialNumberEvent = dialTarget,
                            statusMessage = "SOS Activated! Placing emergency call to $dialTarget & alerted caregiver."
                        )
                    }
                    voiceManager.speak(
                        "Emergency SOS activated. Calling your emergency contact and notifying your caregiver.",
                        AppLanguage.EN
                    )
                }
                .onFailure { e ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            emergencyDialNumberEvent = _uiState.value.contacts.firstOrNull { c -> c.phone.isNotBlank() }?.phone ?: "112",
                            errorMessage = e.message ?: "Could not save SOS to cloud; placing direct emergency call."
                        )
                    }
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

    fun regenerateConnectionCode() {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            runCatching { repo.regenerateConnectionCode(user) }
                .onSuccess { newCode ->
                    _uiState.update {
                        it.copy(
                            user = it.user?.copy(connectionCode = newCode),
                            statusMessage = "New connection code generated: $newCode"
                        )
                    }
                }
                .onFailure { e -> _uiState.update { it.copy(errorMessage = e.message) } }
        }
    }

    fun linkPatientByCode(code: String, relationship: String = "Family Guardian") {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            runCatching { repo.linkPatientByCode(user, code, relationship) }
                .onSuccess { link ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            selectedCaregiverPatient = link,
                            statusMessage = "Connected to ${link.patientName}!"
                        )
                    }
                    refreshAll()
                }
                .onFailure { e ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = e.message ?: "Failed to connect") }
                }
        }
    }

    fun addMedicationForPatient(patientId: String, med: ExtractedMedication) {
        val user = _uiState.value.user ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            runCatching { repo.addMedicationForPatient(user, patientId, med) }
                .onSuccess {
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            statusMessage = "Added ${med.medicineName} (${med.dose})!"
                        )
                    }
                    refreshAll()
                }
                .onFailure { e ->
                    _uiState.update { it.copy(isLoading = false, errorMessage = e.message ?: "Could not add tablet") }
                }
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
