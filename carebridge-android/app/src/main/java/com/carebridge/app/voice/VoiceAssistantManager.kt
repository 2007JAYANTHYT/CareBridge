package com.carebridge.app.voice

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import androidx.core.content.ContextCompat
import com.carebridge.app.R
import com.carebridge.app.model.AppLanguage
import java.util.Locale

/**
 * Native Android In-App Voice Call Engine:
 * - High-clarity multilingual Text-to-Speech (English, Telugu, Hindi, Kannada) with best-voice selection
 * - Speech sanitization so units (e.g. 500mg -> 500 milligrams) and punctuation sound natural
 * - Transient audio focus & anti-echo mic handoff (stops TTS before starting SpeechRecognizer)
 */
class VoiceAssistantManager(context: Context) {

    private val appContext = context.applicationContext
    private val audioManager = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingSpeech: Triple<String, AppLanguage, (() -> Unit)?>? = null
    private var currentUtteranceId: String? = null
    private var onSpeechComplete: (() -> Unit)? = null
    private var focusRequest: AudioFocusRequest? = null

    private var ringFocusRequest: AudioFocusRequest? = null
    private var previousAlarmVol: Int? = null
    private var ringtonePlayer: MediaPlayer? = null
    private var toneGenerator: ToneGenerator? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var ringingRunnable: Runnable? = null
    private var vibrationKeepAliveRunnable: Runnable? = null
    private var listenStartRunnable: Runnable? = null
    @Volatile
    private var isRinging = false
    @Volatile
    private var ringtoneGeneration = 0L
    private val ringtoneLock = Any()
    private var speechRecognizer: SpeechRecognizer? = null

