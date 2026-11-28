package com.carebridge.app.ui.screens

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.RecoveryPlan
import com.carebridge.app.ui.components.StatusPill
import com.carebridge.app.ui.theme.*
import com.carebridge.app.viewmodel.CareBridgeUiState

@Composable
fun RecoveryPlanScreen(
    uiState: CareBridgeUiState,
    onUploadDocument: (Uri?) -> Unit,
    onVerifyPlan: (RecoveryPlan) -> Unit
) {
    val s = Strings.forLang(uiState.language)
    val plan = uiState.latestPlan

    val docPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) onUploadDocument(uri)
    }

    val checkedMap = remember(plan?.id) { mutableStateMapOf<Int, Boolean>() }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceBackground),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            ElevatedCard(shape = RoundedCornerShape(18.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text(s.uploadPrescription, style = MaterialTheme.typography.titleLarge)
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        "Upload a de-identified discharge summary or prescription (PDF/Image). AI extracts instructions for your verification — it never alters prescriptions.",
                        style = MaterialTheme.typography.bodyMedium
                    )
                    Spacer(modifier = Modifier.height(14.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        Button(
                            onClick = { docPickerLauncher.launch(arrayOf("application/pdf", "image/*")) },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Icon(Icons.Default.CloudUpload, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Choose PDF / Image", fontSize = 13.sp)
                        }
                        OutlinedButton(
                            onClick = { onUploadDocument(null) },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("Load Demo Plan", fontSize = 13.sp)
                        }
                    }
                }
            }
        }

        if (plan != null) {
            item {
                ElevatedCard(shape = RoundedCornerShape(18.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Extracted Plan", style = MaterialTheme.typography.titleMedium)
                            StatusPill(
                                text = if (plan.verified) s.verifiedBadge else s.unverifiedBadge,
                                containerColor = if (plan.verified) MedicalGreenLight else MedicalAmberLight,
                                contentColor = if (plan.verified) MedicalGreen else MedicalAmber
                            )
                        }
                        Spacer(modifier = Modifier.height(10.dp))
                        Text("${s.doctorLabel}: ${plan.doctorName}", fontWeight = FontWeight.Medium)
                        Text("${s.hospitalLabel}: ${plan.hospitalName}", color = TextSecondary, fontSize = 13.sp)
                        Text("${s.followUpLabel}: ${plan.followUpDate}", color = MedicalBlue, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    }
                }
            }

            if (plan.warningSigns.isNotEmpty()) {
                item {
                    ElevatedCard(shape = RoundedCornerShape(16.dp), colors = CardDefaults.elevatedCardColors(containerColor = EmergencyRedLight)) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Default.Warning, contentDescription = null, tint = EmergencyRed)
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(s.warningSignsLabel, fontWeight = FontWeight.Bold, color = EmergencyRed)
                            }
                            Spacer(modifier = Modifier.height(8.dp))
                            plan.warningSigns.forEach { sign ->
                                Text("• $sign", color = Color(0xFF7F1D1D), fontSize = 13.sp)
                            }
                        }
                    }
                }
            }

            item {
                Text("Prescribed Medications (${plan.medications.size})", style = MaterialTheme.typography.titleMedium)
            }

            itemsIndexed(plan.medications) { index, med ->
                val isChecked = plan.verified || (checkedMap[index] == true)
                ElevatedCard(shape = RoundedCornerShape(14.dp), colors = CardDefaults.elevatedCardColors(containerColor = CardWhite)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Checkbox(
                            checked = isChecked,
                            enabled = !plan.verified,
                            onCheckedChange = { checkedMap[index] = it }
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text("${med.medicineName} (${med.dose})", fontWeight = FontWeight.Bold)
                            Text("${med.timing} • ${med.frequency} • ${med.durationDays} days", fontSize = 12.sp, color = TextSecondary)
                            if (med.specialInstructions.isNotBlank()) {
                                Text(med.specialInstructions, fontSize = 12.sp, color = MedicalBlue)
                            }
                        }
                    }
                }
            }

            if (!plan.verified) {
                item {
                    val allConfirmed = plan.medications.indices.all { checkedMap[it] == true }
                    Button(
                        onClick = { onVerifyPlan(plan) },
                        enabled = allConfirmed && !uiState.isLoading,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(52.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = MedicalGreen)
                    ) {
                        Icon(Icons.Default.Verified, contentDescription = null)
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(s.verifyAllSchedule, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}
