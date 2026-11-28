package com.carebridge.app

import android.Manifest
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.UserRole
import com.carebridge.app.ui.components.InAppCallDialog
import com.carebridge.app.ui.components.LanguageSelectorChip
import com.carebridge.app.ui.screens.*
import com.carebridge.app.ui.theme.*
import com.carebridge.app.viewmodel.CareBridgeViewModel
import com.carebridge.app.viewmodel.MainTab

class MainActivity : ComponentActivity() {

    private val viewModel: CareBridgeViewModel by viewModels()

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { /* Permissions are checked gracefully at point of use */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val permissionsToRequest = buildList {
            add(Manifest.permission.ACCESS_FINE_LOCATION)
            add(Manifest.permission.ACCESS_COARSE_LOCATION)
            add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }.toTypedArray()
        permissionLauncher.launch(permissionsToRequest)

        setContent {
            CareBridgeTheme {
                val uiState by viewModel.uiState.collectAsState()
                val snackbarHostState = remember { SnackbarHostState() }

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
                                onLogin = viewModel::login,
                                onRegister = viewModel::register
                            )
                        }
                    }
                } else {
                    val user = uiState.user!!
                    val s = Strings.forLang(uiState.language)

                    Scaffold(
                        snackbarHost = { SnackbarHost(snackbarHostState) },
                        topBar = {
                            @OptIn(ExperimentalMaterial3Api::class)
                            TopAppBar(
                                title = {
                                    Text(
                                        text = s.appTitle,
                                        fontWeight = FontWeight.ExtraBold,
                                        color = MedicalBlue
                                    )
                                },
                                actions = {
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
                                    onAddContact = viewModel::addEmergencyContact,
                                    onDeleteContact = viewModel::deleteEmergencyContact,
                                    onGrantConsent = viewModel::grantOrRevokeCaregiverConsent,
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
                                    onAcknowledgeEmergency = viewModel::acknowledgeEmergency,
                                    onResolveEmergency = viewModel::resolveEmergency,
                                    onMarkNotificationRead = viewModel::markNotificationRead
                                )
                            }
                        }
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
