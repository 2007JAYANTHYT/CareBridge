package com.carebridge.app

import com.carebridge.app.data.GeminiExtractor
import com.carebridge.app.data.LocalDatabaseHelper
import com.carebridge.app.data.OAUTH_REDIRECT_URI
import com.carebridge.app.data.SupabaseAuthHelper
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.AdherenceSummary
import com.carebridge.app.model.AppLanguage
import com.carebridge.app.voice.VoiceAssistantManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CareBridgeUnitTest {

    @Test
    fun multilingualCallScriptsContainMedicineAndLanguageSpecificText() {
        val en = Strings.buildMedicationSpeechScript(AppLanguage.EN, "Rajesh", "Amoxicillin 500mg", "1 tablet", "After food")
        val te = Strings.buildMedicationSpeechScript(AppLanguage.TE, "రాజేష్", "Amoxicillin 500mg", "1 tablet", "")
        val hi = Strings.buildMedicationSpeechScript(AppLanguage.HI, "राजेश", "Amoxicillin 500mg", "1 tablet", "")
        val kn = Strings.buildMedicationSpeechScript(AppLanguage.KN, "ರಾಜೇಶ್", "Amoxicillin 500mg", "1 tablet", "")

        assertTrue(en.contains("Amoxicillin 500mg"))
        assertTrue(te.contains("నమస్కారం"))
        assertTrue(hi.contains("नमस्ते"))
        assertTrue(kn.contains("ನಮಸ್ಕಾರ"))
    }

    @Test
    fun voiceReplyMappingRecognizesAllFourResponses() {
        assertEquals("taken", VoiceAssistantManager.mapTranscriptToResponse("Yes I have taken my medicine"))
        assertEquals("taken", VoiceAssistantManager.mapTranscriptToResponse("Yeah I took it already"))
        assertEquals("taken", VoiceAssistantManager.mapTranscriptToResponse("Haan le liya"))
        assertEquals("taken", VoiceAssistantManager.mapTranscriptToResponse("Avunu teesukunna"))
        assertEquals("taken", VoiceAssistantManager.mapTranscriptToResponse("Houdu tegondidini"))
        assertEquals("not_taken", VoiceAssistantManager.mapTranscriptToResponse("No not yet"))
        assertEquals("not_taken", VoiceAssistantManager.mapTranscriptToResponse("Nahi liya abhi"))
        assertEquals("remind_later", VoiceAssistantManager.mapTranscriptToResponse("Remind me later please"))
        assertEquals("remind_later", VoiceAssistantManager.mapTranscriptToResponse("Baad mein yaad dilana"))
        assertEquals("problem", VoiceAssistantManager.mapTranscriptToResponse("I am feeling dizzy with stomach pain"))
    }

    @Test
    fun adherencePercentageCalculationIsAccurate() {
        val summary = AdherenceSummary(total = 4, taken = 3, pending = 1, snoozed = 0, missed = 0)
        assertEquals(75, summary.adherencePercent)
        assertEquals(0, AdherenceSummary().adherencePercent)
    }

    @Test
    fun demoRecoveryPlanNeverVerifiedByDefault() {
        val plan = GeminiExtractor.simulatedDemoPlan("p1", "discharge.pdf")
        assertEquals(false, plan.verified)
        assertTrue(plan.medications.isNotEmpty())
        assertTrue(plan.warningSigns.isNotEmpty())
    }

    @Test
    fun pkceChallengeAndGoogleOAuthUrlAreValid() {
        val verifier = SupabaseAuthHelper.generateCodeVerifier()
        val challenge = SupabaseAuthHelper.generateCodeChallenge(verifier)
        assertTrue(verifier.length in 43..128)
        assertNotEquals(verifier, challenge)

        val url = SupabaseAuthHelper.buildGoogleAuthorizeUrl(
            supabaseUrl = "https://demo.supabase.co/",
            codeChallenge = challenge
        )
        assertTrue(url.startsWith("https://demo.supabase.co/auth/v1/authorize?provider=google"))
        assertTrue(url.contains("redirect_to=com.medivox.app%3A%2F%2Flogin-callback"))
        assertTrue(url.contains("code_challenge_method=S256"))
    }

    @Test
    fun parseOAuthCallbackHandlesPkceCodeFragmentTokenAndErrors() {
        val pkceParams = SupabaseAuthHelper.parseOAuthCallbackParams(
            "$OAUTH_REDIRECT_URI?code=auth_code_123&state=xyz"
        )
        assertEquals("auth_code_123", pkceParams["code"])

        val fragmentParams = SupabaseAuthHelper.parseOAuthCallbackParams(
            "$OAUTH_REDIRECT_URI#access_token=jwt_abc&refresh_token=ref_1&token_type=bearer"
        )
        assertEquals("jwt_abc", fragmentParams["access_token"])
        assertEquals("ref_1", fragmentParams["refresh_token"])

        val errParams = SupabaseAuthHelper.parseOAuthCallbackParams(
            "$OAUTH_REDIRECT_URI?error=access_denied&error_description=User+cancelled"
        )
        assertEquals("access_denied", errParams["error"])
        assertEquals("User cancelled", errParams["error_description"])
    }

    @Test
    fun connectionCodeGenerationAndNormalizationWork() {
        val generated = SupabaseAuthHelper.generateConnectionCode()
        assertEquals(6, generated.length)
        assertTrue(generated.all { it in "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" })
        assertEquals("MVX742", SupabaseAuthHelper.normalizeConnectionCode(" mvx-742 "))
    }

    @Test
    fun cleanTextForSpeechProducesNaturalClarity() {
        val raw = "💊 Take Amoxicillin 500mg — 1 tab / morning • **After food**"
        val spoken = VoiceAssistantManager.cleanTextForSpeech(raw, AppLanguage.EN)
        assertEquals("Take Amoxicillin 500 milligrams, 1 tablet, morning, After food", spoken)
    }

    @Test
    fun computeScheduleTimestampsBuildsMultiDayMultiSlotSchedule() {
        val slots = LocalDatabaseHelper.computeScheduleTimestamps("08:00, 21:00", 3)
        assertEquals(6, slots.size)
        assertTrue(slots.zipWithNext().all { (a, b) -> a < b })

        val slots12h = LocalDatabaseHelper.computeScheduleTimestamps("08:00 AM, 09:00 PM", 2)
        assertEquals(4, slots12h.size)
        assertTrue(slots12h.zipWithNext().all { (a, b) -> a < b })

        assertEquals(
            "08:00 AM, 01:30 PM, 08:00 PM",
            LocalDatabaseHelper.formatTiming12Hour("08:00, 13:30, 20:00")
        )

        val nowCal = java.util.Calendar.getInstance()
        val hhmm = String.format(java.util.Locale.US, "%02d:%02d", nowCal.get(java.util.Calendar.HOUR_OF_DAY), nowCal.get(java.util.Calendar.MINUTE))
        val todaySlot = LocalDatabaseHelper.computeScheduleTimestamps(hhmm, 1, nowCal.timeInMillis)
        assertEquals(1, todaySlot.size)
        assertTrue(kotlin.math.abs(todaySlot.first() - nowCal.timeInMillis) < 65_000L)
    }
}
