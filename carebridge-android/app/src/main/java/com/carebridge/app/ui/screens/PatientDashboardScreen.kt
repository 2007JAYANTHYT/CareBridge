package com.carebridge.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.MedicationReminder
import com.carebridge.app.ui.components.StatSummaryCard
import com.carebridge.app.ui.components.StatusPill
import com.carebridge.app.ui.components.statusColors
import com.carebridge.app.ui.theme.*
import com.carebridge.app.viewmodel.CareBridgeUiState
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun PatientDashboardScreen(
    uiState: CareBridgeUiState,
    onTriggerAiCall: (MedicationReminder?) -> Unit,
    onRespondMed: (MedicationReminder, String) -> Unit,
    onClearAllMedicines: () -> Unit,
    onAddContact: (String, String, String, Int) -> Unit,
    onDeleteContact: (Long) -> Unit,
    onGrantConsent: (String, Boolean) -> Unit,
    onRegenerateCode: () -> Unit,
    onTriggerSos: () -> Unit
) {
    val s = Strings.forLang(uiState.language)
    val user = uiState.user ?: return
    val context = androidx.compose.ui.platform.LocalContext.current
    var showAddContactDialog by remember { mutableStateOf(false) }
    var showClearMedsConfirm by remember { mutableStateOf(false) }
    var caregiverEmailInput by remember { mutableStateOf("") }
    var codeCopiedBanner by remember { mutableStateOf(false) }

    val total = uiState.reminders.size
    val taken = uiState.reminders.count { it.status == "completed" }
    val pending = uiState.reminders.count { it.status == "pending" || it.status == "snoozed" || it.status == "calling" }
    val missed = uiState.reminders.count { it.status == "missed" }

    if (showClearMedsConfirm) {
        AlertDialog(
            onDismissRequest = { showClearMedsConfirm = false },
            title = { Text("Clear All Medicines?") },
            text = { Text("This will remove all active medicines and cancel pending/snoozed dose reminders.") },
            confirmButton = {
                Button(
                    onClick = {
                        showClearMedsConfirm = false
                        onClearAllMedicines()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = EmergencyRed)
                ) {
                    Text("Clear All")
                }
            },
            dismissButton = {
                TextButton(onClick = { showClearMedsConfirm = false }) {
                    Text("Cancel")
                }
            }
        )
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceBackground),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // Welcome & Test AI Call Header
        item {
            ElevatedCard(
                shape = RoundedCornerShape(18.dp),
                colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("${s.welcome}, ${user.name}", style = MaterialTheme.typography.titleLarge)
                            Text(
                                "Blood: ${user.bloodGroup} • Allergies: ${user.allergies}",
                                style = MaterialTheme.typography.bodyMedium
                            )
                        }
                        Button(
                            onClick = { onTriggerAiCall(null) },
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Icon(Icons.Default.PhoneInTalk, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(s.testInAppCall, fontSize = 13.sp)
                        }
                    }

                    if (uiState.latestPlan != null && uiState.latestPlan.followUpDate.isNotBlank()) {
                        Spacer(modifier = Modifier.height(10.dp))
                        Surface(shape = RoundedCornerShape(10.dp), color = MedicalBlueLight) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(10.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(Icons.Default.Event, contentDescription = null, tint = MedicalBlue, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    "${s.followUpLabel}: ${uiState.latestPlan.followUpDate} (${uiState.latestPlan.doctorName})",
                                    color = MedicalBlue,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                    }
                }
            }
        }

        // 3 Spacious Summary Metrics
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                StatSummaryCard(s.todaysMeds, "$total", MedicalBlue, Modifier.weight(1f))
                StatSummaryCard(s.taken, "$taken", MedicalGreen, Modifier.weight(1f))
                StatSummaryCard(s.pending, "${pending + missed}", if (missed > 0) EmergencyRed else MedicalAmber, Modifier.weight(1f))
            }
        }

        // Today's Medications Section
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(s.todaysMeds, style = MaterialTheme.typography.titleMedium)
                if (uiState.medicationSchedule.isNotEmpty() || uiState.reminders.isNotEmpty()) {
                    TextButton(
                        onClick = { showClearMedsConfirm = true },
                        colors = ButtonDefaults.textButtonColors(contentColor = EmergencyRed)
                    ) {
                        Icon(Icons.Default.DeleteSweep, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Clear All", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }

        if (uiState.reminders.isEmpty()) {
            item {
                ElevatedCard(shape = RoundedCornerShape(14.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                    Text(
                        "No medications scheduled yet. Upload & verify a recovery plan from the Recovery tab.",
                        modifier = Modifier.padding(16.dp),
                        color = TextSecondary
                    )
                }
            }
        } else {
            items(uiState.reminders, key = { it.id }) { rem ->
                MedicationReminderCard(
                    reminder = rem,
                    language = uiState.language,
                    onTaken = { onRespondMed(rem, "taken") },
                    onAiCall = { onTriggerAiCall(rem) },
                    onSnooze = { onRespondMed(rem, "remind_later") },
                    onProblem = { onRespondMed(rem, "problem") }
                )
            }
        }

        // Prominent Emergency SOS Button
        item {
            Button(
                onClick = onTriggerSos,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(62.dp),
                shape = RoundedCornerShape(16.dp),
                colors = ButtonDefaults.buttonColors(containerColor = EmergencyRed)
            ) {
                Icon(Icons.Default.Warning, contentDescription = null, modifier = Modifier.size(26.dp))
                Spacer(modifier = Modifier.width(10.dp))
                Text(s.activateSos, fontSize = 18.sp, fontWeight = FontWeight.ExtraBold)
            }
        }

        // Emergency Contacts Card
        item {
            ElevatedCard(shape = RoundedCornerShape(16.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(s.emergencyContacts, style = MaterialTheme.typography.titleMedium)
                        TextButton(onClick = { showAddContactDialog = true }) {
                            Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(s.addContact)
                        }
                    }

                    if (uiState.contacts.isEmpty()) {
                        Text("No emergency contacts added yet.", color = TextSecondary, fontSize = 13.sp)
                    } else {
                        uiState.contacts.forEach { contact ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 6.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column {
                                    Text("${contact.name} (P${contact.priority})", fontWeight = FontWeight.SemiBold)
                                    Text("${contact.phone} • ${contact.relationship}", fontSize = 12.sp, color = TextSecondary)
                                }
                                IconButton(onClick = { onDeleteContact(contact.id) }) {
                                    Icon(Icons.Default.Delete, contentDescription = "Delete", tint = EmergencyRed)
                                }
                            }
                            HorizontalDivider(color = BorderGray)
                        }
                    }
                }
            }
        }

        // Connected Caregivers & Consent Card
        item {
            ElevatedCard(shape = RoundedCornerShape(16.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text(s.caregiverConsentTitle, style = MaterialTheme.typography.titleMedium)
                    Spacer(modifier = Modifier.height(10.dp))

                    // Shareable 6-character Guardian Connection Code
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = MedicalBlueLight,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text(
                                text = s.connectionCodeTitle,
                                fontWeight = FontWeight.Bold,
                                color = MedicalBlue,
                                fontSize = 13.sp
                            )
                            Spacer(modifier = Modifier.height(2.dp))
                            Text(
                                text = s.shareCodeHint,
                                fontSize = 12.sp,
                                color = TextSecondary
                            )
                            Spacer(modifier = Modifier.height(8.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Surface(
                                    shape = RoundedCornerShape(10.dp),
                                    color = CardWhite
                                ) {
                                    Text(
                                        text = user.connectionCode.ifBlank { "------" },
                                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                                        fontWeight = FontWeight.ExtraBold,
                                        fontSize = 20.sp,
                                        letterSpacing = 3.sp,
                                        color = MedicalBlue
                                    )
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    OutlinedButton(
                                        onClick = {
                                            val cm = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
                                            cm?.setPrimaryClip(android.content.ClipData.newPlainText("MediVox Code", user.connectionCode))
                                            codeCopiedBanner = true
                                        },
                                        enabled = user.connectionCode.isNotBlank()
                                    ) {
                                        Text(if (codeCopiedBanner) "Copied!" else s.copyCode, fontSize = 12.sp)
                                    }
                                    TextButton(onClick = {
                                        codeCopiedBanner = false
                                        onRegenerateCode()
                                    }) {
                                        Text(s.regenerateCode, fontSize = 12.sp)
                                    }
                                }
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(8.dp))
                    var showEmailLinkRow by remember { mutableStateOf(false) }
                    TextButton(
                        onClick = { showEmailLinkRow = !showEmailLinkRow },
                        contentPadding = PaddingValues(0.dp)
                    ) {
                        Text(
                            if (showEmailLinkRow) "Hide email form" else "Or approve Guardian by email",
                            fontSize = 12.sp
                        )
                    }
                    if (showEmailLinkRow) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = caregiverEmailInput,
                                onValueChange = { caregiverEmailInput = it },
                                label = { Text("Guardian Email") },
                                modifier = Modifier.weight(1f),
                                singleLine = true
                            )
                            Button(onClick = {
                                if (caregiverEmailInput.isNotBlank()) {
                                    onGrantConsent(caregiverEmailInput.trim(), true)
                                    caregiverEmailInput = ""
                                    showEmailLinkRow = false
                                }
                            }) {
                                Text(s.grantConsent, fontSize = 12.sp)
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(10.dp))
                    uiState.linkedCaregivers.forEach { cg ->
                        val (bg, fg) = statusColors(if (cg.consentGranted) "completed" else "pending")
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 6.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(cg.caregiverName.ifBlank { cg.caregiverEmail }, fontWeight = FontWeight.SemiBold)
                                Text(cg.caregiverEmail, fontSize = 12.sp, color = TextSecondary)
                            }
                            StatusPill(if (cg.consentGranted) s.consentGranted else s.consentPending, bg, fg)
                            Spacer(modifier = Modifier.width(6.dp))
                            TextButton(onClick = { onGrantConsent(cg.caregiverEmail, !cg.consentGranted) }) {
                                Text(if (cg.consentGranted) s.revokeConsent else s.grantConsent, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }

        // Recent Notifications (Incoming Voice Calls & Guardian Updates)
        if (uiState.notifications.isNotEmpty()) {
            item {
                ElevatedCard(shape = RoundedCornerShape(16.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text(s.alertsTitle, style = MaterialTheme.typography.titleMedium)
                        Spacer(modifier = Modifier.height(8.dp))
                        val nFmt = remember { SimpleDateFormat("hh:mm a, MMM dd", Locale.getDefault()) }
                        uiState.notifications.take(6).forEach { notif ->
                            val (nBg, nFg) = statusColors(if (notif.type == "medication_call") "calling" else if (notif.type.contains("emergency")) "missed" else "completed")
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 5.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(notif.title, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, color = TextPrimary)
                                    Text(notif.message, fontSize = 12.sp, color = TextSecondary)
                                    Text(nFmt.format(Date(notif.createdAtMillis)), fontSize = 11.sp, color = TextSecondary)
                                }
                                StatusPill(if (notif.type == "medication_call") "CALL" else "INFO", nBg, nFg)
                            }
                        }
                    }
                }
            }
        }

        // In-App Call History Logs
        if (uiState.callLogs.isNotEmpty()) {
            item {
                ElevatedCard(shape = RoundedCornerShape(16.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text(s.callHistory, style = MaterialTheme.typography.titleMedium)
                        Spacer(modifier = Modifier.height(8.dp))
                        val fmt = remember { SimpleDateFormat("hh:mm a, MMM dd", Locale.getDefault()) }
                        uiState.callLogs.take(8).forEach { log ->
                            val (bg, fg) = statusColors(log.callStatus)
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 6.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(log.medicineName, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                                    Text(
                                        "${fmt.format(Date(log.timestampMillis))}${log.patientResponse?.let { " • $it" } ?: ""}",
                                        fontSize = 12.sp,
                                        color = TextSecondary
                                    )
                                }
                                StatusPill(log.callStatus.uppercase(), bg, fg)
                            }
                        }
                    }
                }
            }
        }

        item { Spacer(modifier = Modifier.height(16.dp)) }
    }

    if (showAddContactDialog) {
        AddContactDialog(
            onDismiss = { showAddContactDialog = false },
            onSave = { n, p, r, prio ->
                onAddContact(n, p, r, prio)
                showAddContactDialog = false
            }
        )
    }
}

@Composable
private fun MedicationReminderCard(
    reminder: MedicationReminder,
    language: com.carebridge.app.model.AppLanguage,
    onTaken: () -> Unit,
    onAiCall: () -> Unit,
    onSnooze: () -> Unit,
    onProblem: () -> Unit
) {
    val s = Strings.forLang(language)
    val (badgeBg, badgeFg) = statusColors(reminder.status)
    val isDone = reminder.status == "completed"
    val timeFmt = remember { SimpleDateFormat("hh:mm a", Locale.getDefault()) }

    ElevatedCard(
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.elevatedCardColors(containerColor = CardWhite),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(modifier = Modifier.fillMaxWidth()) {
            Box(
                modifier = Modifier
                    .width(6.dp)
                    .height(132.dp)
                    .clip(RoundedCornerShape(topStart = 16.dp, bottomStart = 16.dp))
                    .background(badgeFg)
            )
            Column(modifier = Modifier.padding(14.dp).weight(1f)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(reminder.medicineName, style = MaterialTheme.typography.titleMedium)
                    StatusPill(reminder.status.uppercase(), badgeBg, badgeFg)
                }
                Spacer(modifier = Modifier.height(4.dp))
                val callLangName = com.carebridge.app.model.AppLanguage.from(reminder.callLanguage).nativeName
                Text(
                    "${reminder.dose} • ${timeFmt.format(Date(reminder.scheduledTimeMillis))} • Call: $callLangName",
                    fontSize = 13.sp,
                    color = TextSecondary
                )
                if (reminder.specialInstructions.isNotBlank()) {
                    Text(reminder.specialInstructions, fontSize = 12.sp, color = TextSecondary)
                }
                Spacer(modifier = Modifier.height(10.dp))

                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                    Button(
                        onClick = onTaken,
                        enabled = !isDone,
                        colors = ButtonDefaults.buttonColors(containerColor = MedicalGreen),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        modifier = Modifier.height(36.dp)
                    ) {
                        Text("✓ ${s.confirmTaken}", fontSize = 12.sp)
                    }
                    Button(
                        onClick = onAiCall,
                        enabled = !isDone,
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        modifier = Modifier.height(36.dp)
                    ) {
                        Text("📞 ${s.aiVoiceCall}", fontSize = 12.sp)
                    }
                    OutlinedButton(
                        onClick = onSnooze,
                        enabled = !isDone && reminder.status != "snoozed",
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                        modifier = Modifier.height(36.dp)
                    ) {
                        Text("⏱ 10m", fontSize = 12.sp)
                    }
                    IconButton(onClick = onProblem, modifier = Modifier.size(36.dp)) {
                        Icon(Icons.Default.ReportProblem, contentDescription = s.reportProblem, tint = MedicalAmber)
                    }
                }
            }
        }
    }
}

@Composable
private fun AddContactDialog(
    onDismiss: () -> Unit,
    onSave: (String, String, String, Int) -> Unit
) {
    var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("+91") }
    var relation by remember { mutableStateOf("Family") }
    var priority by remember { mutableStateOf("1") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add Emergency Contact") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Name") }, singleLine = true)
                OutlinedTextField(value = phone, onValueChange = { phone = it }, label = { Text("Phone") }, singleLine = true)
                OutlinedTextField(value = relation, onValueChange = { relation = it }, label = { Text("Relationship") }, singleLine = true)
                OutlinedTextField(value = priority, onValueChange = { priority = it }, label = { Text("Priority (1 or 2)") }, singleLine = true)
            }
        },
        confirmButton = {
            Button(onClick = { onSave(name, phone, relation, priority.toIntOrNull() ?: 1) }) {
                Text("Save")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )
}
