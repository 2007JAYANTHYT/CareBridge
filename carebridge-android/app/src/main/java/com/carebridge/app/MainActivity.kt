package com.carebridge.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.core.content.ContextCompat
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.scaleIn
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.carebridge.app.data.OAUTH_REDIRECT_URI
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.AppLanguage
import com.carebridge.app.model.UserProfile
import com.carebridge.app.model.UserRole
import com.carebridge.app.ui.components.InAppCallDialog
import com.carebridge.app.ui.components.LanguageSelectorChip
import com.carebridge.app.ui.screens.*
import com.carebridge.app.ui.theme.*
import com.carebridge.app.viewmodel.CareBridgeViewModel
import com.carebridge.app.viewmodel.MainTab
import com.carebridge.app.voice.ReminderAlarmScheduler

class MainActivity : ComponentActivity() {

    private val viewModel: CareBridgeViewModel by viewModels()

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { /* Permissions are checked gracefully at point of use */ }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleAuthIntent(intent)
    }

    private fun handleAuthIntent(intent: Intent?) {
        val remId = intent?.getLongExtra(ReminderAlarmScheduler.EXTRA_REMINDER_ID, -1L) ?: -1L
        if (remId > 0L) {
            intent?.removeExtra(ReminderAlarmScheduler.EXTRA_REMINDER_ID)
            viewModel.triggerReminderFromNotification(remId)
        }
        val uriString = intent?.data?.toString() ?: return
        if (uriString.startsWith(OAUTH_REDIRECT_URI)) {
            intent.data = null
            viewModel.handleOAuthCallback(uriString)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        handleAuthIntent(intent)

        val permissionsToRequest = buildList {
            add(Manifest.permission.ACCESS_FINE_LOCATION)
            add(Manifest.permission.ACCESS_COARSE_LOCATION)
            add(Manifest.permission.RECORD_AUDIO)
            add(Manifest.permission.CALL_PHONE)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }.toTypedArray()
        permissionLauncher.launch(permissionsToRequest)

        setContent {
            val uiState by viewModel.uiState.collectAsState()
            CareBridgeTheme(darkTheme = uiState.darkMode) {
                val snackbarHostState = remember { SnackbarHostState() }

                LaunchedEffect(uiState.googleAuthUrlEvent) {
                    val authUrl = uiState.googleAuthUrlEvent ?: return@LaunchedEffect
                    viewModel.consumeGoogleAuthUrl()
                    runCatching {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(authUrl)))
                    }.onFailure {
                        snackbarHostState.showSnackbar("No browser app found to open Google Sign-In")
                    }
                }

                LaunchedEffect(uiState.emergencyDialNumberEvent) {
                    val rawNumber = uiState.emergencyDialNumberEvent ?: return@LaunchedEffect
                    viewModel.consumeEmergencyDialNumber()
                    val dialNumber = rawNumber.replace(Regex("[^\\d+]"), "").ifBlank { "112" }
                    val hasCallPerm = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.CALL_PHONE
                    ) == PackageManager.PERMISSION_GRANTED
                    val callIntent = Intent(
                        if (hasCallPerm) Intent.ACTION_CALL else Intent.ACTION_DIAL,
                        Uri.parse("tel:$dialNumber")
                    )
                    runCatching {
                        startActivity(callIntent)
                    }.onFailure {
                        runCatching {
                            startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$dialNumber")))
                        }
                    }
                }

                LaunchedEffect(uiState.statusMessage, uiState.errorMessage) {
                    val msg = uiState.errorMessage ?: uiState.statusMessage
                    if (msg != null) {
                        snackbarHostState.showSnackbar(msg)
                        viewModel.clearBanner()
                    }
                }

                if (uiState.user == null) {
                    Scaffold(snackbarHost = { SnackbarHost(snackbarHostState) }) { padding ->
                        Box(modifier = Modifier.padding(padding)) {
                            AuthScreen(
                                uiState = uiState,
                                onLanguageChange = viewModel::setLanguage,
                                onToggleDarkMode = viewModel::toggleDarkMode,
                                onLogin = viewModel::login,
                                onRegister = viewModel::register,
                                onSendEmailOtp = viewModel::sendEmailOtp,
                                onVerifyEmailOtp = viewModel::verifyEmailOtp,
                                onResetOtp = viewModel::clearOtpPrompt,
                                onGoogleSignIn = viewModel::startGoogleSignIn
                            )
                        }
                    }
                } else {
                    val user = uiState.user!!
                    val s = Strings.forLang(uiState.language)
                    var showProfileDialog by remember { mutableStateOf(false) }

                    Scaffold(
                        snackbarHost = { SnackbarHost(snackbarHostState) },
                        topBar = {
                            @OptIn(ExperimentalMaterial3Api::class)
                            TopAppBar(
                                title = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Image(
                                            painter = painterResource(R.drawable.ic_medivox_logo),
                                            contentDescription = "MediVox Logo",
                                            modifier = Modifier
                                                .size(30.dp)
                                                .clip(RoundedCornerShape(8.dp))
                                        )
                                        Spacer(modifier = Modifier.width(8.dp))
                                        Text(
                                            text = s.appTitle,
                                            fontWeight = FontWeight.ExtraBold,
                                            color = MedicalBlue
                                        )
                                    }
                                },
                                actions = {
                                    IconButton(onClick = { showProfileDialog = true }) {
                                        Icon(
                                            imageVector = Icons.Default.AccountCircle,
                                            contentDescription = "Profile & Name"
                                        )
                                    }
                                    IconButton(onClick = viewModel::toggleDarkMode) {
                                        Icon(
                                            imageVector = if (uiState.darkMode) Icons.Default.LightMode else Icons.Default.DarkMode,
                                            contentDescription = if (uiState.darkMode) "Normal Mode" else "Dark Mode"
                                        )
                                    }
                                    LanguageSelectorChip(uiState.language, viewModel::setLanguage)
                                    IconButton(onClick = viewModel::logout) {
                                        Icon(Icons.Default.Logout, contentDescription = s.logout)
                                    }
                                },
                                colors = TopAppBarDefaults.topAppBarColors(containerColor = CardWhite)
                            )
                        },
                        bottomBar = {
                            NavigationBar(containerColor = CardWhite) {
                                if (user.role == UserRole.PATIENT) {
                                    NavigationBarItem(
                                        selected = uiState.activeTab == MainTab.DASHBOARD,
                                        onClick = { viewModel.selectTab(MainTab.DASHBOARD) },
                                        icon = { Icon(Icons.Default.Home, contentDescription = null) },
                                        label = { Text(s.dashboard) }
                                    )
                                    NavigationBarItem(
                                        selected = uiState.activeTab == MainTab.RECOVERY,
                                        onClick = { viewModel.selectTab(MainTab.RECOVERY) },
                                        icon = { Icon(Icons.Default.Description, contentDescription = null) },
                                        label = { Text(s.recoveryPlan) }
                                    )
                                    NavigationBarItem(
                                        selected = uiState.activeTab == MainTab.EMERGENCY,
                                        onClick = { viewModel.selectTab(MainTab.EMERGENCY) },
                                        icon = { Icon(Icons.Default.Warning, contentDescription = null, tint = EmergencyRed) },
                                        label = { Text("SOS", color = EmergencyRed) }
                                    )
                                } else {
                                    NavigationBarItem(
                                        selected = uiState.activeTab == MainTab.CAREGIVER,
                                        onClick = { viewModel.selectTab(MainTab.CAREGIVER) },
                                        icon = { Icon(Icons.Default.SupervisorAccount, contentDescription = null) },
                                        label = { Text(s.caregiverTab) }
                                    )
                                }
                            }
                        }
                    ) { innerPadding ->
                        Box(modifier = Modifier.padding(innerPadding)) {
                            when (uiState.activeTab) {
                                MainTab.DASHBOARD -> PatientDashboardScreen(
                                    uiState = uiState,
                                    onTriggerAiCall = viewModel::startInAppCall,
                                    onRespondMed = viewModel::respondToMedication,
                                    onClearAllMedicines = { viewModel.clearAllMedicines() },
                                    onAddContact = viewModel::addEmergencyContact,
                                    onDeleteContact = viewModel::deleteEmergencyContact,
                                    onGrantConsent = viewModel::grantOrRevokeCaregiverConsent,
                                    onRegenerateCode = viewModel::regenerateConnectionCode,
                                    onTriggerSos = viewModel::startSosCountdown
                                )
                                MainTab.RECOVERY -> RecoveryPlanScreen(
                                    uiState = uiState,
                                    onUploadDocument = viewModel::uploadRecoveryDocument,
                                    onVerifyPlan = viewModel::verifyRecoveryPlan
                                )
                                MainTab.EMERGENCY -> EmergencyScreen(
                                    uiState = uiState,
                                    onTriggerSos = viewModel::startSosCountdown,
                                    onSimulateCallOutcome = viewModel::simulateEmergencyContactOutcome
                                )
                                MainTab.CAREGIVER -> CaregiverDashboardScreen(
                                    uiState = uiState,
                                    onSelectPatient = viewModel::selectCaregiverPatient,
                                    onLinkPatient = viewModel::linkPatientByEmail,
                                    onLinkPatientByCode = viewModel::linkPatientByCode,
                                    onAddTablet = viewModel::addMedicationForPatient,
                                    onUpdateMedCallLanguage = viewModel::updateMedicineCallLanguage,
                                    onRemoveMedicine = viewModel::removeMedicineFromSchedule,
                                    onClearPatientMedicines = { pid -> viewModel.clearAllMedicines(pid) },
                                    onClearAllPatientMedicines = viewModel::clearAllLinkedPatientMedicines,
                                    onUploadPatientRx = viewModel::uploadRecoveryDocumentForPatient,
                                    onVerifyPatientPlan = viewModel::verifyRecoveryPlan,
                                    onAcknowledgeEmergency = viewModel::acknowledgeEmergency,
                                    onResolveEmergency = viewModel::resolveEmergency,
                                    onMarkNotificationRead = viewModel::markNotificationRead
                                )
                            }
                        }
                    }

                    if (showProfileDialog) {
                        var editedName by remember(user.id, user.name) { mutableStateOf(user.name) }
                        AlertDialog(
                            onDismissRequest = { showProfileDialog = false },
                            title = { Text("My Profile") },
                            text = {
                                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    OutlinedTextField(
                                        value = editedName,
                                        onValueChange = { editedName = it },
                                        label = { Text("Full Name") },
                                        singleLine = true,
                                        modifier = Modifier.fillMaxWidth()
                                    )
                                    Text("Email: ${user.email}", fontSize = 13.sp, color = TextSecondary)
                                    Text(
                                        "Role: ${if (user.role == UserRole.CAREGIVER) s.roleCaregiver else s.rolePatient}",
                                        fontSize = 13.sp,
                                        color = TextSecondary
                                    )
                                    if (user.role == UserRole.PATIENT) {
                                        Text(
                                            "Blood: ${user.bloodGroup} • Allergies: ${user.allergies}",
                                            fontSize = 13.sp,
                                            color = TextSecondary
                                        )
                                        if (user.connectionCode.isNotBlank()) {
                                            Text(
                                                "Guardian Connection Code: ${user.connectionCode}",
                                                fontSize = 13.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = MedicalBlue
                                            )
                                        }
                                    }
                                }
                            },
                            confirmButton = {
                                Button(
                                    onClick = {
                                        if (editedName.isNotBlank()) {
                                            viewModel.updateDisplayName(editedName.trim())
                                            showProfileDialog = false
                                        }
                                    }
                                ) {
                                    Text("Save Name")
                                }
                            },
                            dismissButton = {
                                TextButton(onClick = { showProfileDialog = false }) {
                                    Text("Cancel")
                                }
                            }
                        )
                    }
                }

                // In-App AI Voice Call Overlay
                uiState.activeCall?.let { call ->
                    InAppCallDialog(
                        callState = call,
                        language = uiState.language,
                        onAnswer = viewModel::answerInAppCall,
                        onReplayVoice = viewModel::replayCallAudio,
                        onSpeakReply = viewModel::listenVoiceReply,
                        onRespond = viewModel::submitInAppCallResponse,
                        onDismissUnanswered = viewModel::dismissCallUnanswered
                    )
                }

                // Animated Role Choice Pop-up after Google Login
                uiState.pendingGoogleUser?.let { pendingUser ->
                    GoogleRoleSelectionDialog(
                        user = pendingUser,
                        language = uiState.language,
                        isLoading = uiState.isLoading,
                        onSelectRole = viewModel::confirmGoogleRole,
                        onDismiss = viewModel::dismissPendingGoogleRole
                    )
                }

                // 3-Second Emergency SOS Countdown Overlay
                uiState.sosCountdown?.let { seconds ->
                    Dialog(onDismissRequest = viewModel::cancelSosCountdown) {
                        Surface(
                            shape = RoundedCornerShape(24.dp),
                            color = CardWhite,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(24.dp),
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                Text(
                                    text = "$seconds",
                                    fontSize = 64.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = EmergencyRed
                                )
                                Spacer(modifier = Modifier.height(8.dp))
                                Text(
                                    "Activating Emergency SOS...",
                                    style = MaterialTheme.typography.titleMedium
                                )
                                Spacer(modifier = Modifier.height(16.dp))
                                OutlinedButton(
                                    onClick = viewModel::cancelSosCountdown,
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text(Strings.forLang(uiState.language).cancelSos)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun GoogleRoleSelectionDialog(
    user: UserProfile,
    language: AppLanguage,
    isLoading: Boolean,
    onSelectRole: (UserRole) -> Unit,
    onDismiss: () -> Unit
) {
    val s = Strings.forLang(language)
    var visible by remember { mutableStateOf(false) }
    LaunchedEffect(user.id) { visible = true }

    val pulse = rememberInfiniteTransition(label = "rolePulse")
    val pulseScale by pulse.animateFloat(
        initialValue = 1f,
        targetValue = 1.09f,
        animationSpec = infiniteRepeatable(
            animation = tween(1100, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulseScale"
    )

    Dialog(
        onDismissRequest = { if (!isLoading) onDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        AnimatedVisibility(
            visible = visible,
            enter = fadeIn(tween(240)) + scaleIn(
                initialScale = 0.82f,
                animationSpec = spring(
                    dampingRatio = Spring.DampingRatioMediumBouncy,
                    stiffness = Spring.StiffnessMediumLow
                )
            )
        ) {
            Surface(
                shape = RoundedCornerShape(28.dp),
                color = CardWhite,
                tonalElevation = 8.dp,
                shadowElevation = 18.dp,
                modifier = Modifier
                    .padding(horizontal = 20.dp)
                    .fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Box(
                        modifier = Modifier
                            .size(66.dp)
                            .scale(pulseScale)
                            .clip(CircleShape)
                            .background(MedicalBlue.copy(alpha = 0.14f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Default.HealthAndSafety,
                            contentDescription = null,
                            tint = MedicalBlue,
                            modifier = Modifier.size(34.dp)
                        )
                    }

                    Spacer(modifier = Modifier.height(14.dp))
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = MedicalBlue.copy(alpha = 0.1f)
                    ) {
                        Text(
                            text = user.email.ifBlank { user.name },
                            color = MedicalBlue,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)
                        )
                    }

                    Spacer(modifier = Modifier.height(12.dp))
                    Text(
                        text = s.googleRoleTitle,
                        fontSize = 21.sp,
                        fontWeight = FontWeight.ExtraBold,
                        textAlign = TextAlign.Center,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = s.googleRoleSubtitle,
                        fontSize = 13.sp,
                        color = TextSecondary,
                        textAlign = TextAlign.Center
                    )

                    Spacer(modifier = Modifier.height(18.dp))
                    RoleOptionAnimatedCard(
                        title = s.rolePatient,
                        description = s.patientRoleDesc,
                        icon = Icons.Default.Medication,
                        accent = MedicalBlue,
                        enabled = !isLoading,
                        onClick = { onSelectRole(UserRole.PATIENT) }
                    )
                    Spacer(modifier = Modifier.height(12.dp))
                    RoleOptionAnimatedCard(
                        title = s.roleCaregiver,
                        description = s.guardianRoleDesc,
                        icon = Icons.Default.SupervisorAccount,
                        accent = MedicalGreen,
                        enabled = !isLoading,
                        onClick = { onSelectRole(UserRole.CAREGIVER) }
                    )

                    if (isLoading) {
                        Spacer(modifier = Modifier.height(16.dp))
                        CircularProgressIndicator(modifier = Modifier.size(26.dp), strokeWidth = 2.5.dp)
                    }
                }
            }
        }
    }
}

@Composable
private fun RoleOptionAnimatedCard(
    title: String,
    description: String,
    icon: ImageVector,
    accent: Color,
    enabled: Boolean,
    onClick: () -> Unit
) {
    var pressed by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (pressed) 0.96f else 1f,
        animationSpec = spring(dampingRatio = Spring.DampingRatioMediumBouncy),
        label = "cardScale"
    )
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = accent.copy(alpha = 0.08f),
        border = BorderStroke(1.5.dp, accent.copy(alpha = 0.45f)),
        modifier = Modifier
            .fillMaxWidth()
            .scale(scale)
            .clip(RoundedCornerShape(18.dp))
            .clickable(enabled = enabled) {
                pressed = true
                onClick()
            }
    ) {
        Row(
            modifier = Modifier.padding(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(46.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(accent.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(imageVector = icon, contentDescription = null, tint = accent, modifier = Modifier.size(26.dp))
            }
            Spacer(modifier = Modifier.width(14.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(title, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurface)
                Spacer(modifier = Modifier.height(2.dp))
                Text(description, fontSize = 12.sp, color = TextSecondary, lineHeight = 16.sp)
            }
            Icon(Icons.Default.ArrowForwardIos, contentDescription = null, tint = accent, modifier = Modifier.size(16.dp))
        }
    }
}
