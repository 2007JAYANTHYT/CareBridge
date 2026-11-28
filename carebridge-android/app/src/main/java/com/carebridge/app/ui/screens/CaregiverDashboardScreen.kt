package com.carebridge.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.AdherenceSummary
import com.carebridge.app.model.CaregiverPatientLink
import com.carebridge.app.ui.components.StatusPill
import com.carebridge.app.ui.components.statusColors
import com.carebridge.app.ui.theme.*
import com.carebridge.app.viewmodel.CareBridgeUiState

@Composable
fun CaregiverDashboardScreen(
    uiState: CareBridgeUiState,
    onSelectPatient: (CaregiverPatientLink) -> Unit,
    onLinkPatient: (String) -> Unit,
    onAcknowledgeEmergency: (Long) -> Unit,
    onResolveEmergency: (Long, String) -> Unit,
    onMarkNotificationRead: (Long) -> Unit
) {
    val s = Strings.forLang(uiState.language)
    var showLinkDialog by remember { mutableStateOf(false) }
    var resolvingEventId by remember { mutableStateOf<Long?>(null) }

    val selected = uiState.selectedCaregiverPatient
    val adherence = remember(uiState.selectedPatientReminders) {
        val list = uiState.selectedPatientReminders
        AdherenceSummary(
            total = list.size,
            taken = list.count { it.status == "completed" },
            pending = list.count { it.status == "pending" || it.status == "calling" },
            snoozed = list.count { it.status == "snoozed" },
            missed = list.count { it.status == "missed" }
        )
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceBackground),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // Patient Selector + Link Button
        item {
            ElevatedCard(shape = RoundedCornerShape(18.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(s.caregiverTab, style = MaterialTheme.typography.titleLarge)
                        OutlinedButton(onClick = { showLinkDialog = true }) {
                            Icon(Icons.Default.PersonAdd, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(s.linkPatient, fontSize = 12.sp)
                        }
                    }

                    Spacer(modifier = Modifier.height(10.dp))
                    if (uiState.caregiverPatients.isEmpty()) {
                        Text("No patients linked yet. Tap '${s.linkPatient}' and enter the patient's email.", color = TextSecondary)
                    } else {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            uiState.caregiverPatients.forEach { link ->
                                FilterChip(
                                    selected = selected?.patientId == link.patientId,
                                    onClick = { onSelectPatient(link) },
                                    label = { Text(link.patientName.ifBlank { link.patientEmail }) }
                                )
                            }
                        }
                    }
                }
            }
        }

        // Consent Guard
        if (selected != null && !selected.consentGranted) {
            item {
                ElevatedCard(shape = RoundedCornerShape(16.dp), colors = CardDefaults.elevatedCardColors(containerColor = MedicalAmberLight)) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text("Patient Consent Required", fontWeight = FontWeight.Bold, color = MedicalAmber)
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            "${selected.patientName} must grant data-sharing consent from their MediVox app before protected medical details are visible.",
                            fontSize = 13.sp
                        )
                    }
                }
            }
        }

        // Adherence Card
        if (selected != null && selected.consentGranted) {
            item {
                ElevatedCard(shape = RoundedCornerShape(18.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(s.adherenceTitle, style = MaterialTheme.typography.titleMedium)
                            Text("${adherence.adherencePercent}%", fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, color = MedicalGreen)
                        }
                        Spacer(modifier = Modifier.height(8.dp))
                        LinearProgressIndicator(
                            progress = { adherence.adherencePercent / 100f },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(10.dp),
                            color = MedicalGreen
                        )
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(
                            "${s.taken}: ${adherence.taken} • ${s.pending}: ${adherence.pending} • ${s.snoozed}: ${adherence.snoozed} • ${s.missed}: ${adherence.missed}",
                            fontSize = 12.sp,
                            color = TextSecondary
                        )
                    }
                }
            }
        }

        // Active Emergency Alerts
        val activeEmergencies = uiState.selectedPatientEmergencies.filter { it.status != "resolved" }
        if (activeEmergencies.isNotEmpty()) {
            item { Text("Emergency SOS Alerts", style = MaterialTheme.typography.titleMedium, color = EmergencyRed) }
            items(activeEmergencies, key = { it.id }) { ev ->
                ElevatedCard(shape = RoundedCornerShape(16.dp), colors = CardDefaults.elevatedCardColors(containerColor = EmergencyRedLight)) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("SOS: ${ev.patientName.ifBlank { selected?.patientName ?: "Patient" }}", fontWeight = FontWeight.Bold, color = EmergencyRed)
                            StatusPill(ev.status.uppercase(), CardWhite, EmergencyRed)
                        }
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            if (ev.latitude != null && ev.longitude != null) {
                                "GPS: ${"%.4f".format(ev.latitude)}, ${"%.4f".format(ev.longitude)}"
                            } else {
                                s.locationUnavailable
                            },
                            fontSize = 12.sp
                        )
                        Spacer(modifier = Modifier.height(6.dp))
                        ev.callLogs.forEach { cl ->
                            val (bg, fg) = statusColors(cl.callStatus)
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text("📞 ${cl.contactName} (${cl.contactPhone})", fontSize = 12.sp)
                                StatusPill(cl.callStatus.uppercase(), bg, fg)
                            }
                        }
                        Spacer(modifier = Modifier.height(10.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (ev.status == "active") {
                                Button(
                                    onClick = { onAcknowledgeEmergency(ev.id) },
                                    colors = ButtonDefaults.buttonColors(containerColor = MedicalAmber),
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Text(s.acknowledge)
                                }
                            }
                            Button(
                                onClick = { resolvingEventId = ev.id },
                                colors = ButtonDefaults.buttonColors(containerColor = MedicalGreen),
                                modifier = Modifier.weight(1f)
                            ) {
                                Text(s.resolve)
                            }
                        }
                    }
                }
            }
        }

        // Centralized Alert Feed (Missed Medication + SOS Unanswered)
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.NotificationsActive, contentDescription = null, tint = MedicalBlue, modifier = Modifier.size(20.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text(s.alertsTitle, style = MaterialTheme.typography.titleMedium)
            }
        }

        if (uiState.notifications.isEmpty()) {
            item { Text("No missed-call or SOS alerts.", color = TextSecondary) }
        } else {
            items(uiState.notifications, key = { it.id }) { n ->
                val isUrgent = n.type.startsWith("emergency") || n.type == "medication_problem"
                ElevatedCard(
                    shape = RoundedCornerShape(14.dp),
                    colors = CardDefaults.elevatedCardColors(
                        containerColor = if (isUrgent && !n.isRead) EmergencyRedLight else CardWhite
                    )
                ) {
                    Column(modifier = Modifier.padding(14.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(n.title, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            if (!n.isRead) StatusPill("NEW", MedicalBlueLight, MedicalBlue)
                        }
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(n.message, fontSize = 13.sp, color = TextPrimary)
                        if (!n.isRead) {
                            Spacer(modifier = Modifier.height(6.dp))
                            TextButton(onClick = { onMarkNotificationRead(n.id) }) {
                                Text("Mark Read")
                            }
                        }
                    }
                }
            }
        }

        // Patient's Today Schedule
        if (selected != null && selected.consentGranted && uiState.selectedPatientReminders.isNotEmpty()) {
            item { Text(s.todaysMeds, style = MaterialTheme.typography.titleMedium) }
            items(uiState.selectedPatientReminders, key = { it.id }) { rem ->
                val (bg, fg) = statusColors(rem.status)
                ElevatedCard(shape = RoundedCornerShape(12.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column {
                            Text(rem.medicineName, fontWeight = FontWeight.Bold)
                            Text("${rem.dose}${rem.patientResponse?.let { " • Patient: $it" } ?: ""}", fontSize = 12.sp, color = TextSecondary)
                        }
                        StatusPill(rem.status.uppercase(), bg, fg)
                    }
                }
            }
        }
    }

    if (showLinkDialog) {
        var email by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showLinkDialog = false },
            title = { Text("Link Patient Account") },
            text = {
                OutlinedTextField(
                    value = email,
                    onValueChange = { email = it },
                    label = { Text("Patient Email") },
                    singleLine = true
                )
            },
            confirmButton = {
                Button(onClick = {
                    if (email.isNotBlank()) onLinkPatient(email.trim())
                    showLinkDialog = false
                }) { Text("Send Request") }
            },
            dismissButton = {
                TextButton(onClick = { showLinkDialog = false }) { Text("Cancel") }
            }
        )
    }

    resolvingEventId?.let { evId ->
        var notes by remember { mutableStateOf("Patient checked and confirmed safe.") }
        AlertDialog(
            onDismissRequest = { resolvingEventId = null },
            title = { Text("Resolve Emergency SOS") },
            text = {
                OutlinedTextField(
                    value = notes,
                    onValueChange = { notes = it },
                    label = { Text("Resolution Notes") }
                )
            },
            confirmButton = {
                Button(onClick = {
                    onResolveEmergency(evId, notes)
                    resolvingEventId = null
                }) { Text(s.resolve) }
            },
            dismissButton = {
                TextButton(onClick = { resolvingEventId = null }) { Text("Cancel") }
            }
        )
    }
}
