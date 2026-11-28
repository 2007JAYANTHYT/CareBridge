package com.carebridge.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val MedicalBlue = Color(0xFF0F766E)
val MedicalBlueLight = Color(0xFFCCFBF1)
val MedicalGreen = Color(0xFF047857)
val MedicalGreenLight = Color(0xFFD1FAE5)
val MedicalAmber = Color(0xFFB45309)
val MedicalAmberLight = Color(0xFFFEF3C7)
val EmergencyRed = Color(0xFFDC2626)
val EmergencyRedLight = Color(0xFFFEE2E2)
val SurfaceBackground = Color(0xFFF3F8F7)
val CardWhite = Color(0xFFFFFFFF)
val TextPrimary = Color(0xFF0F172A)
val TextSecondary = Color(0xFF475569)
val BorderGray = Color(0xFFD5E3E0)

private val CareBridgeColorScheme = lightColorScheme(
    primary = MedicalBlue,
    onPrimary = Color.White,
    primaryContainer = MedicalBlueLight,
    onPrimaryContainer = Color(0xFF134E4A),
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
    surfaceVariant = Color(0xFFE6F2EF),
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
