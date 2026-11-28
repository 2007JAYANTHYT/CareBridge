package com.carebridge.app.ui.components

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.AppLanguage
import com.carebridge.app.ui.theme.*
import com.carebridge.app.viewmodel.ActiveCallUiState

@Composable
fun InAppCallDialog(
    callState: ActiveCallUiState,
    language: AppLanguage,
    onAnswer: () -> Unit,
    onReplayVoice: () -> Unit,
    onSpeakReply: () -> Unit,
    onRespond: (String) -> Unit,
    onDismissUnanswered: () -> Unit
) {
    val s = Strings.forLang(language)
    val context = LocalContext.current
    val micPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) onSpeakReply()
    }
    val requestSpeakWithPerm = {
        val hasMic = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (hasMic) onSpeakReply() else micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
    }
    val pulseTransition = rememberInfiniteTransition(label = "call_pulse")
    val pulseScale by pulseTransition.animateFloat(
        initialValue = 1f,
        targetValue = if (callState.isAnswered) 1f else 1.12f,
        animationSpec = infiniteRepeatable(
            animation = tween(700, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulse_scale"
    )

    Dialog(
        onDismissRequest = onDismissUnanswered,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth(0.94f)
                .wrapContentHeight(),
            shape = RoundedCornerShape(28.dp),
            color = CardWhite,
            shadowElevation = 16.dp
        ) {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .padding(22.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    StatusPill("MediVox Voice", MedicalBlueLight, MedicalBlue)
                    StatusPill(callState.callLanguage.nativeName, MedicalGreenLight, MedicalGreen)
                }

                Spacer(modifier = Modifier.height(18.dp))

                val orbBg = when {
                    !callState.isAnswered -> MedicalBlueLight
                    callState.isVoiceListening -> MedicalGreenLight
                    else -> MedicalBlueLight
                }
                val orbBorder = when {
                    !callState.isAnswered -> MedicalBlue
                    callState.isVoiceListening -> MedicalGreen
                    else -> MedicalBlue
                }

                Box(
                    modifier = Modifier
                        .size(88.dp)
                        .scale(if (!callState.isAnswered || callState.isVoiceListening || callState.isAiSpeaking) pulseScale else 1f)
                        .clip(CircleShape)
                        .background(orbBg)
                        .border(3.dp, orbBorder, CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = if (callState.isVoiceListening) Icons.Default.Mic else Icons.Default.MedicalServices,
                        contentDescription = null,
                        tint = orbBorder,
                        modifier = Modifier.size(40.dp)
                    )
                }

                Spacer(modifier = Modifier.height(14.dp))

                Text(
                    text = s.incomingAiCall,
                    style = MaterialTheme.typography.titleLarge,
                    textAlign = TextAlign.Center
                )

                Spacer(modifier = Modifier.height(6.dp))

                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = SurfaceBackground,
                    border = androidx.compose.foundation.BorderStroke(1.dp, BorderGray)
                ) {
                    Text(
                        text = "${callState.reminder.medicineName} • ${callState.reminder.dose}",
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
                        fontWeight = FontWeight.SemiBold,
                        color = TextPrimary
                    )
                }

                Spacer(modifier = Modifier.height(18.dp))

                if (!callState.isAnswered) {
                    Text(
                        text = s.callRinging,
                        color = MedicalAmber,
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp
                    )
                    Spacer(modifier = Modifier.height(18.dp))

                    Button(
                        onClick = onAnswer,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(54.dp),
                        shape = RoundedCornerShape(16.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = MedicalGreen)
                    ) {
                        Icon(Icons.Default.Call, contentDescription = null)
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(s.answerCall, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }

                    Spacer(modifier = Modifier.height(10.dp))

                    OutlinedButton(
                        onClick = onDismissUnanswered,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp),
                        shape = RoundedCornerShape(16.dp),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = EmergencyRed)
                    ) {
                        Icon(Icons.Default.CallEnd, contentDescription = null)
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(s.missCall)
                    }
                } else {
                    val mins = callState.elapsedSeconds / 60
                    val secs = callState.elapsedSeconds % 60
                    val livePhase = when {
                        callState.isVoiceListening -> "Listening to your voice • %02d:%02d".format(mins, secs)
                        callState.isAiSpeaking -> "MediVox AI is speaking • %02d:%02d".format(mins, secs)
                        else -> "Connected • %02d:%02d".format(mins, secs)
                    }
                    Text(
                        text = livePhase,
                        color = if (callState.isVoiceListening) MedicalGreen else MedicalBlue,
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp
                    )

                    Spacer(modifier = Modifier.height(14.dp))

                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(16.dp),
                        color = SurfaceBackground,
                        border = androidx.compose.foundation.BorderStroke(1.dp, BorderGray)
                    ) {
                        Text(
                            text = callState.scriptText,
                            modifier = Modifier.padding(16.dp),
                            style = MaterialTheme.typography.bodyMedium,
                            color = TextPrimary
                        )
                    }

                    Spacer(modifier = Modifier.height(18.dp))

                    Button(
                        onClick = requestSpeakWithPerm,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(58.dp),
                        shape = RoundedCornerShape(28.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (callState.isVoiceListening) MedicalGreen else MedicalBlue
                        )
                    ) {
                        Icon(Icons.Default.Mic, contentDescription = null, modifier = Modifier.size(24.dp))
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(
                            text = if (callState.isVoiceListening) "Listening... Speak Now" else s.speakReply,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }

                    if (callState.voiceStatus.isNotBlank()) {
                        Spacer(modifier = Modifier.height(10.dp))
                        Text(
                            text = callState.voiceStatus,
                            fontSize = 13.sp,
                            color = MedicalBlue,
                            textAlign = TextAlign.Center
                        )
                    }

                    Spacer(modifier = Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = { onRespond("taken") },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp),
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp)
                        ) {
                            Text("✓ ${s.taken}", fontSize = 11.sp, color = MedicalGreen, fontWeight = FontWeight.Bold)
                        }
                        OutlinedButton(
                            onClick = { onRespond("remind_later") },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp),
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp)
                        ) {
                            Text("10m", fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }
                        OutlinedButton(
                            onClick = { onRespond("not_taken") },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp),
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp)
                        ) {
                            Text("✗ No", fontSize = 11.sp, color = EmergencyRed, fontWeight = FontWeight.SemiBold)
                        }
                    }

                    Spacer(modifier = Modifier.height(10.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceEvenly,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        TextButton(onClick = onReplayVoice) {
                            Icon(Icons.Default.VolumeUp, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(s.replayVoice, fontSize = 13.sp)
                        }
                        TextButton(onClick = onDismissUnanswered) {
                            Icon(Icons.Default.CallEnd, contentDescription = null, tint = EmergencyRed, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(s.missCall, color = EmergencyRed, fontSize = 13.sp)
                        }
                    }
                }
            }
        }
    }
}
