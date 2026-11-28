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

@Composable
fun CaregiverDashboardScreen(
    uiState: CareBridgeUiState,
    onSelectPatient: (CaregiverPatientLink) -> Unit,
    onLinkPatient: (String) -> Unit,
    onLinkPatientByCode: (String, String) -> Unit,
    onAddTablet: (String, ExtractedMedication) -> Unit,
    onUpdateMedCallLanguage: (Long, AppLanguage) -> Unit,
    onRemoveMedicine: (Long) -> Unit,
    onUploadPatientRx: (Uri?, String) -> Unit,
    onVerifyPatientPlan: (RecoveryPlan) -> Unit,
    onAcknowledgeEmergency: (Long) -> Unit,
    onResolveEmergency: (Long, String) -> Unit,
    onMarkNotificationRead: (Long) -> Unit
) {
    val s = Strings.forLang(uiState.language)
    var showLinkDialog by remember { mutableStateOf(false) }
    var showAddTabletDialog by remember { mutableStateOf(false) }
    var resolvingEventId by remember { mutableStateOf<Long?>(null) }

    val selected = uiState.selectedCaregiverPatient
    val docPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri ->
        val pId = selected?.patientId
        if (uri != null && pId != null) {
            onUploadPatientRx(uri, pId)
        }
    }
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
                        Text(
                            "No patients connected yet. Tap '${s.linkPatient}' and enter their 6-character code or email.",
                            color = TextSecondary
                        )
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

                    if (selected != null && selected.consentGranted) {
                        Spacer(modifier = Modifier.height(12.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Button(
                                onClick = { showAddTabletDialog = true },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text(s.addTablet, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                            OutlinedButton(
                                onClick = { docPickerLauncher.launch(arrayOf("application/pdf", "image/*")) },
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

        // Unverified Extracted Plan for Connected Patient
        val pendingPlan = uiState.selectedPatientPlan
        if (selected != null && selected.consentGranted && pendingPlan != null && !pendingPlan.verified) {
            item {
                ElevatedCard(shape = RoundedCornerShape(16.dp), colors = CardDefaults.elevatedCardColors(containerColor = MedicalBlueLight)) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text("Uploaded Rx Ready to Verify (${pendingPlan.medications.size} meds)", fontWeight = FontWeight.Bold, color = MedicalBlue)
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
                            Text("Verify & Schedule Tablets for ${selected.patientName}")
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

        // Missed / Not-Lifted Voice Calls for Selected Patient
        val missedCalls = uiState.selectedPatientCallLogs.filter {
            it.callStatus.equals("unanswered", ignoreCase = true) ||
                it.callStatus.equals("no-answer", ignoreCase = true) ||
                it.callStatus.equals("failed", ignoreCase = true)
        }
        if (selected != null && selected.consentGranted && missedCalls.isNotEmpty()) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.PhoneMissed, contentDescription = null, tint = EmergencyRed, modifier = Modifier.size(20.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Missed / Not Lifted Calls (${missedCalls.size})", style = MaterialTheme.typography.titleMedium, color = EmergencyRed)
                }
            }
            items(missedCalls, key = { "missed_${it.id}" }) { callLog ->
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

        // Patient's Persistent Medicine Schedule (with AI Call Language & Remove controls)
        if (selected != null && selected.consentGranted && uiState.selectedPatientSchedule.isNotEmpty()) {
            item { Text("Medicine Schedule (${uiState.selectedPatientSchedule.size})", style = MaterialTheme.typography.titleMedium) }
            items(uiState.selectedPatientSchedule, key = { "sched_${it.id}" }) { item ->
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

        // Patient's Scheduled Dose Reminders
        if (selected != null && selected.consentGranted && uiState.selectedPatientReminders.isNotEmpty()) {
            item { Text(s.todaysMeds, style = MaterialTheme.typography.titleMedium) }
            items(uiState.selectedPatientReminders, key = { it.id }) { rem ->
                val (bg, fg) = statusColors(rem.status)
                val callLangLabel = AppLanguage.from(rem.callLanguage).nativeName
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
                                "${rem.dose} • Call: $callLangLabel${rem.patientResponse?.let { " • Patient: $it" } ?: ""}",
                                fontSize = 12.sp,
                                color = TextSecondary
                            )
                        }
                        StatusPill(rem.status.uppercase(), bg, fg)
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

    if (showAddTabletDialog && selected != null) {
        val context = LocalContext.current
        var medName by remember { mutableStateOf("") }
        var dose by remember { mutableStateOf("1 tablet") }
        var timing by remember { mutableStateOf("08:00 AM") }
        var frequency by remember { mutableStateOf("Once daily") }
        var durationStr by remember { mutableStateOf("7") }
        var instructions by remember { mutableStateOf("After food") }
        var callLanguage by remember { mutableStateOf(selected.preferredLanguage) }
        AlertDialog(
            onDismissRequest = { showAddTabletDialog = false },
            title = { Text("Add Medicine for ${selected.patientName}") },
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
                            selected.patientId,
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
                        showAddTabletDialog = false
                    }
                }) { Text("Save Schedule") }
            },
            dismissButton = {
                TextButton(onClick = { showAddTabletDialog = false }) { Text("Cancel") }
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