    init {
        tts = TextToSpeech(appContext) { status ->
            ttsReady = (status == TextToSpeech.SUCCESS)
            if (ttsReady) {
                runCatching {
                    tts?.setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {}
                        override fun onDone(utteranceId: String?) {
                            abandonAudioFocus()
                            if (utteranceId == currentUtteranceId) {
                                val callback = onSpeechComplete
                                onSpeechComplete = null
                                currentUtteranceId = null
                                callback?.let { cb -> mainHandler.post { cb() } }
                            }
                        }

                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            abandonAudioFocus()
                            if (utteranceId == currentUtteranceId) {
                                val callback = onSpeechComplete
                                onSpeechComplete = null
                                currentUtteranceId = null
                                callback?.let { cb -> mainHandler.post { cb() } }
                            }
                        }
                    })
                }
                pendingSpeech?.let { (txt, lang, cb) ->
                    pendingSpeech = null
                    speak(txt, lang, cb)
                }
            }
        }
    }

    fun startRingtone() {
        val gen: Long
        synchronized(ringtoneLock) {
            stopRingtoneLocked()
            isRinging = true
            gen = ++ringtoneGeneration
        }
        startCallVibration(appContext, repeat = true)

        // Watchdog re-engages vibration cleanly until stopRingtone() is called on pickup/dismiss
        val vibLoop = object : Runnable {
            override fun run() {
                if (!isRinging || ringtoneGeneration != gen) return
                startCallVibration(appContext, repeat = true)
                mainHandler.postDelayed(this, 3200L)
            }
        }
        vibrationKeepAliveRunnable = vibLoop
        mainHandler.postDelayed(vibLoop, 3200L)

        // Ensure incoming caller tune plays loud through speaker on Alarm channel (unaffected by silent ring mode)
        runCatching {
            val am = audioManager
            if (am != null) {
                val maxVol = am.getStreamMaxVolume(AudioManager.STREAM_ALARM)
                val currVol = am.getStreamVolume(AudioManager.STREAM_ALARM)
                val targetVol = maxOf(currVol, (maxVol * 0.92f).toInt().coerceAtLeast(1))
                if (currVol < targetVol) {
                    previousAlarmVol = currVol
                    am.setStreamVolume(AudioManager.STREAM_ALARM, targetVol, 0)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                        .setAudioAttributes(
                            AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_ALARM)
                                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                                .build()
                        )
                        .build()
                    ringFocusRequest = req
                    am.requestAudioFocus(req)
                }
            }
        }

        val customTuneUri = Uri.parse("android.resource://${appContext.packageName}/${R.raw.medivox_caller_tune}")
        val fallbackRingUri = runCatching {
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        }.getOrNull()

        val startedMedia = listOfNotNull(customTuneUri, fallbackRingUri).any { uri ->
            if (!isRinging || ringtoneGeneration != gen) return@any true
            runCatching {
                val mp = MediaPlayer().apply {
                    setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ALARM)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
                    )
                    setDataSource(appContext, uri)
                    isLooping = true
                    setVolume(1.0f, 1.0f)
                    prepare()
                }
                synchronized(ringtoneLock) {
                    if (!isRinging || ringtoneGeneration != gen) {
                        runCatching { mp.reset() }
                        runCatching { mp.release() }
                        return@any true
                    }
                    mp.start()
                    ringtonePlayer = mp
                }
                true
            }.getOrDefault(false)
        }

        if (!startedMedia && isRinging && ringtoneGeneration == gen) {
            runCatching {
                toneGenerator = ToneGenerator(AudioManager.STREAM_ALARM, 100)
            }
            val runnable = object : Runnable {
                override fun run() {
                    if (!isRinging || ringtoneGeneration != gen) return
                    runCatching {
                        toneGenerator?.startTone(ToneGenerator.TONE_SUP_RINGTONE, 1100)
                    }
                    mainHandler.postDelayed(this, 2200L)
                }
            }
            ringingRunnable = runnable
            mainHandler.post(runnable)
        }
    }

    fun stopRingtone() {
        synchronized(ringtoneLock) {
            stopRingtoneLocked()
        }
    }

    private fun stopRingtoneLocked() {
        isRinging = false
        ringtoneGeneration++
        vibrationKeepAliveRunnable?.let { mainHandler.removeCallbacks(it) }
        vibrationKeepAliveRunnable = null
        ringingRunnable?.let { mainHandler.removeCallbacks(it) }
        ringingRunnable = null
        stopCallVibration(appContext)
        val mp = ringtonePlayer
        ringtonePlayer = null
        if (mp != null) {
            runCatching { mp.setVolume(0f, 0f) }
            runCatching { if (mp.isPlaying) mp.pause() }
            runCatching { mp.stop() }
            runCatching { mp.reset() }
            runCatching { mp.release() }
        }
        val tg = toneGenerator
        toneGenerator = null
        if (tg != null) {
            runCatching { tg.stopTone() }
            runCatching { tg.release() }
        }
        runCatching {
            val am = audioManager
            if (am != null) {
                previousAlarmVol?.let { prev ->
                    am.setStreamVolume(AudioManager.STREAM_ALARM, prev, 0)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ringFocusRequest?.let { am.abandonAudioFocusRequest(it) }
                }
            }
        }
        previousAlarmVol = null
        ringFocusRequest = null
    }

    fun speak(text: String, language: AppLanguage, onComplete: (() -> Unit)? = null) {
        if (text.isBlank()) {
            onComplete?.invoke()
            return
        }
        if (!ttsReady) {
            pendingSpeech = Triple(text, language, onComplete)
            return
        }
        stopRingtone()
        val spokenText = cleanTextForSpeech(text, language)
        if (spokenText.isBlank()) {
            onComplete?.invoke()
            return
        }

        val locale = Locale.forLanguageTag(language.bcp47)
        val uttId = "medivox_utt_${System.currentTimeMillis()}"
        currentUtteranceId = uttId
        onSpeechComplete = onComplete
        requestSpeechAudioFocus()
        runCatching {
            tts?.language = locale
            selectBestVoice(locale)?.let { best ->
                tts?.voice = best
            }
            tts?.setPitch(1.02f)
            tts?.setSpeechRate(0.92f)
            tts?.speak(spokenText, TextToSpeech.QUEUE_FLUSH, null, uttId)
        }.onFailure {
            currentUtteranceId = null
            onSpeechComplete = null
            onComplete?.let { cb -> mainHandler.post { cb() } }
        }
    }

    private fun selectBestVoice(targetLocale: Locale): Voice? {
        val voices = runCatching { tts?.voices }.getOrNull() ?: return null
        if (voices.isEmpty()) return null
        val targetLang = targetLocale.language.lowercase()
        val targetCountry = targetLocale.country.lowercase()

        return voices
            .filter { it.locale?.language.equals(targetLang, ignoreCase = true) }
            .maxByOrNull { v ->
                var score = 0
                val nameLower = v.name.lowercase()
                val countryLower = v.locale?.country.orEmpty().lowercase()
                if (countryLower == targetCountry) score += 35
                else if (countryLower == "in" || countryLower == "us" || countryLower == "gb") score += 15
                // Strongly prefer on-device offline voices so speech begins immediately without cloud buffering lag
                if (!v.isNetworkConnectionRequired) score += 60 else score -= 50
                score += when {
                    v.quality >= Voice.QUALITY_VERY_HIGH -> 30
                    v.quality >= Voice.QUALITY_HIGH -> 20
                    v.quality >= Voice.QUALITY_NORMAL -> 10
                    else -> 0
                }
                if (!v.isNetworkConnectionRequired && (nameLower.contains("natural") || nameLower.contains("neural"))) score += 10
                if (nameLower.contains("espeak") || nameLower.contains("pico")) score -= 40
                score
            }
    }

    private fun requestSpeechAudioFocus() {
        val am = audioManager ?: return
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val req = focusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .build().also { focusRequest = it }
                am.requestAudioFocus(req)
            } else {
                @Suppress("DEPRECATION")
                am.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            }
        }
    }

    private fun abandonAudioFocus() {
        val am = audioManager ?: return
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                focusRequest?.let { am.abandonAudioFocusRequest(it) }
            } else {
                @Suppress("DEPRECATION")
                am.abandonAudioFocus(null)
            }
        }
    }

    fun stopSpeaking() {
        currentUtteranceId = null
        onSpeechComplete = null
        runCatching { tts?.stop() }
        abandonAudioFocus()
    }

    fun startListening(
        language: AppLanguage,
        onStatus: (String) -> Unit,
        onMappedResponse: (String) -> Unit
    ) {
        stopRingtone()
        stopSpeaking()
        if (ContextCompat.checkSelfPermission(appContext, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            onStatus("Microphone permission needed. Allow Mic in Settings or tap a quick button below.")
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(appContext)) {
            onStatus("Voice recognition unavailable on this device. Tap a quick reply below.")
            return
        }
        listenStartRunnable?.let { mainHandler.removeCallbacks(it) }
        onStatus("Preparing microphone...")

        fun launchRecognizer(targetBcp47: String, triedEnglishFallback: Boolean) {
            runCatching {
                runCatching {
                    speechRecognizer?.cancel()
                    speechRecognizer?.destroy()
                }
                speechRecognizer = null
                val rec = SpeechRecognizer.createSpeechRecognizer(appContext)
                speechRecognizer = rec
                rec.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) = onStatus("Listening... speak naturally.")
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() {
                        onStatus("Processing voice reply...")
                    }

                    override fun onPartialResults(partialResults: Bundle?) {
                        val partial = partialResults
                            ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()
                            ?.trim()
                            .orEmpty()
                        if (partial.isNotBlank()) {
                            onStatus("Hearing: \"$partial\"")
                        }
                    }

                    override fun onEvent(eventType: Int, params: Bundle?) {}

                    override fun onError(error: Int) {
                        val langError = error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ||
                            error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ||
                            error == 12 || error == 13
                        if (langError && !triedEnglishFallback && targetBcp47 != AppLanguage.EN.bcp47) {
                            launchRecognizer(AppLanguage.EN.bcp47, true)
                            return
                        }
                        if ((error == SpeechRecognizer.ERROR_AUDIO || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) && !triedEnglishFallback) {
                            mainHandler.postDelayed({ launchRecognizer(targetBcp47, true) }, 300L)
                            return
                        }
                        val msg = when (error) {
                            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission needed. Enable Mic or tap below."
                            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Network needed for voice recognition. Tap Speak or use buttons below."
                            SpeechRecognizer.ERROR_NO_MATCH -> "Didn't catch clearly. Tap Speak Reply or choose a button below."
                            SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "No speech heard. Tap Speak Reply when ready."
                            else -> "Voice capture paused. Tap Speak Reply or choose below."
                        }
                        onStatus(msg)
                    }

                    override fun onResults(results: Bundle?) {
                        val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
                        val directMatch = matches.firstNotNullOfOrNull { mapTranscriptToResponse(it) }
                            ?: mapTranscriptToResponse(matches.joinToString(" "))
                        if (directMatch != null) {
                            onMappedResponse(directMatch)
                        } else {
                            val heard = matches.firstOrNull().orEmpty()
                            onStatus(
                                if (heard.isNotBlank()) "Heard \"$heard\" — say Yes/Taken, Not yet, Remind later, or Problem."
                                else "Did not catch speech. Tap Speak Reply or choose below."
                            )
                        }
                    }
                })

                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, targetBcp47)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, targetBcp47)
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
                    putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, appContext.packageName)
                    putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 1500L)
                    putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1800L)
                    putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L)
                }
                rec.startListening(intent)
            }.onFailure {
                onStatus("Microphone unavailable. Check mic permission or tap a button below.")
            }
        }

        // Wait briefly after TTS/ringtone teardown so AudioFlinger releases focus cleanly before mic opens
        val r = Runnable { launchRecognizer(language.bcp47, false) }
        listenStartRunnable = r
        mainHandler.postDelayed(r, 220L)
    }

    fun stopListening() {
        listenStartRunnable?.let { mainHandler.removeCallbacks(it) }
        listenStartRunnable = null
        mainHandler.post {
            runCatching {
                speechRecognizer?.cancel()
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
        val CALL_VIBRATION_TIMINGS = longArrayOf(0L, 1000L, 120L, 1000L, 120L, 1000L, 150L)
        private val CALL_VIBRATION_AMPLITUDES = intArrayOf(0, 255, 0, 255, 0, 255, 0)

        private fun resolveVibrator(context: Context): Vibrator? {
            return runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                    vm?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                }
            }.getOrNull()
        }

        fun startCallVibration(context: Context, repeat: Boolean = true) {
            runCatching {
                val vibrator = resolveVibrator(context.applicationContext) ?: return
                if (!vibrator.hasVibrator()) return
                val repeatIdx = if (repeat) 0 else -1
                val effect = if (vibrator.hasAmplitudeControl()) {
                    VibrationEffect.createWaveform(CALL_VIBRATION_TIMINGS, CALL_VIBRATION_AMPLITUDES, repeatIdx)
                } else {
                    VibrationEffect.createWaveform(CALL_VIBRATION_TIMINGS, repeatIdx)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    val attrs = VibrationAttributes.Builder()
                        .setUsage(VibrationAttributes.USAGE_ALARM)
                        .build()
                    vibrator.vibrate(effect, attrs)
                } else {
                    @Suppress("DEPRECATION")
                    val audioAttrs = AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                    @Suppress("DEPRECATION")
                    vibrator.vibrate(effect, audioAttrs)
                }
            }.onFailure {
                runCatching {
                    resolveVibrator(context.applicationContext)
                        ?.vibrate(VibrationEffect.createOneShot(1000L, VibrationEffect.DEFAULT_AMPLITUDE))
                }
            }
        }

        fun stopCallVibration(context: Context) {
            runCatching {
                resolveVibrator(context.applicationContext)?.cancel()
            }
        }

        fun cleanTextForSpeech(rawText: String, language: AppLanguage): String {
            var cleaned = rawText
                // Remove markdown & emojis/symbols that TTS might spell or stumble over
                .replace(Regex("[*_`#~|]+"), " ")
                .replace(Regex("[\\uD83C-\\uDBFF\\uDC00-\\uDFFF]+"), " ")
                .replace(Regex("[•✓✗📞💊🩺🆘🚨📍]+"), ", ")
                .replace(Regex("\\s*[–—]+\\s*"), ", ")
                .replace(Regex("\\s+-\\s+"), ", ")
                .replace(Regex("\\s*/\\s*"), ", ")

            if (language == AppLanguage.EN) {
                cleaned = cleaned
                    .replace(Regex("(\\d+)\\s*mg\\b", RegexOption.IGNORE_CASE), "$1 milligrams")
                    .replace(Regex("(\\d+)\\s*mcg\\b", RegexOption.IGNORE_CASE), "$1 micrograms")
                    .replace(Regex("(\\d+)\\s*ml\\b", RegexOption.IGNORE_CASE), "$1 milliliters")
                    .replace(Regex("\\b1\\s*tabs?\\b", RegexOption.IGNORE_CASE), "1 tablet")
                    .replace(Regex("(\\d+)\\s*tabs\\b", RegexOption.IGNORE_CASE), "$1 tablets")
            } else {
                cleaned = cleaned
                    .replace(Regex("(\\d+)\\s*(mg|mcg|ml)\\b", RegexOption.IGNORE_CASE), "$1 $2")
            }

            return cleaned
                .replace(Regex(",\\s*,+"), ",")
                .replace(Regex("\\s+([.,!?;:])"), "$1")
                .replace(Regex("\\s{2,}"), " ")
                .trim()
        }

        fun mapTranscriptToResponse(transcript: String): String? {
            val s = transcript.lowercase()
            return when {
                Regex("(\\b4\\b|problem|pain|issue|trouble|help|sick|nausea|dizzy|stomach|vomit|side effect|సమస్య|నొప్పి|samasya|noppi|समस्या|दर्द|dikkat|ಸಮಸ್ಯೆ|ನೋವು|samasye)").containsMatchIn(s) -> "problem"
                Regex("(\\b3\\b|remind|later|ten|10|snooze|after some|in a bit|తర్వాత|tarvata|taruvata|बाद|baad mein|baad me|ನಂತರ|nantara)").containsMatchIn(s) -> "remind_later"
                Regex("(\\b2\\b|not taken|not yet|haven't|have not|\\bno\\b|nope|didn't|did not|missed|లేదు|లేదండి|ledu|ledhu|kaledu|नहीं|nahi|nahin|ಇಲ್ಲ|illa)").containsMatchIn(s) -> "not_taken"
                Regex("(\\b1\\b|taken|yes|yeah|yup|yep|okay|\\bok\\b|took|had it|done|finished|completed|already|i did|అవును|తీసుకున్నాను|vesukunna|teesukunna|avunu|हाँ|ले ली|ली|haan|haa|hanji|le li|le liya|kha liya|ಹೌದು|ತೆಗೆದುಕೊಂಡಿದ್ದೇನೆ|houdu|hawdu|tegondidini)").containsMatchIn(s) -> "taken"
                else -> null
            }
        }
    }
}
