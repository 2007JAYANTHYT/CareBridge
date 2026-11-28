package com.carebridge.app

import com.carebridge.app.data.GeminiExtractor
import com.carebridge.app.i18n.Strings
import com.carebridge.app.model.AdherenceSummary
import com.carebridge.app.model.AppLanguage
import com.carebridge.app.voice.VoiceAssistantManager
import org.junit.Assert.assertEquals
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
        assertEquals("not_taken", VoiceAssistantManager.mapTranscriptToResponse("No I have not taken it"))
        assertEquals("remind_later", VoiceAssistantManager.mapTranscriptToResponse("Please remind me in 10 minutes"))
        assertEquals("problem", VoiceAssistantManager.mapTranscriptToResponse("I am having a problem and stomach pain"))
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
}
