package com.carebridge.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val LocalMediVoxDarkTheme = compositionLocalOf { false }

val MedicalBlue: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFF14B8A6) else Color(0xFF0F766E)
val MedicalBlueLight: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFF134E4A) else Color(0xFFCCFBF1)
val MedicalGreen: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFF059669) else Color(0xFF047857)
val MedicalGreenLight: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFF064E3B) else Color(0xFFD1FAE5)
val MedicalAmber: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFFFBBF24) else Color(0xFFB45309)
val MedicalAmberLight: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFF451A03) else Color(0xFFFEF3C7)
val EmergencyRed: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFFEF4444) else Color(0xFFDC2626)
val EmergencyRedLight: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFF450A0A) else Color(0xFFFEE2E2)
val SurfaceBackground: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFF0B1413) else Color(0xFFF3F8F7)
val CardWhite: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFF111E1D) else Color(0xFFFFFFFF)
val TextPrimary: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFFF1F5F9) else Color(0xFF0F172A)
val TextSecondary: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFF94A3B8) else Color(0xFF475569)
val BorderGray: Color
    @Composable get() = if (LocalMediVoxDarkTheme.current) Color(0xFF233B37) else Color(0xFFD5E3E0)

private val LightColorScheme = lightColorScheme(
    primary = Color(0xFF0F766E),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFCCFBF1),
    onPrimaryContainer = Color(0xFF134E4A),
    secondary = Color(0xFF047857),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFD1FAE5),
    onSecondaryContainer = Color(0xFF065F46),
    error = Color(0xFFDC2626),
    onError = Color.White,
    errorContainer = Color(0xFFFEE2E2),
    onErrorContainer = Color(0xFF991B1B),
    background = Color(0xFFF3F8F7),
    onBackground = Color(0xFF0F172A),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF0F172A),
    surfaceVariant = Color(0xFFE6F2EF),
    onSurfaceVariant = Color(0xFF475569),
    outline = Color(0xFFD5E3E0)
)

private val DarkColorScheme = darkColorScheme(
    primary = Color(0xFF0D9488),
    onPrimary = Color.White,
    primaryContainer = Color(0xFF134E4A),
    onPrimaryContainer = Color(0xFFCCFBF1),
    secondary = Color(0xFF059669),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFF064E3B),
    onSecondaryContainer = Color(0xFFA7F3D0),
    error = Color(0xFFEF4444),
    onError = Color.White,
    errorContainer = Color(0xFF450A0A),
    onErrorContainer = Color(0xFFFECACA),
    background = Color(0xFF0B1413),
    onBackground = Color(0xFFF1F5F9),
    surface = Color(0xFF111E1D),
    onSurface = Color(0xFFF1F5F9),
    surfaceVariant = Color(0xFF1A2E2B),
    onSurfaceVariant = Color(0xFF94A3B8),
    outline = Color(0xFF233B37)
)

private val CareBridgeTypography = Typography(
    headlineMedium = TextStyle(fontSize = 24.sp, fontWeight = FontWeight.Bold),
    titleLarge = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.Bold),
    titleMedium = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
    bodyLarge = TextStyle(fontSize = 15.sp),
    bodyMedium = TextStyle(fontSize = 14.sp),
    labelMedium = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
)

@Composable
fun CareBridgeTheme(
    darkTheme: Boolean = false,
    content: @Composable () -> Unit
) {
    CompositionLocalProvider(LocalMediVoxDarkTheme provides darkTheme) {
        MaterialTheme(
            colorScheme = if (darkTheme) DarkColorScheme else LightColorScheme,
            typography = CareBridgeTypography,
            content = content
        )
    }
}
