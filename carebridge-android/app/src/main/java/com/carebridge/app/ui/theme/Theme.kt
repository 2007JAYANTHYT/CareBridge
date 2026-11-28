package com.carebridge.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val MedicalBlue = Color(0xFF1D4ED8)
val MedicalBlueLight = Color(0xFFDBEAFE)
val MedicalGreen = Color(0xFF059669)
val MedicalGreenLight = Color(0xFFD1FAE5)
val MedicalAmber = Color(0xFFD97706)
val MedicalAmberLight = Color(0xFFFEF3C7)
val EmergencyRed = Color(0xFFDC2626)
val EmergencyRedLight = Color(0xFFFEE2E2)
val SurfaceBackground = Color(0xFFF8FAFC)
val CardWhite = Color(0xFFFFFFFF)
val TextPrimary = Color(0xFF0F172A)
val TextSecondary = Color(0xFF64748B)
val BorderGray = Color(0xFFE2E8F0)

private val CareBridgeColorScheme = lightColorScheme(
    primary = MedicalBlue,
    onPrimary = Color.White,
    primaryContainer = MedicalBlueLight,
    onPrimaryContainer = Color(0xFF1E3A8A),
    secondary = MedicalGreen,
    onSecondary = Color.White,
    secondaryContainer = MedicalGreenLight,
    onSecondaryContainer = Color(0xFF065F46),
    error = EmergencyRed,
    onError = Color.White,
    errorContainer = EmergencyRedLight,
    onErrorContainer = Color(0xFF991B1B),
    background = SurfaceBackground,
    onBackground = TextPrimary,
    surface = CardWhite,
    onSurface = TextPrimary,
    surfaceVariant = Color(0xFFF1F5F9),
    onSurfaceVariant = TextSecondary,
    outline = BorderGray
)

private val CareBridgeTypography = Typography(
    headlineMedium = TextStyle(fontSize = 24.sp, fontWeight = FontWeight.Bold, color = TextPrimary),
    titleLarge = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.Bold, color = TextPrimary),
    titleMedium = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = TextPrimary),
    bodyLarge = TextStyle(fontSize = 15.sp, color = TextPrimary),
    bodyMedium = TextStyle(fontSize = 14.sp, color = TextSecondary),
    labelMedium = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
)

@Composable
fun CareBridgeTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = CareBridgeColorScheme,
        typography = CareBridgeTypography,
        content = content
    )
}
