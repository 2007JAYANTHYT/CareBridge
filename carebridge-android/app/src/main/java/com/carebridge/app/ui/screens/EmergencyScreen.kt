package com.carebridge.app.ui.screens

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.content.ContextCompat
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.EmergencyCallLog
import com.carebridge.app.model.EmergencyEvent
import com.carebridge.app.ui.components.StatusPill
import com.carebridge.app.ui.components.statusColors
import com.carebridge.app.ui.theme.*
import com.carebridge.app.viewmodel.CareBridgeUiState
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun EmergencyScreen(
    uiState: CareBridgeUiState,
    onTriggerSos: () -> Unit,
    onSimulateCallOutcome: (EmergencyEvent, EmergencyCallLog, Boolean) -> Unit
) {
    val s = Strings.forLang(uiState.language)
    val context = LocalContext.current
    val activeEvent = uiState.emergencyEvents.firstOrNull { it.status != "resolved" }
    val fmt = remember { SimpleDateFormat("hh:mm a, MMM dd", Locale.getDefault()) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceBackground),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            ElevatedCard(shape = RoundedCornerShape(20.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                Column(
                    modifier = Modifier.padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(s.emergencySos, style = MaterialTheme.typography.headlineMedium, color = EmergencyRed)
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        "One tap shares GPS coordinates, notifies your caregiver immediately, and calls your 2 priority contacts.",
                        fontSize = 13.sp,
                        color = TextSecondary
                    )
                    Spacer(modifier = Modifier.height(18.dp))

                    Button(
                        onClick = onTriggerSos,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(78.dp),
                        shape = RoundedCornerShape(18.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = EmergencyRed)
                    ) {
                        Icon(Icons.Default.Warning, contentDescription = null, modifier = Modifier.size(30.dp))
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(s.activateSos, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold)
                    }

                    Spacer(modifier = Modifier.height(12.dp))

                    // Direct 112 Emergency Helpline (works anytime without waiting for caregiver)
                    OutlinedButton(
                        onClick = {
                            val hasCallPerm = ContextCompat.checkSelfPermission(
                                context,
                                Manifest.permission.CALL_PHONE
                            ) == PackageManager.PERMISSION_GRANTED
                            val dial = Intent(
                                if (hasCallPerm) Intent.ACTION_CALL else Intent.ACTION_DIAL,
                                Uri.parse("tel:112")
                            )
                            runCatching { context.startActivity(dial) }
                                .onFailure {
                                    runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:112"))) }
                                }
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = EmergencyRed)
                    ) {
                        Icon(Icons.Default.Call, contentDescription = null)
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(s.call112, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        if (activeEvent != null) {
            item {
                ElevatedCard(
                    shape = RoundedCornerShape(18.dp),
                    colors = CardDefaults.elevatedCardColors(containerColor = EmergencyRedLight)
                ) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("ACTIVE SOS #${activeEvent.id}", fontWeight = FontWeight.ExtraBold, color = EmergencyRed)
                            StatusPill(activeEvent.status.uppercase(), CardWhite, EmergencyRed)
                        }
                        Spacer(modifier = Modifier.height(6.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.LocationOn, contentDescription = null, tint = EmergencyRed, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                if (activeEvent.latitude != null && activeEvent.longitude != null) {
                                    "${s.locationShared}: ${"%.4f".format(activeEvent.latitude)}, ${"%.4f".format(activeEvent.longitude)}"
                                } else {
                                    s.locationUnavailable
                                },
                                fontSize = 13.sp,
                                color = Color(0xFF7F1D1D)
                            )
                        }

                        Spacer(modifier = Modifier.height(12.dp))
                        Text("In-App Emergency Contact Calls", fontWeight = FontWeight.Bold, color = TextPrimary)
                        Spacer(modifier = Modifier.height(8.dp))

                        if (activeEvent.callLogs.isEmpty()) {
                            Text("No contacts registered — Caregiver alerted immediately.", color = EmergencyRed, fontSize = 13.sp)
                        } else {
                            activeEvent.callLogs.forEach { log ->
                                val (bg, fg) = statusColors(log.callStatus)
                                Surface(
                                    shape = RoundedCornerShape(12.dp),
                                    color = CardWhite,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(vertical = 4.dp)
                                ) {
                                    Column(modifier = Modifier.padding(12.dp)) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(log.contactName, fontWeight = FontWeight.Bold)
                                                Text(log.contactPhone, fontSize = 12.sp, color = TextSecondary)
                                            }
                                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                                IconButton(
                                                    onClick = {
                                                        val dialNum = log.contactPhone.replace(Regex("[^\\d+]"), "")
                                                        if (dialNum.isNotBlank()) {
                                                            val hasCallPerm = ContextCompat.checkSelfPermission(
                                                                context,
                                                                Manifest.permission.CALL_PHONE
                                                            ) == PackageManager.PERMISSION_GRANTED
                                                            val intent = Intent(
                                                                if (hasCallPerm) Intent.ACTION_CALL else Intent.ACTION_DIAL,
                                                                Uri.parse("tel:$dialNum")
                                                            )
                                                            runCatching { context.startActivity(intent) }
                                                                .onFailure {
                                                                    runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$dialNum"))) }
                                                                }
                                                        }
                                                    }
                                                ) {
                                                    Icon(Icons.Default.Call, contentDescription = "Call Contact", tint = EmergencyRed)
                                                }
                                                StatusPill(log.callStatus.uppercase(), bg, fg)
                                            }
                                        }
                                        if (log.callStatus == "ringing" || log.callStatus == "initiated") {
                                            Spacer(modifier = Modifier.height(8.dp))
                                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                Button(
                                                    onClick = { onSimulateCallOutcome(activeEvent, log, true) },
                                                    colors = ButtonDefaults.buttonColors(containerColor = MedicalGreen),
                                                    modifier = Modifier.weight(1f).height(36.dp),
                                                    contentPadding = PaddingValues(horizontal = 8.dp)
                                                ) {
                                                    Text("✓ ${s.simulateAnswered}", fontSize = 11.sp)
                                                }
                                                Button(
                                                    onClick = { onSimulateCallOutcome(activeEvent, log, false) },
                                                    colors = ButtonDefaults.buttonColors(containerColor = EmergencyRed),
                                                    modifier = Modifier.weight(1f).height(36.dp),
                                                    contentPadding = PaddingValues(horizontal = 8.dp)
                                                ) {
                                                    Text("✗ ${s.simulateUnanswered}", fontSize = 11.sp)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        item {
            Text("Emergency Timeline", style = MaterialTheme.typography.titleMedium)
        }

        if (uiState.emergencyEvents.isEmpty()) {
            item {
                Text("No emergency events recorded.", color = TextSecondary)
            }
        } else {
            items(uiState.emergencyEvents, key = { it.id }) { ev ->
                val (bg, fg) = statusColors(ev.status)
                ElevatedCard(shape = RoundedCornerShape(14.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                    Column(modifier = Modifier.padding(14.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("SOS Event #${ev.id}", fontWeight = FontWeight.Bold)
                            StatusPill(ev.status.uppercase(), bg, fg)
                        }
                        Text(fmt.format(Date(ev.triggeredAtMillis)), fontSize = 12.sp, color = TextSecondary)
                        if (!ev.resolutionNotes.isNullOrBlank()) {
                            Spacer(modifier = Modifier.height(4.dp))
                            Text("Resolution: ${ev.resolutionNotes}", fontSize = 13.sp, color = MedicalGreen)
                        }
                    }
                }
            }
        }
    }
}
