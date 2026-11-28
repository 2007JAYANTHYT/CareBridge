package com.carebridge.app.ui.screens

import android.app.TimePickerDialog
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.DeleteSweep
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.PhoneMissed
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.carebridge.app.data.LocalDatabaseHelper
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.AdherenceSummary
import com.carebridge.app.model.AppLanguage
import com.carebridge.app.model.CaregiverPatientLink
import com.carebridge.app.model.ExtractedMedication
import com.carebridge.app.model.RecoveryPlan
import com.carebridge.app.ui.components.StatusPill
import com.carebridge.app.ui.components.statusColors
import com.carebridge.app.ui.theme.*
import com.carebridge.app.viewmodel.CareBridgeUiState
import com.carebridge.app.viewmodel.CaregiverPatientDetail

@Composable
fun CaregiverDashboardScreen(
    uiState: CareBridgeUiState,
    onSelectPatient: (CaregiverPatientLink) -> Unit,
    onLinkPatient: (String) -> Unit,
    onLinkPatientByCode: (String, String) -> Unit,
    onAddTablet: (String, ExtractedMedication) -> Unit,
    onUpdateMedCallLanguage: (Long, AppLanguage) -> Unit,
    onRemoveMedicine: (Long) -> Unit,
    onClearPatientMedicines: (String) -> Unit,
    onClearAllPatientMedicines: () -> Unit,
    onUploadPatientRx: (Uri?, String) -> Unit,
    onVerifyPatientPlan: (RecoveryPlan) -> Unit,
    onAcknowledgeEmergency: (Long) -> Unit,
    onResolveEmergency: (Long, String) -> Unit,
    onMarkNotificationRead: (Long) -> Unit
) {
    val s = Strings.forLang(uiState.language)
    var showLinkDialog by remember { mutableStateOf(false) }
    var addTabletForPatient by remember { mutableStateOf<CaregiverPatientLink?>(null) }
    var confirmClearPatient by remember { mutableStateOf<CaregiverPatientLink?>(null) }
    var confirmClearAllPatients by remember { mutableStateOf(false) }
    var uploadRxForPatientId by remember { mutableStateOf<String?>(null) }
    var showAllPatients by remember { mutableStateOf(true) }
    var resolvingEventId by remember { mutableStateOf<Long?>(null) }

    val selected = uiState.selectedCaregiverPatient
    val docPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri ->
        val pId = uploadRxForPatientId ?: selected?.patientId
        if (uri != null && pId != null) {
            onUploadPatientRx(uri, pId)
        }
    }

    val patientsToDisplay = remember(showAllPatients, uiState.caregiverPatients, selected) {
        if (showAllPatients) {
            uiState.caregiverPatients
        } else {
            listOfNotNull(selected ?: uiState.caregiverPatients.firstOrNull())
        }
    }

    val anyVisibleHasMeds = remember(patientsToDisplay, uiState.caregiverPatientDetails, uiState.selectedPatientSchedule, uiState.selectedPatientReminders) {
        patientsToDisplay.any { link ->
            if (!link.consentGranted) return@any false
            val d = uiState.caregiverPatientDetails[link.patientId]
            if (d != null) {
                d.schedule.isNotEmpty() || d.reminders.isNotEmpty()
            } else if (link.patientId == selected?.patientId) {
                uiState.selectedPatientSchedule.isNotEmpty() || uiState.selectedPatientReminders.isNotEmpty()
            } else {
                false
            }
        }
    }

    confirmClearPatient?.let { target ->
        val pname = target.patientName.ifBlank { target.patientEmail }
        AlertDialog(
            onDismissRequest = { confirmClearPatient = null },
            title = { Text("Clear All Medicines?") },
            text = { Text("Remove all active medicines and cancel pending reminders for $pname?") },
            confirmButton = {
                Button(
                    onClick = {
                        confirmClearPatient = null
                        onClearPatientMedicines(target.patientId)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = EmergencyRed)
                ) {
                    Text("Clear All")
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmClearPatient = null }) {
                    Text("Cancel")
                }
            }
        )
    }

    if (confirmClearAllPatients) {
        AlertDialog(
            onDismissRequest = { confirmClearAllPatients = false },
            title = { Text("Clear All Patients' Medicines?") },
            text = { Text("Remove all active medicines and cancel pending reminders across all connected patients?") },
            confirmButton = {
                Button(
                    onClick = {
                        confirmClearAllPatients = false
                        onClearAllPatientMedicines()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = EmergencyRed)
                ) {
                    Text("Clear All")
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmClearAllPatients = false }) {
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
        // Header + All/Patient Filter Chips + Link Patient
        item(key = "cg_header") {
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
                        Text(
                            "No patients connected yet. Tap '${s.linkPatient}' and enter their 6-character code or email.",
                            color = TextSecondary
                        )
                    } else {
                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            FilterChip(
                                selected = showAllPatients,
                                onClick = { showAllPatients = true },
                                label = { Text("All (${uiState.caregiverPatients.size})") }
                            )
                            uiState.caregiverPatients.forEach { link ->
                                FilterChip(
                                    selected = !showAllPatients && selected?.patientId == link.patientId,
                                    onClick = {
                                        showAllPatients = false
                                        onSelectPatient(link)
                                    },
                                    label = { Text(link.patientName.ifBlank { link.patientEmail }) }
                                )
                            }
                        }
                        if (anyVisibleHasMeds) {
                            Spacer(modifier = Modifier.height(10.dp))
                            OutlinedButton(
                                onClick = {
                                    val single = if (!showAllPatients) selected else patientsToDisplay.singleOrNull()
                                    if (single != null) {
                                        confirmClearPatient = single
                                    } else {
                                        confirmClearAllPatients = true
                                    }
                                },
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = EmergencyRed),
                                border = androidx.compose.foundation.BorderStroke(1.dp, EmergencyRed),
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Icon(Icons.Default.DeleteSweep, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text(
                                    if (showAllPatients && patientsToDisplay.size > 1) "Clear All Patients' Medicines" else "Clear All Medicines",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                    }
                }
            }
        }

        // Dedicated Separate Care & Tablets Section per Patient (Shown on top, above SOS & Alerts)
        patientsToDisplay.forEach { link ->
            val detail = uiState.caregiverPatientDetails[link.patientId]
                ?: if (link.patientId == selected?.patientId) {
                    CaregiverPatientDetail(
                        link = link,
                        schedule = uiState.selectedPatientSchedule,
                        reminders = uiState.selectedPatientReminders,
                        callLogs = uiState.selectedPatientCallLogs,
                        emergencies = uiState.selectedPatientEmergencies,
                        plan = uiState.selectedPatientPlan
                    )
                } else {
                    CaregiverPatientDetail(link = link)
                }

            val pReminders = detail.reminders
            val adherence = AdherenceSummary(
                total = pReminders.size,
                taken = pReminders.count { it.status == "completed" },
                pending = pReminders.count { it.status == "pending" || it.status == "calling" },
                snoozed = pReminders.count { it.status == "snoozed" },
                missed = pReminders.count { it.status == "missed" }
            )
            val pMissedCalls = detail.callLogs.filter {
                it.callStatus.equals("unanswered", ignoreCase = true) ||
                    it.callStatus.equals("no-answer", ignoreCase = true) ||
                    it.callStatus.equals("failed", ignoreCase = true)
            }
            val pActiveEmergencies = detail.emergencies.filter { it.status != "resolved" }
            val displayName = link.patientName.ifBlank { link.patientEmail }

            // Patient Section Banner + Quick Add Tablet / Upload Rx for THIS patient
            item(key = "patient_banner_${link.patientId}") {
                ElevatedCard(shape = RoundedCornerShape(18.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(displayName, style = MaterialTheme.typography.titleLarge, color = MedicalBlue)
                                Text(
                                    "${link.relationship.ifBlank { "Patient" }} • Tablets: ${detail.schedule.size} • Reminders: ${pReminders.size}",
                                    fontSize = 12.sp,
                                    color = TextSecondary
                                )
                            }
                            StatusPill(
                                if (link.consentGranted) "${adherence.adherencePercent}% Adherence" else "Consent Pending",
                                if (link.consentGranted) MedicalGreenLight else MedicalAmberLight,
                                if (link.consentGranted) MedicalGreen else MedicalAmber
                            )
                        }

                        if (!link.consentGranted) {
                            Spacer(modifier = Modifier.height(10.dp))
                            Text(
                                "$displayName must grant data-sharing consent from their MediVox app before medical schedules are visible.",
                                fontSize = 13.sp,
                                color = MedicalAmber
                            )
                        } else {
                            Spacer(modifier = Modifier.height(10.dp))
                            LinearProgressIndicator(
                                progress = { adherence.adherencePercent / 100f },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(8.dp),
                                color = MedicalGreen
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                "${s.taken}: ${adherence.taken} • ${s.pending}: ${adherence.pending} • ${s.snoozed}: ${adherence.snoozed} • ${s.missed}: ${adherence.missed}",
                                fontSize = 11.sp,
                                color = TextSecondary
                            )
                            Spacer(modifier = Modifier.height(10.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Button(
                                    onClick = { addTabletForPatient = link },
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(12.dp)
                                ) {
                                    Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(s.addTablet, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                                OutlinedButton(
                                    onClick = {
                                        uploadRxForPatientId = link.patientId
                                        docPickerLauncher.launch(arrayOf("application/pdf", "image/*"))
                                    },
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(12.dp)
                                ) {
                                    Icon(Icons.Default.CloudUpload, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text("Upload Rx", fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }
            }

            if (link.consentGranted) {
                val pendingPlan = detail.plan
                if (pendingPlan != null && !pendingPlan.verified) {
                    item(key = "rx_${link.patientId}") {
                        ElevatedCard(shape = RoundedCornerShape(16.dp), colors = CardDefaults.elevatedCardColors(containerColor = MedicalBlueLight)) {
                            Column(modifier = Modifier.padding(16.dp)) {
                                Text("Uploaded Rx Ready to Verify for $displayName (${pendingPlan.medications.size} meds)", fontWeight = FontWeight.Bold, color = MedicalBlue)
                                Spacer(modifier = Modifier.height(4.dp))
                                pendingPlan.medications.forEach { m ->
                                    Text("• ${m.medicineName} (${m.dose}) — ${LocalDatabaseHelper.formatTiming12Hour(m.timing)}", fontSize = 12.sp, color = TextPrimary)
                                }
                                Spacer(modifier = Modifier.height(10.dp))
                                Button(
                                    onClick = { onVerifyPatientPlan(pendingPlan) },
                                    modifier = Modifier.fillMaxWidth(),
                                    colors = ButtonDefaults.buttonColors(containerColor = MedicalGreen)
                                ) {
                                    Text("Verify & Schedule Tablets for $displayName")
                                }
                            }
                        }
                    }
                }

                // Separate Medicine / Tablets List for THIS patient
                item(key = "sched_hdr_${link.patientId}") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("$displayName — Tablets (${detail.schedule.size})", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = TextPrimary)
                        if (detail.schedule.isNotEmpty() || pReminders.isNotEmpty()) {
                            TextButton(
                                onClick = { confirmClearPatient = link },
                                colors = ButtonDefaults.textButtonColors(contentColor = EmergencyRed),
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                            ) {
                                Icon(Icons.Default.DeleteSweep, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(4.dp))
                                Text("Clear All", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
                if (detail.schedule.isEmpty()) {
                    item(key = "sched_empty_${link.patientId}") {
                        Text("No tablets scheduled yet for $displayName.", fontSize = 13.sp, color = TextSecondary)
                    }
                } else {
                    items(detail.schedule, key = { "sched_${link.patientId}_${it.id}" }) { item ->
                        var langExpanded by remember { mutableStateOf(false) }
                        ElevatedCard(shape = RoundedCornerShape(14.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                            Column(modifier = Modifier.padding(14.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text("${item.medicineName} • ${item.dose}", fontWeight = FontWeight.Bold)
                                        Text(
                                            "${LocalDatabaseHelper.formatTiming12Hour(item.timing)} • ${item.frequency} • ${item.durationDays} days",
                                            fontSize = 12.sp,
                                            color = TextSecondary
                                        )
                                        if (item.specialInstructions.isNotBlank()) {
                                            Text(item.specialInstructions, fontSize = 12.sp, color = MedicalBlue)
                                        }
                                    }
                                    IconButton(onClick = { onRemoveMedicine(item.id) }) {
                                        Icon(Icons.Default.Delete, contentDescription = "Remove medicine", tint = EmergencyRed)
                                    }
                                }
                                Spacer(modifier = Modifier.height(6.dp))
                                Box {
                                    AssistChip(
                                        onClick = { langExpanded = true },
                                        label = { Text("AI Call Language: ${item.callLanguage.nativeName}", fontSize = 12.sp) }
                                    )
                                    DropdownMenu(expanded = langExpanded, onDismissRequest = { langExpanded = false }) {
                                        AppLanguage.entries.forEach { langOpt ->
                                            DropdownMenuItem(
                                                text = { Text("${langOpt.nativeName} (${langOpt.code.uppercase()})") },
                                                onClick = {
                                                    langExpanded = false
                                                    onUpdateMedCallLanguage(item.id, langOpt)
                                                }
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Separate Dose Reminders for THIS patient
                if (pReminders.isNotEmpty()) {
                    item(key = "rem_hdr_${link.patientId}") {
                        Text("$displayName — ${s.todaysMeds} (${pReminders.size})", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = TextPrimary)
                    }
                    items(pReminders.take(10), key = { "rem_${link.patientId}_${it.id}" }) { rem ->
                        val (bg, fg) = statusColors(rem.status)
                        val callLangLabel = AppLanguage.from(rem.callLanguage).nativeName
                        val remTime = remember(rem.scheduledTimeMillis) {
                            java.text.SimpleDateFormat("hh:mm a", java.util.Locale.getDefault())
                                .format(java.util.Date(rem.scheduledTimeMillis))
                        }
                        ElevatedCard(shape = RoundedCornerShape(12.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(12.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(rem.medicineName, fontWeight = FontWeight.Bold)
                                    Text(
                                        "${rem.dose} • $remTime • Call: $callLangLabel${rem.patientResponse?.let { " • Patient: $it" } ?: ""}",
                                        fontSize = 12.sp,
                                        color = TextSecondary
                                    )
                                }
                                StatusPill(rem.status.uppercase(), bg, fg)
                            }
                        }
                    }
                }

                // Missed Calls & SOS Alerts below User Details & Tablets
                if (pMissedCalls.isNotEmpty()) {
                    item(key = "missed_hdr_${link.patientId}") {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.PhoneMissed, contentDescription = null, tint = EmergencyRed, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("$displayName — Missed Calls (${pMissedCalls.size})", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = EmergencyRed)
                        }
                    }
                    items(pMissedCalls.take(5), key = { "missed_${link.patientId}_${it.id}" }) { callLog ->
                        val callTime = remember(callLog.timestampMillis) {
                            java.text.SimpleDateFormat("hh:mm a, MMM dd", java.util.Locale.getDefault())
                                .format(java.util.Date(callLog.timestampMillis))
                        }
                        ElevatedCard(shape = RoundedCornerShape(14.dp), colors = CardDefaults.elevatedCardColors(containerColor = EmergencyRedLight)) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(12.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(callLog.medicineName.ifBlank { "Medication Voice Call" }, fontWeight = FontWeight.Bold, color = TextPrimary)
                                    Text("Ring at $callTime • Call not lifted", fontSize = 12.sp, color = TextSecondary)
                                }
                                StatusPill("MISSED CALL", CardWhite, EmergencyRed)
                            }
                        }
                    }
                }

                if (pActiveEmergencies.isNotEmpty()) {
                    items(pActiveEmergencies, key = { "em_${link.patientId}_${it.id}" }) { ev ->
                        ElevatedCard(shape = RoundedCornerShape(16.dp), colors = CardDefaults.elevatedCardColors(containerColor = EmergencyRedLight)) {
                            Column(modifier = Modifier.padding(16.dp)) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text("SOS: $displayName", fontWeight = FontWeight.Bold, color = EmergencyRed)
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
            }
        }

        // Centralized Alert Feed (Shown below User Details & Tablets)
        item(key = "cg_alerts_header") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.NotificationsActive, contentDescription = null, tint = MedicalBlue, modifier = Modifier.size(20.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text(s.alertsTitle, style = MaterialTheme.typography.titleMedium)
            }
        }

        if (uiState.notifications.isEmpty()) {
            item(key = "cg_no_alerts") { Text("No missed-call or SOS alerts.", color = TextSecondary) }
        } else {
            items(uiState.notifications.take(8), key = { "notif_${it.id}" }) { n ->
                val isUrgent = n.type.startsWith("emergency") || n.type == "medication_problem" || n.type == "medication_missed"
                ElevatedCard(
                    shape = RoundedCornerShape(14.dp),
                    colors = CardDefaults.elevatedCardColors(
                        containerColor = if (isUrgent && !n.isRead) EmergencyRedLight else CardWhite
                    )
                ) {
                    Column(modifier = Modifier.padding(14.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(n.title, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            if (!n.isRead) StatusPill(if (n.type == "medication_missed") "MISSED" else "NEW", MedicalBlueLight, MedicalBlue)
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
    }

    if (showLinkDialog) {
        var useCodeTab by remember { mutableStateOf(true) }
        var patientCode by remember { mutableStateOf("") }
        var relation by remember { mutableStateOf("Family Guardian") }
        var email by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showLinkDialog = false },
            title = { Text(s.linkPatient) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = useCodeTab,
                            onClick = { useCodeTab = true },
                            label = { Text("Code (Instant)") },
                            modifier = Modifier.weight(1f)
                        )
                        FilterChip(
                            selected = !useCodeTab,
                            onClick = { useCodeTab = false },
                            label = { Text("By Email") },
                            modifier = Modifier.weight(1f)
                        )
                    }
                    if (useCodeTab) {
                        OutlinedTextField(
                            value = patientCode,
                            onValueChange = { patientCode = it.uppercase() },
                            label = { Text(s.enterPatientCode) },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = relation,
                            onValueChange = { relation = it },
                            label = { Text("Relationship (e.g. Son, Daughter)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                    } else {
                        OutlinedTextField(
                            value = email,
                            onValueChange = { email = it },
                            label = { Text("Patient Email") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                }
            },
            confirmButton = {
                Button(onClick = {
                    if (useCodeTab && patientCode.isNotBlank()) {
                        onLinkPatientByCode(patientCode.trim(), relation.trim())
                        showLinkDialog = false
                    } else if (!useCodeTab && email.isNotBlank()) {
                        onLinkPatient(email.trim())
                        showLinkDialog = false
                    }
                }) { Text(if (useCodeTab) s.connectWithCode else "Send Request") }
            },
            dismissButton = {
                TextButton(onClick = { showLinkDialog = false }) { Text("Cancel") }
            }
        )
    }

    addTabletForPatient?.let { targetPatient ->
        val context = LocalContext.current
        var medName by remember(targetPatient.patientId) { mutableStateOf("") }
        var dose by remember(targetPatient.patientId) { mutableStateOf("1 tablet") }
        var timing by remember(targetPatient.patientId) { mutableStateOf("08:00 AM") }
        var frequency by remember(targetPatient.patientId) { mutableStateOf("Once daily") }
        var durationStr by remember(targetPatient.patientId) { mutableStateOf("7") }
        var instructions by remember(targetPatient.patientId) { mutableStateOf("After food") }
        var callLanguage by remember(targetPatient.patientId) { mutableStateOf(targetPatient.preferredLanguage) }
        AlertDialog(
            onDismissRequest = { addTabletForPatient = null },
            title = { Text("Add Medicine for ${targetPatient.patientName.ifBlank { targetPatient.patientEmail }}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = medName,
                        onValueChange = { medName = it },
                        label = { Text("Medicine / Tablet Name") },
                        placeholder = { Text("e.g. Metformin 500mg") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = dose,
                        onValueChange = { dose = it },
                        label = { Text("Dose") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Text("Daily Schedule Times (12-Hour Format):", fontSize = 11.sp, color = TextSecondary)
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        listOf("08:00 AM", "01:00 PM", "06:00 PM", "09:00 PM", "Now").forEach { preset ->
                            val currentSlots = timing.split(",").map { it.trim() }.filter { it.isNotBlank() }.toMutableList()
                            val selectedSlot = currentSlots.contains(preset)
                            FilterChip(
                                selected = selectedSlot,
                                onClick = {
                                    if (preset == "Now") {
                                        timing = "Now"
                                        frequency = "Once now"
                                    } else {
                                        currentSlots.remove("Now")
                                        if (selectedSlot) currentSlots.remove(preset) else currentSlots.add(preset)
                                        val next = currentSlots.ifEmpty { mutableListOf("08:00 AM") }
                                        timing = next.joinToString(", ")
                                        frequency = when (next.size) {
                                            1 -> "Once daily"
                                            2 -> "Twice daily"
                                            else -> "${next.size}x daily"
                                        }
                                    }
                                },
                                label = { Text(preset, fontSize = 11.sp) }
                            )
                        }
                    }
                    OutlinedButton(
                        onClick = {
                            val nowCal = java.util.Calendar.getInstance()
                            TimePickerDialog(
                                context,
                                { _, hourOfDay, minute ->
                                    val ampm = if (hourOfDay >= 12) "PM" else "AM"
                                    val h12 = if (hourOfDay % 12 == 0) 12 else hourOfDay % 12
                                    val formatted = String.format(java.util.Locale.US, "%02d:%02d %s", h12, minute, ampm)
                                    val currentSlots = timing.split(",").map { it.trim() }
                                        .filter { it.isNotBlank() && !it.equals("Now", ignoreCase = true) }
                                        .toMutableList()
                                    if (!currentSlots.contains(formatted)) currentSlots.add(formatted)
                                    timing = currentSlots.joinToString(", ")
                                    frequency = when (currentSlots.size) {
                                        1 -> "Once daily"
                                        2 -> "Twice daily"
                                        else -> "${currentSlots.size}x daily"
                                    }
                                },
                                nowCal.get(java.util.Calendar.HOUR_OF_DAY),
                                nowCal.get(java.util.Calendar.MINUTE),
                                false
                            ).show()
                        },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Icon(Icons.Default.Schedule, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Pick Exact 12-Hour Time (AM / PM)", fontSize = 12.sp)
                    }
                    OutlinedTextField(
                        value = timing,
                        onValueChange = { timing = it },
                        label = { Text("Schedule Times (e.g. 08:00 AM, 09:00 PM)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Text("AI Voice Call Language:", fontSize = 11.sp, color = TextSecondary)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        AppLanguage.entries.forEach { langOpt ->
                            FilterChip(
                                selected = callLanguage == langOpt,
                                onClick = { callLanguage = langOpt },
                                label = { Text(langOpt.nativeName, fontSize = 11.sp) }
                            )
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = frequency,
                            onValueChange = { frequency = it },
                            label = { Text("Frequency") },
                            singleLine = true,
                            modifier = Modifier.weight(1f)
                        )
                        OutlinedTextField(
                            value = durationStr,
                            onValueChange = { durationStr = it.filter { ch -> ch.isDigit() } },
                            label = { Text("Days") },
                            singleLine = true,
                            modifier = Modifier.width(80.dp)
                        )
                    }
                    OutlinedTextField(
                        value = instructions,
                        onValueChange = { instructions = it },
                        label = { Text("Instructions") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(onClick = {
                    if (medName.isNotBlank()) {
                        onAddTablet(
                            targetPatient.patientId,
                            ExtractedMedication(
                                medicineName = medName.trim(),
                                dose = dose.trim().ifBlank { "1 tablet" },
                                timing = timing.trim().ifBlank { "08:00 AM" },
                                frequency = frequency.trim().ifBlank { "Daily" },
                                durationDays = durationStr.toIntOrNull()?.coerceIn(1, 90) ?: 7,
                                specialInstructions = instructions.trim(),
                                callLanguage = callLanguage.code
                            )
                        )
                        addTabletForPatient = null
                    }
                }) { Text("Save Schedule") }
            },
            dismissButton = {
                TextButton(onClick = { addTabletForPatient = null }) { Text("Cancel") }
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
