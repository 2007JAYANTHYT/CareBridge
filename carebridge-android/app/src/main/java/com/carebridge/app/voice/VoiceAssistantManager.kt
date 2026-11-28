package com.carebridge.app.voice

import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import com.carebridge.app.model.AppLanguage
import java.util.Locale

/**
 * Native Android In-App Voice Call Engine:
 * - Synthesized phone ringtone via ToneGenerator (zero external audio files needed)
 * - Multilingual Text-to-Speech (English, Telugu, Hindi, Kannada)
 * - Optional SpeechRecognizer voice input mapped to MediVox responses
 */
class VoiceAssistantManager(context: Context) {

    private val appContext = context.applicationContext
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingSpeech: Pair<String, AppLanguage>? = null

    private var toneGenerator: ToneGenerator? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var ringingRunnable: Runnable? = null
    private var speechRecognizer: SpeechRecognizer? = null

    init {
        tts = TextToSpeech(appContext) { status ->
            ttsReady = (status == TextToSpeech.SUCCESS)
            if (ttsReady) {
                pendingSpeech?.let { (txt, lang) ->
                    pendingSpeech = null
                    speak(txt, lang)
                }
            }
        }
    }

    fun startRingtone() {
        stopRingtone()
        runCatching {
            toneGenerator = ToneGenerator(AudioManager.STREAM_RING, 75)
        }
        val runnable = object : Runnable {
            override fun run() {
                runCatching {
                    toneGenerator?.startTone(ToneGenerator.TONE_SUP_RINGTONE, 900)
                }
                mainHandler.postDelayed(this, 2200L)
            }
        }
        ringingRunnable = runnable
        mainHandler.post(runnable)
    }

    fun stopRingtone() {
        ringingRunnable?.let { mainHandler.removeCallbacks(it) }
        ringingRunnable = null
        runCatching {
            toneGenerator?.stopTone()
            toneGenerator?.release()
        }
        toneGenerator = null
    }

    fun speak(text: String, language: AppLanguage) {
        if (text.isBlank()) return
        if (!ttsReady) {
            pendingSpeech = text to language
            return
        }
        val locale = Locale.forLanguageTag(language.bcp47)
        runCatching {
            tts?.language = locale
            tts?.setSpeechRate(0.95f)
            tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "carebridge_utt_${System.currentTimeMillis()}")
        }
    }

    fun stopSpeaking() {
        runCatching { tts?.stop() }
    }

    fun startListening(
        language: AppLanguage,
        onStatus: (String) -> Unit,
        onMappedResponse: (String) -> Unit
    ) {
        if (!SpeechRecognizer.isRecognitionAvailable(appContext)) {
            onStatus("Speech recognition unavailable on this device. Tap 1–4 below.")
            return
        }
        mainHandler.post {
            runCatching {
                speechRecognizer?.destroy()
                val rec = SpeechRecognizer.createSpeechRecognizer(appContext)
                speechRecognizer = rec
                rec.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) = onStatus("Listening...")
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() {}
                    override fun onPartialResults(partialResults: Bundle?) {}
                    override fun onEvent(eventType: Int, params: Bundle?) {}
                    override fun onError(error: Int) {
                        onStatus("Could not hear clearly (code $error). Please tap 1–4.")
                    }

                    override fun onResults(results: Bundle?) {
                        val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
                        val combined = matches.joinToString(" ").lowercase()
                        val mapped = mapTranscriptToResponse(combined)
                        if (mapped != null) {
                            onMappedResponse(mapped)
                        } else {
                            onStatus("Heard \"$combined\" — please tap 1, 2, 3, or 4.")
                        }
                    }
                })

                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, language.bcp47)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
                }
                rec.startListening(intent)
            }.onFailure {
                onStatus("Microphone unavailable. Please tap 1–4.")
            }
        }
    }

    fun stopListening() {
        mainHandler.post {
            runCatching {
                speechRecognizer?.stopListening()
                speechRecognizer?.destroy()
            }
            speechRecognizer = null
        }
    }

    fun release() {
        stopRingtone()
        stopSpeaking()
        stopListening()
        runCatching { tts?.shutdown() }
        tts = null
    }

    companion object {
        fun mapTranscriptToResponse(transcript: String): String? {
            val s = transcript.lowercase()
            return when {
                Regex("(\\b4\\b|problem|pain|issue|trouble|help|సమస్య|समस्या|ಸಮಸ್ಯೆ)").containsMatchIn(s) -> "problem"
                Regex("(\\b3\\b|remind|later|ten|10|snooze|తర్వాత|बाद|ನಂತರ)").containsMatchIn(s) -> "remind_later"
                Regex("(\\b2\\b|not taken|no\\b|missed|లేదు|नहीं|ಇಲ್ಲ)").containsMatchIn(s) -> "not_taken"
                Regex("(\\b1\\b|taken|yes|took|done|తీసుకున్నాను|ली|ತೆಗೆದುಕೊಂಡಿದ್ದೇನೆ)").containsMatchIn(s) -> "taken"
                else -> null
            }
        }
    }
}
