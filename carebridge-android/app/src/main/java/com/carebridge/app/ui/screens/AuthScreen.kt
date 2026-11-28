package com.carebridge.app.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.carebridge.app.R
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.AppLanguage
import com.carebridge.app.model.UserRole
import com.carebridge.app.ui.components.LanguageSelectorChip
import com.carebridge.app.ui.theme.*
import com.carebridge.app.viewmodel.CareBridgeUiState

@Composable
fun AuthScreen(
    uiState: CareBridgeUiState,
    onLanguageChange: (AppLanguage) -> Unit,
    onToggleDarkMode: () -> Unit = {},
    onLogin: (String, String) -> Unit,
    onRegister: (String, String, String, String, UserRole, AppLanguage) -> Unit,
    onSendEmailOtp: (String, UserRole) -> Unit,
    onVerifyEmailOtp: (String, String, UserRole) -> Unit,
    onResetOtp: () -> Unit,
    onGoogleSignIn: (UserRole) -> Unit
) {
    val s = Strings.forLang(uiState.language)
    // 0 = Password Login, 1 = Email OTP, 2 = Register
    var selectedTab by remember { mutableIntStateOf(0) }

    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var otpCode by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("+91") }
    var role by remember { mutableStateOf(UserRole.PATIENT) }

    LaunchedEffect(uiState.otpPendingEmail) {
        val pending = uiState.otpPendingEmail
        if (!pending.isNullOrBlank()) {
            email = pending
            selectedTab = 1
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceBackground)
            .verticalScroll(rememberScrollState())
    ) {
        // Gradient Hero Header
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .background(Brush.linearGradient(listOf(Color(0xFF134E4A), Color(0xFF0F766E))))
                .padding(horizontal = 20.dp, vertical = 28.dp)
        ) {
            Column {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Image(
                            painter = painterResource(R.drawable.ic_medivox_logo),
                            contentDescription = "MediVox Logo",
                            modifier = Modifier
                                .size(38.dp)
                                .clip(RoundedCornerShape(10.dp))
                        )
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(
                            text = s.appTitle,
                            color = Color.White,
                            fontSize = 24.sp,
                            fontWeight = FontWeight.ExtraBold
                        )
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = onToggleDarkMode) {
                            Icon(
                                imageVector = if (uiState.darkMode) Icons.Default.LightMode else Icons.Default.DarkMode,
                                contentDescription = if (uiState.darkMode) "Normal Mode" else "Dark Mode",
                                tint = Color.White
                            )
                        }
                        LanguageSelectorChip(uiState.language, onLanguageChange)
                    }
                }
                Spacer(modifier = Modifier.height(10.dp))
                Text(
                    text = s.tagline,
                    color = Color.White.copy(alpha = 0.9f),
                    fontSize = 15.sp
                )
            }
        }

        Column(modifier = Modifier.padding(20.dp)) {
            ElevatedCard(
                shape = RoundedCornerShape(22.dp),
                colors = CardDefaults.elevatedCardColors(containerColor = CardWhite),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(20.dp)) {
                    TabRow(selectedTabIndex = selectedTab) {
                        Tab(
                            selected = selectedTab == 0,
                            onClick = { selectedTab = 0 },
                            text = { Text(s.login, fontWeight = FontWeight.Bold, fontSize = 13.sp) }
                        )
                        Tab(
                            selected = selectedTab == 1,
                            onClick = { selectedTab = 1 },
                            text = { Text(s.emailOtpTab, fontWeight = FontWeight.Bold, fontSize = 13.sp) }
                        )
                        Tab(
                            selected = selectedTab == 2,
                            onClick = { selectedTab = 2 },
                            text = { Text(s.register, fontWeight = FontWeight.Bold, fontSize = 13.sp) }
                        )
                    }

                    Spacer(modifier = Modifier.height(16.dp))

                    if (selectedTab == 2) {
                        OutlinedTextField(
                            value = name,
                            onValueChange = { name = it },
                            label = { Text(s.fullName) },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true
                        )
                        Spacer(modifier = Modifier.height(10.dp))
                        OutlinedTextField(
                            value = phone,
                            onValueChange = { phone = it },
                            label = { Text(s.phone) },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true
                        )
                        Spacer(modifier = Modifier.height(10.dp))
                    }

                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it },
                        label = { Text(s.email) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true
                    )

                    if (selectedTab != 1) {
                        Spacer(modifier = Modifier.height(10.dp))
                        OutlinedTextField(
                            value = password,
                            onValueChange = { password = it },
                            label = { Text(s.password) },
                            visualTransformation = PasswordVisualTransformation(),
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true
                        )
                    }

                    val showOtpInput = selectedTab == 1 && !uiState.otpPendingEmail.isNullOrBlank()
                    if (showOtpInput) {
                        Spacer(modifier = Modifier.height(10.dp))
                        OutlinedTextField(
                            value = otpCode,
                            onValueChange = { otpCode = it },
                            label = { Text(s.otpCodeLabel) },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            TextButton(onClick = { onSendEmailOtp(email, role) }, enabled = !uiState.isLoading) {
                                Text("Resend Code", fontSize = 12.sp)
                            }
                            TextButton(
                                onClick = {
                                    otpCode = ""
                                    onResetOtp()
                                },
                                enabled = !uiState.isLoading
                            ) {
                                Text("Change Email", fontSize = 12.sp)
                            }
                        }
                    }

                    if (selectedTab != 0) {
                        Spacer(modifier = Modifier.height(12.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            FilterChip(
                                selected = role == UserRole.PATIENT,
                                onClick = { role = UserRole.PATIENT },
                                label = { Text(s.rolePatient) },
                                modifier = Modifier.weight(1f)
                            )
                            FilterChip(
                                selected = role == UserRole.CAREGIVER,
                                onClick = { role = UserRole.CAREGIVER },
                                label = { Text(s.roleCaregiver) },
                                modifier = Modifier.weight(1f)
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(16.dp))

                    Button(
                        onClick = {
                            when (selectedTab) {
                                0 -> onLogin(email, password)
                                1 -> {
                                    if (showOtpInput) {
                                        onVerifyEmailOtp(email, otpCode, role)
                                    } else {
                                        onSendEmailOtp(email, role)
                                    }
                                }
                                else -> onRegister(email, password, name, phone, role, uiState.language)
                            }
                        },
                        enabled = !uiState.isLoading,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(14.dp)
                    ) {
                        if (uiState.isLoading) {
                            CircularProgressIndicator(modifier = Modifier.size(22.dp), color = Color.White, strokeWidth = 2.dp)
                        } else {
                            val buttonLabel = when (selectedTab) {
                                0 -> s.login
                                1 -> if (showOtpInput) s.verifyAndSignIn else s.sendOtpCode
                                else -> s.register
                            }
                            Text(buttonLabel, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        }
                    }

                    Spacer(modifier = Modifier.height(14.dp))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        HorizontalDivider(modifier = Modifier.weight(1f))
                        Text(
                            text = "  ${s.orDivider}  ",
                            fontSize = 12.sp,
                            color = TextSecondary,
                            fontWeight = FontWeight.Medium
                        )
                        HorizontalDivider(modifier = Modifier.weight(1f))
                    }
                    Spacer(modifier = Modifier.height(14.dp))

                    OutlinedButton(
                        onClick = { onGoogleSignIn(role) },
                        enabled = !uiState.isLoading,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.outlinedButtonColors(
                            containerColor = Color.White,
                            contentColor = Color(0xFF1F2937)
                        )
                    ) {
                        Surface(
                            shape = RoundedCornerShape(6.dp),
                            color = Color(0xFFF3F4F6),
                            modifier = Modifier.size(24.dp)
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    text = "G",
                                    fontWeight = FontWeight.ExtraBold,
                                    color = Color(0xFF4285F4),
                                    fontSize = 14.sp
                                )
                            }
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(
                            text = s.continueWithGoogle,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 15.sp
                        )
                    }
                }
            }
        }
    }
}
