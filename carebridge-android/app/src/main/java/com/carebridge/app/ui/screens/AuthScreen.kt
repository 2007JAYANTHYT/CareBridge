package com.carebridge.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.LocalHospital
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
    onLogin: (String, String) -> Unit,
    onRegister: (String, String, String, String, UserRole, AppLanguage) -> Unit
) {
    val s = Strings.forLang(uiState.language)
    var isRegisterMode by remember { mutableStateOf(false) }

    var email by remember { mutableStateOf("patient@medivox.demo") }
    var password by remember { mutableStateOf("demo1234") }
    var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("+91") }
    var role by remember { mutableStateOf(UserRole.PATIENT) }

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
                .background(Brush.linearGradient(listOf(Color(0xFF1E3A8A), MedicalBlue)))
                .padding(horizontal = 20.dp, vertical = 28.dp)
        ) {
            Column {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            Icons.Default.LocalHospital,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(30.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = s.appTitle,
                            color = Color.White,
                            fontSize = 24.sp,
                            fontWeight = FontWeight.ExtraBold
                        )
                    }
                    LanguageSelectorChip(uiState.language, onLanguageChange)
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
            // Mode Banner (Free Supabase vs Local Demo)
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = if (uiState.isCloudMode) MedicalGreenLight else MedicalBlueLight,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = if (uiState.isCloudMode) s.cloudConnectedLabel else s.demoModeLabel,
                    modifier = Modifier.padding(12.dp),
                    fontSize = 12.sp,
                    color = if (uiState.isCloudMode) MedicalGreen else MedicalBlue,
                    fontWeight = FontWeight.Medium
                )
            }

            Spacer(modifier = Modifier.height(16.dp))

            ElevatedCard(
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.elevatedCardColors(containerColor = CardWhite),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(20.dp)) {
                    TabRow(selectedTabIndex = if (isRegisterMode) 1 else 0) {
                        Tab(
                            selected = !isRegisterMode,
                            onClick = { isRegisterMode = false },
                            text = { Text(s.login, fontWeight = FontWeight.Bold) }
                        )
                        Tab(
                            selected = isRegisterMode,
                            onClick = { isRegisterMode = true },
                            text = { Text(s.register, fontWeight = FontWeight.Bold) }
                        )
                    }

                    Spacer(modifier = Modifier.height(16.dp))

                    if (isRegisterMode) {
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
                    Spacer(modifier = Modifier.height(10.dp))
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = { Text(s.password) },
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true
                    )

                    if (isRegisterMode) {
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

                    Spacer(modifier = Modifier.height(18.dp))

                    Button(
                        onClick = {
                            if (isRegisterMode) {
                                onRegister(email, password, name, phone, role, uiState.language)
                            } else {
                                onLogin(email, password)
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
                            Text(if (isRegisterMode) s.register else s.login, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        }
                    }

                    if (!isRegisterMode && !uiState.isCloudMode) {
                        Spacer(modifier = Modifier.height(14.dp))
                        HorizontalDivider()
                        Spacer(modifier = Modifier.height(10.dp))
                        Text("Quick Hackathon Demo Login:", fontSize = 12.sp, color = TextSecondary)
                        Spacer(modifier = Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = {
                                    email = "patient@medivox.demo"
                                    password = "demo1234"
                                    onLogin(email, password)
                                },
                                modifier = Modifier.weight(1f)
                            ) {
                                Text("Demo Patient", fontSize = 12.sp)
                            }
                            OutlinedButton(
                                onClick = {
                                    email = "caregiver@medivox.demo"
                                    password = "demo1234"
                                    onLogin(email, password)
                                },
                                modifier = Modifier.weight(1f)
                            ) {
                                Text("Demo Caregiver", fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}
