/**
 * MediVox In-App Voice Call & Speech Assistant
 * Replaces external telecom agent permissions with an interactive, multilingual
 * in-app voice calling experience using Web Audio API + Web Speech API + DTMF keypad.
 */

let inAppCallPollTimer = null;
let activeInAppCall = null;
let callDurationTimer = null;
let callElapsedSeconds = 0;
let ringtoneInterval = null;
let vibrationInterval = null;
let callerTuneAudio = null;
let activeRingtoneNodes = [];
let isRingingActive = false;
let ringAudioSessionId = 0;
let activeCallNotification = null;
let listenStartTimer = null;
let audioCtx = null;
let activeRecognition = null;
let ringtoneMuted = false;
const dismissedCallSids = new Set();

document.addEventListener('DOMContentLoaded', () => {
  initInAppCallEngine();
});

function initInAppCallEngine() {
  const token = localStorage.getItem('token');
  const user = typeof getUserData === 'function' ? getUserData() : null;
  if (!token || !user || user.role !== 'patient') return;

  if ('Notification' in window && Notification.permission === 'default') {
    try { Notification.requestPermission().catch(() => {}); } catch (_) {}
  }

  // Poll for due scheduled in-app reminder calls every 2 seconds
  pollActiveInAppCalls();
  if (inAppCallPollTimer) clearInterval(inAppCallPollTimer);
  inAppCallPollTimer = setInterval(pollActiveInAppCalls, 2000);

  if (!window.__medivoxVisibilityPollBound) {
    window.__medivoxVisibilityPollBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') pollActiveInAppCalls();
    });
  }
}

async function pollActiveInAppCalls() {
  if (activeInAppCall) return;
  try {
    const data = await apiCall('/api/calls/active');
    if (data && Array.isArray(data.medication_calls) && data.medication_calls.length > 0) {
      const nextCall = data.medication_calls.find((c) => !dismissedCallSids.has(c.call_sid || String(c.id)));
      if (nextCall) {
        openInAppMedicationCallUI(nextCall);
      }
    }
  } catch (_) {
    // Silent background check
  }
}

/**
 * Trigger an in-app AI medication reminder call immediately for a medication or reminder.
 */
async function startInAppMedicationCall({ medicationId = null, reminderId = null } = {}) {
  try {
    showLoading();
    const lang = typeof getCurrentLanguage === 'function' ? getCurrentLanguage() : 'en';
    const payload = { language: lang };
    if (reminderId) payload.reminder_id = reminderId;
    if (medicationId) payload.medication_id = medicationId;

    const data = await apiCall('/api/calls/medication', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    hideLoading();
    if (!data || !data.call_log) {
      showToast(t('error'), 'error');
      return;
    }

    const callRecord = {
      ...data.call_log,
      medicine_name: data.reminder ? data.reminder.medicine_name : 'Medication',
      dose: data.reminder ? data.reminder.dose : '',
      special_instructions: data.reminder ? data.reminder.special_instructions : '',
      patient_name: data.reminder ? data.reminder.patient_name : 'Patient',
      preferred_language: lang,
      script_data: data.script_data,
    };

    openInAppMedicationCallUI(callRecord);
  } catch (err) {
    hideLoading();
    showToast(err.message || t('error'), 'error');
  }
}

function openInAppMedicationCallUI(call) {
  if (activeInAppCall) return;
  activeInAppCall = call;
  callElapsedSeconds = 0;

  let overlay = document.getElementById('inAppCallOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'inAppCallOverlay';
    overlay.className = 'inapp-call-overlay';
    document.body.appendChild(overlay);
  }

  const lang = (call.script_data && call.script_data.language) || call.preferred_language || getCurrentLanguage() || 'en';
  const langLabelMap = { en: 'English', te: 'తెలుగు', hi: 'हिंदी', kn: 'ಕನ್ನಡ' };
  const medName = call.medicine_name || 'Medication';
  const dose = call.dose || '';

  overlay.innerHTML = `
    <div class="inapp-phone-card" role="dialog" aria-modal="true" aria-labelledby="inAppCallTitle">
      <div class="inapp-call-topbar">
        <span class="badge badge-info">📞 ${escapeHtml(t('inAppCallSubtitle'))}</span>
        <span class="badge badge-primary">${escapeHtml(langLabelMap[lang] || lang.toUpperCase())}</span>
      </div>

      <div class="inapp-caller-avatar pulse-ring"><img src="/icon.svg" alt="MediVox" style="width:54px;height:54px;border-radius:14px;display:block;"></div>
      <h2 id="inAppCallTitle" class="inapp-caller-name">${escapeHtml(t('inAppCallTitle'))}</h2>
      <p id="inAppCallState" class="inapp-call-state">${escapeHtml(t('incomingCall'))}</p>

      <div class="inapp-med-pill">
        <strong>💊 ${escapeHtml(medName)}</strong>
        ${dose ? `<span>• ${escapeHtml(dose)}</span>` : ''}
      </div>

      <!-- Ringing Controls -->
      <div id="inAppRingingControls" class="inapp-ringing-controls">
        <button type="button" class="btn btn-success btn-lg inapp-answer-btn" id="inAppAnswerBtn">
          📞 ${escapeHtml(t('answerCall'))}
        </button>
        <button type="button" class="btn btn-outline-danger btn-lg" id="inAppDeclineBtn">
          🔕 ${escapeHtml(t('ignoreCall'))}
        </button>
      </div>

      <!-- Connected Controls (hidden until answered) -->
      <div id="inAppActiveControls" class="inapp-active-controls hidden">
        <div class="inapp-call-timer" id="inAppCallTimer">00:00</div>
        <div class="inapp-waveform" aria-hidden="true">
          <span></span><span></span><span></span><span></span><span></span>
        </div>

        <div class="inapp-transcript-box">
          <p id="inAppCallScript">${escapeHtml((call.script_data && call.script_data.script) || '')}</p>
        </div>

        <p id="inAppVoiceStatus" class="inapp-voice-status">${escapeHtml(t('listeningVoice') || 'Speaking question, then listening...')}</p>

        <div class="inapp-audio-tools" style="justify-content:center; gap:12px; margin-top:14px;">
          <button type="button" class="btn btn-lg btn-primary" id="inAppSpeakReplyBtn" style="min-width:190px; border-radius:999px;">
            🎤 ${escapeHtml(t('speakReply'))}
          </button>
          <button type="button" class="btn btn-sm btn-outline" id="inAppReplayBtn">🔊 ${escapeHtml(t('replayAudio'))}</button>
        </div>

        <p style="font-size:0.82rem; color:var(--text-light); margin-top:10px;">
          Speak naturally: “Yes, I took it”, “Not yet”, “Remind in 10 minutes”, or “I have a problem”.
        </p>

        <div class="inapp-audio-tools" style="justify-content:center; gap:8px; margin-top:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-success" id="inAppQuickTakenBtn">✓ Taken</button>
          <button type="button" class="btn btn-sm btn-outline" id="inAppQuickLaterBtn">⏱ 10m</button>
          <button type="button" class="btn btn-sm btn-outline-danger" id="inAppQuickNotTakenBtn">✗ Not Yet</button>
        </div>

        <button type="button" class="btn btn-ghost btn-sm mt-2" id="inAppHangupBtn">
          📵 ${escapeHtml(t('endCallNoReply'))}
        </button>
      </div>
    </div>
  `;

  overlay.classList.add('active');
  startRingtone();

  // Mirror incoming in-app call to browser/OS Notifications & refresh bell feed
  if (activeCallNotification) {
    try { activeCallNotification.close(); } catch (_) {}
    activeCallNotification = null;
  }
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(`MediVox Voice Call: ${medName}`, {
        body: dose ? `Time to take ${medName} (${dose}). Tap to answer.` : `Time for ${medName}. Tap to answer.`,
        icon: '/icon.svg',
        tag: `medivox-call-${call.id || call.reminder_id || medName}`,
        vibrate: [850, 200, 850, 200, 850],
        requireInteraction: true,
      });
      n.onclick = () => {
        try { window.focus(); } catch (_) {}
        n.close();
      };
      activeCallNotification = n;
    } catch (_) {}
  }

  // Auto-mark unlifted calls as Missed Call and notify Guardian after 30 seconds
  if (window.__inAppRingTimeout) clearTimeout(window.__inAppRingTimeout);
  window.__inAppRingTimeout = setTimeout(() => {
    const ringingStillOpen = document.getElementById('inAppRingingControls');
    if (activeInAppCall && ringingStillOpen && !ringingStillOpen.classList.contains('hidden')) {
      finishInAppAsUnanswered();
    }
  }, 30000);

  document.getElementById('inAppAnswerBtn').addEventListener('click', () => answerInAppMedicationCall());
  document.getElementById('inAppDeclineBtn').addEventListener('click', () => finishInAppAsUnanswered());
  document.getElementById('inAppReplayBtn').addEventListener('click', () => {
    speakCallPrompt(call, () => listenForVoiceReply(call));
  });
  document.getElementById('inAppSpeakReplyBtn').addEventListener('click', () => listenForVoiceReply(call));
  document.getElementById('inAppQuickTakenBtn').addEventListener('click', () => submitInAppCallResponse('taken'));
  document.getElementById('inAppQuickLaterBtn').addEventListener('click', () => submitInAppCallResponse('remind_later'));
  document.getElementById('inAppQuickNotTakenBtn').addEventListener('click', () => submitInAppCallResponse('not_taken'));
  document.getElementById('inAppHangupBtn').addEventListener('click', () => finishInAppAsUnanswered());
}

async function answerInAppMedicationCall() {
  if (!activeInAppCall || activeInAppCall.__answered) return;
  activeInAppCall.__answered = true;
  if (window.__inAppRingTimeout) {
    clearTimeout(window.__inAppRingTimeout);
    window.__inAppRingTimeout = null;
  }
  stopRingtone();

  const ringingEl = document.getElementById('inAppRingingControls');
  const activeEl = document.getElementById('inAppActiveControls');
  const stateEl = document.getElementById('inAppCallState');
  const avatarEl = document.querySelector('.inapp-caller-avatar');

  if (ringingEl) ringingEl.classList.add('hidden');
  if (activeEl) activeEl.classList.remove('hidden');
  if (stateEl) stateEl.textContent = t('callInProgress');
  if (avatarEl) avatarEl.classList.remove('pulse-ring');

  callElapsedSeconds = 0;
  if (callDurationTimer) clearInterval(callDurationTimer);
  callDurationTimer = setInterval(() => {
    callElapsedSeconds += 1;
    const timerEl = document.getElementById('inAppCallTimer');
    if (timerEl) {
      const mins = String(Math.floor(callElapsedSeconds / 60)).padStart(2, '0');
      const secs = String(callElapsedSeconds % 60).padStart(2, '0');
      timerEl.textContent = `${mins}:${secs}`;
    }
  }, 1000);

  try {
    await apiCall('/api/calls/in-app/respond', {
      method: 'POST',
      body: JSON.stringify({
        call_log_id: activeInAppCall.id,
        call_sid: activeInAppCall.call_sid,
        reminder_id: activeInAppCall.reminder_id,
        status: 'answered',
      }),
    });
  } catch (_) {
    // Continue interaction smoothly
  }

  speakCallPrompt(activeInAppCall, () => {
    if (activeInAppCall) {
      listenForVoiceReply(activeInAppCall);
    }
  });
}

async function submitInAppCallResponse(response) {
  if (!activeInAppCall) return;
  const call = activeInAppCall;
  stopSpeechAndRecognition();

  try {
    const res = await apiCall('/api/calls/in-app/respond', {
      method: 'POST',
      body: JSON.stringify({
        call_log_id: call.id,
        call_sid: call.call_sid,
        reminder_id: call.reminder_id,
        status: 'completed',
        response,
        duration: callElapsedSeconds || 5,
      }),
    });

    const confirmationText = (res && res.confirmation_speech) || t('success');
    const bcp47 = (res && res.bcp47) || (call.script_data && call.script_data.bcp47) || 'en-IN';
    speakText(confirmationText, bcp47);

    const toastType = response === 'taken' ? 'success' : response === 'remind_later' ? 'info' : 'warning';
    showToast(confirmationText, toastType);

    closeInAppCallOverlay(call);

    if (typeof window.loadDashboard === 'function') {
      setTimeout(() => window.loadDashboard(), 300);
    }
    if (typeof window.loadInAppCallHistory === 'function') {
      setTimeout(() => window.loadInAppCallHistory(), 350);
    }
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  }
}

async function finishInAppAsUnanswered() {
  if (!activeInAppCall) return;
  const call = activeInAppCall;
  stopRingtone();
  stopSpeechAndRecognition();

  try {
    const res = await apiCall('/api/calls/in-app/respond', {
      method: 'POST',
      body: JSON.stringify({
        call_log_id: call.id,
        call_sid: call.call_sid,
        reminder_id: call.reminder_id,
        status: 'unanswered',
        duration: callElapsedSeconds,
      }),
    });

    showToast(
      (res && res.message) || t('callUnanswered'),
      'warning'
    );
  } catch (_) {
    showToast(t('callUnanswered'), 'warning');
  } finally {
    closeInAppCallOverlay(call);
    if (typeof window.loadDashboard === 'function') {
      setTimeout(() => window.loadDashboard(), 300);
    }
    if (typeof window.loadInAppCallHistory === 'function') {
      setTimeout(() => window.loadInAppCallHistory(), 350);
    }
  }
}

function closeInAppCallOverlay(call) {
  if (window.__inAppRingTimeout) {
    clearTimeout(window.__inAppRingTimeout);
    window.__inAppRingTimeout = null;
  }
  if (call) {
    dismissedCallSids.add(call.call_sid || String(call.id));
  }
  stopRingtone();
  stopSpeechAndRecognition();
  if (callDurationTimer) {
    clearInterval(callDurationTimer);
    callDurationTimer = null;
  }
  const overlay = document.getElementById('inAppCallOverlay');
  if (overlay) {
    overlay.classList.remove('active');
    overlay.remove();
  }
  activeInAppCall = null;
}

// ── Web Audio Ringtone ────────────────────────────────────────────────

function triggerCallVibration() {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([950, 120, 950, 120]);
    } catch (_) {}
  }
}

function stopCallVibration() {
  if (vibrationInterval) {
    clearInterval(vibrationInterval);
    vibrationInterval = null;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch (_) {}
  }
}

function startRingtone() {
  stopRingtone();
  isRingingActive = true;
  const sessionId = ++ringAudioSessionId;

  // Continuous vibration loop that runs independently until the call is lifted or closed
  triggerCallVibration();
  vibrationInterval = setInterval(triggerCallVibration, 2200);
  if (ringtoneMuted) return;

  const playMelodyChime = () => {
    if (!isRingingActive || sessionId !== ringAudioSessionId) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioCtx) audioCtx = new AudioContextClass();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const now = audioCtx.currentTime;
      // MediVox Horizon Chime: uplifting C-major 9th arpeggio + warm resolve
      const sequence = [
        [0.00, 0.42, 659.25, 0.44],
        [0.18, 0.42, 783.99, 0.44],
        [0.36, 0.44, 987.77, 0.46],
        [0.54, 0.65, 1318.51, 0.48],
        [1.05, 0.42, 1174.66, 0.44],
        [1.23, 0.42, 987.77, 0.44],
        [1.41, 0.44, 783.99, 0.46],
        [1.59, 0.85, 1046.50, 0.48],
      ];
      sequence.forEach(([offset, dur, freq, peak]) => {
        if (!isRingingActive || sessionId !== ringAudioSessionId) return;
        const osc = audioCtx.createOscillator();
        const harmonic = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        harmonic.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + offset);
        harmonic.frequency.setValueAtTime(freq * 2, now + offset);

        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.exponentialRampToValueAtTime(peak, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);

        const hGain = audioCtx.createGain();
        hGain.gain.setValueAtTime(0.22, now + offset);

        osc.connect(gain);
        harmonic.connect(hGain);
        hGain.connect(gain);
        gain.connect(audioCtx.destination);

        activeRingtoneNodes.push({ osc, harmonic, gain });
        osc.start(now + offset);
        harmonic.start(now + offset);
        osc.stop(now + offset + dur + 0.02);
        harmonic.stop(now + offset + dur + 0.02);
      });
    } catch (_) {
      // Autoplay policy may block before user gesture; UI and vibration stay active
    }
  };

  const fallbackToWebAudio = () => {
    if (!isRingingActive || sessionId !== ringAudioSessionId) return;
    callerTuneAudio = null;
    if (ringtoneInterval) return;
    playMelodyChime();
    ringtoneInterval = setInterval(playMelodyChime, 3000);
  };

  try {
    const audioEl = new Audio('/assets/medivox-caller-tune.wav');
    audioEl.loop = true;
    audioEl.volume = 1.0;
    audioEl.addEventListener('error', fallbackToWebAudio, { once: true });
    callerTuneAudio = audioEl;
    const playPromise = audioEl.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(fallbackToWebAudio);
    }
  } catch (_) {
    fallbackToWebAudio();
  }
}

function stopRingtone() {
  isRingingActive = false;
  ringAudioSessionId += 1;
  stopCallVibration();
  if (ringtoneInterval) {
    clearInterval(ringtoneInterval);
    ringtoneInterval = null;
  }
  if (activeRingtoneNodes.length) {
    activeRingtoneNodes.forEach(({ osc, harmonic, gain }) => {
      try { osc.stop(); } catch (_) {}
      try { harmonic.stop(); } catch (_) {}
      try { gain.disconnect(); } catch (_) {}
    });
    activeRingtoneNodes = [];
  }
  if (callerTuneAudio) {
    try {
      callerTuneAudio.pause();
      callerTuneAudio.currentTime = 0;
      callerTuneAudio.removeAttribute('src');
      callerTuneAudio.load();
    } catch (_) {}
    callerTuneAudio = null;
  }
  if (activeCallNotification) {
    try { activeCallNotification.close(); } catch (_) {}
    activeCallNotification = null;
  }
}

// ── Web Speech Synthesis & Recognition ────────────────────────────────

let cachedSpeechVoices = [];

function preloadSpeechVoices() {
  if (!('speechSynthesis' in window)) return;
  try {
    cachedSpeechVoices = window.speechSynthesis.getVoices() || [];
    if ('onvoiceschanged' in window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = () => {
        cachedSpeechVoices = window.speechSynthesis.getVoices() || [];
      };
    }
  } catch (_) {}
}

preloadSpeechVoices();

function cleanSpeechText(rawText, bcp47 = 'en-IN') {
  let cleaned = String(rawText || '')
    .replace(/[*_`#~|]+/g, ' ')
    .replace(/[\uD83C-\uDBFF\uDC00-\uDFFF]+/g, ' ')
    .replace(/[•✓✗📞💊🩺🆘🚨📍]+/g, ', ')
    .replace(/\s*[–—]+\s*/g, ', ')
    .replace(/\s+-\s+/g, ', ')
    .replace(/\s*\/\s*/g, ', ');

  const langPrefix = String(bcp47).split('-')[0].toLowerCase();
  if (langPrefix === 'en') {
    cleaned = cleaned
      .replace(/(\d+)\s*mg\b/gi, '$1 milligrams')
      .replace(/(\d+)\s*mcg\b/gi, '$1 micrograms')
      .replace(/(\d+)\s*ml\b/gi, '$1 milliliters')
      .replace(/\b1\s*tabs?\b/gi, '1 tablet')
      .replace(/(\d+)\s*tabs\b/gi, '$1 tablets');
  } else {
    cleaned = cleaned.replace(/(\d+)\s*(mg|mcg|ml)\b/gi, '$1 $2');
  }

  return cleaned
    .replace(/,\s*,+/g, ',')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function selectCleanSpeechVoice(bcp47 = 'en-IN') {
  const voices = cachedSpeechVoices.length
    ? cachedSpeechVoices
    : (window.speechSynthesis.getVoices() || []);
  if (!voices.length) return null;

  const targetLower = String(bcp47).toLowerCase();
  const langPrefix = targetLower.split('-')[0];
  const candidates = voices.filter((v) => (v.lang || '').toLowerCase().startsWith(langPrefix));
  if (!candidates.length) return null;

  const scoreVoice = (v) => {
    let score = 0;
    const lang = (v.lang || '').toLowerCase();
    const name = (v.name || '').toLowerCase();
    if (lang === targetLower) score += 35;
    else if (lang.endsWith('-in') || lang.endsWith('-us') || lang.endsWith('-gb')) score += 15;
    // Prefer local low-latency voices so speech starts immediately without network stream lag
    if (v.localService) score += 35;
    if (name.includes('online') || name.includes('cloud')) score -= 25;
    if (v.localService && (name.includes('natural') || name.includes('neural'))) score += 15;
    if (name.includes('google')) score += 18;
    if (name.includes('microsoft') || name.includes('aria') || name.includes('neerja')) score += 15;
    if (name.includes('espeak')) score -= 40;
    return score;
  };

  return candidates.sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
}

function speakCallPrompt(call, onEnded = null) {
  if (!call || !call.script_data) {
    if (typeof onEnded === 'function') onEnded();
    return;
  }
  speakText(call.script_data.script, call.script_data.bcp47 || 'en-IN', onEnded);
}

function speakText(text, bcp47 = 'en-IN', onEnded = null) {
  if (!text || !('speechSynthesis' in window)) {
    if (typeof onEnded === 'function') onEnded();
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const spoken = cleanSpeechText(text, bcp47);
    if (!spoken) {
      if (typeof onEnded === 'function') onEnded();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = bcp47;
    utterance.rate = 0.93;
    utterance.pitch = 1.02;

    const bestVoice = selectCleanSpeechVoice(bcp47);
    if (bestVoice) {
      utterance.voice = bestVoice;
    }

    let fired = false;
    let safetyTimer = null;
    const finish = () => {
      if (fired) return;
      fired = true;
      if (safetyTimer) clearTimeout(safetyTimer);
      if (typeof onEnded === 'function') onEnded();
    };
    safetyTimer = setTimeout(finish, 14000);
    utterance.onend = finish;
    utterance.onerror = finish;

    window.speechSynthesis.speak(utterance);
  } catch (_) {
    if (typeof onEnded === 'function') onEnded();
  }
}

function listenForVoiceReply(call, opts = {}) {
  const { retryCount = 0, forceLang = null } = opts;
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const statusEl = document.getElementById('inAppVoiceStatus');
  const speakBtn = document.getElementById('inAppSpeakReplyBtn');
  // Stop ringtone & TTS immediately so the microphone cleanly captures only user voice
  stopRingtone();
  try {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch (_) {}
  if (listenStartTimer) {
    clearTimeout(listenStartTimer);
    listenStartTimer = null;
  }

  if (!SpeechRec) {
    if (statusEl) {
      statusEl.textContent = 'Voice input unavailable in this browser. Tap a quick reply below.';
      statusEl.classList.remove('hidden');
    }
    return;
  }

  if (statusEl) {
    statusEl.textContent = 'Preparing microphone...';
    statusEl.classList.remove('hidden');
  }

  listenStartTimer = setTimeout(() => {
    if (!activeInAppCall) return;
    try {
      if (activeRecognition) {
        try { activeRecognition.abort(); } catch (_) {}
        activeRecognition = null;
      }
      const recognition = new SpeechRec();
      activeRecognition = recognition;
      const targetLang = forceLang || (call && call.script_data && call.script_data.bcp47) || 'en-IN';
      recognition.lang = targetLang;
      recognition.interimResults = true;
      recognition.maxAlternatives = 5;

      if (statusEl) {
        statusEl.textContent = t('listeningVoice') || 'Listening to your voice... Speak now.';
      }
      if (speakBtn) {
        speakBtn.textContent = '🎤 Listening... Speak Now';
      }

      let gotFinal = false;

      recognition.onresult = (event) => {
        let interimText = '';
        let finalTexts = [];
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (res.isFinal) {
            gotFinal = true;
            for (let a = 0; a < res.length; a++) {
              finalTexts.push(res[a].transcript.trim());
            }
          } else if (res[0]) {
            interimText += ` ${res[0].transcript.trim()}`;
          }
        }

        if (!gotFinal && interimText.trim()) {
          if (statusEl) statusEl.textContent = `Hearing: "${interimText.trim()}"`;
          return;
        }

        if (gotFinal && finalTexts.length) {
          let mapped = null;
          for (const alt of finalTexts) {
            mapped = mapVoiceTranscriptToResponse(alt);
            if (mapped) break;
          }
          if (!mapped) {
            mapped = mapVoiceTranscriptToResponse(finalTexts.join(' '));
          }
          const displayHeard = finalTexts[0];
          if (statusEl) statusEl.textContent = `Heard: "${displayHeard}"`;
          if (mapped) {
            submitInAppCallResponse(mapped);
          } else if (statusEl) {
            statusEl.textContent = `Heard "${displayHeard}" — say Yes/Taken, Not yet, Remind later, or Problem, or tap below.`;
          }
          if (speakBtn) speakBtn.textContent = `🎤 ${t('speakReply')}`;
        }
      };

      recognition.onerror = (event) => {
        if (!activeInAppCall) return;
        const errCode = (event && event.error) || '';
        if (errCode === 'aborted') return;
        if (errCode === 'language-not-supported' && !forceLang && targetLang !== 'en-IN') {
          listenForVoiceReply(call, { retryCount, forceLang: 'en-IN' });
          return;
        }
        if (errCode === 'no-speech' && retryCount < 1) {
          listenForVoiceReply(call, { retryCount: retryCount + 1, forceLang });
          return;
        }
        if (statusEl) {
          if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
            statusEl.textContent = 'Microphone blocked. Allow mic access in browser settings or tap below.';
          } else if (errCode === 'network') {
            statusEl.textContent = 'Speech service requires internet. Tap a quick reply below.';
          } else {
            statusEl.textContent = 'Could not hear clearly. Tap Speak Reply or choose a quick button below.';
          }
        }
        if (speakBtn) speakBtn.textContent = `🎤 ${t('speakReply')}`;
      };

      recognition.onend = () => {
        if (speakBtn) speakBtn.textContent = `🎤 ${t('speakReply')}`;
      };

      recognition.start();
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = 'Could not start microphone. Check browser mic permissions or tap below.';
        statusEl.classList.remove('hidden');
      }
      if (speakBtn) speakBtn.textContent = `🎤 ${t('speakReply')}`;
    }
  }, 220);
}

function mapVoiceTranscriptToResponse(text) {
  const s = String(text || '').toLowerCase();
  if (/(\b4\b|problem|pain|issue|sick|nausea|dizzy|stomach|trouble|help|side effect|సమస్య|నొప్పి|samasya|noppi|समस्या|दर्द|dikkat|ಸಮಸ್ಯೆ|ನೋವು|samasye)/.test(s)) return 'problem';
  if (/(\b3\b|remind|later|ten|10|snooze|after some|in a bit|తర్వాత|tarvata|taruvata|बाद|baad mein|baad me|ನಂತರ|nantara)/.test(s)) return 'remind_later';
  if (/(\b2\b|not taken|not yet|haven't|have not|\bno\b|nope|did not|didn't|missed|లేదు|లేదండి|ledu|ledhu|kaledu|नहीं|nahi|nahin|ಇಲ್ಲ|illa)/.test(s)) return 'not_taken';
  if (/(\b1\b|taken|yes|yeah|yup|yep|okay|\bok\b|took|had it|done|finished|completed|already|confirm|అవును|తీసుకున్నాను|vesukunna|teesukunna|avunu|हाँ|ले ली|ली|haan|haa|hanji|le li|le liya|kha liya|ಹೌದು|ತೆಗೆದುಕೊಂಡಿದ್ದೇನೆ|houdu|hawdu|tegondidini)/.test(s)) return 'taken';
  return null;
}

function stopSpeechAndRecognition() {
  if (listenStartTimer) {
    clearTimeout(listenStartTimer);
    listenStartTimer = null;
  }
  try {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch (_) {}
  try {
    if (activeRecognition) {
      activeRecognition.abort();
      activeRecognition = null;
    }
  } catch (_) {}
}

// ── In-App Emergency Contact Call Console ─────────────────────────────

function renderEmergencyInAppCallConsole(container, callLogs, eventId) {
  if (!container) return;
  if (!Array.isArray(callLogs) || callLogs.length === 0) {
    container.innerHTML = `<p class="empty-state">${escapeHtml(t('no_contacts'))} Caregiver notified immediately.</p>`;
    return;
  }

  container.innerHTML = callLogs.map((log, idx) => {
    const status = (log.call_status || 'initiated').toLowerCase();
    const isAnswered = Number(log.answered) === 1 || status === 'answered' || status === 'completed';
    const isUnanswered = ['unanswered', 'no-answer', 'failed'].includes(status);
    const badgeClass = isAnswered ? 'badge-success' : isUnanswered ? 'badge-danger' : 'badge-warning';
    const statusText = isAnswered ? t('callAnswered') : isUnanswered ? t('callUnanswered') : t('callRinging');

    return `
      <article class="contact-status-card" data-call-log-id="${escapeHtml(log.id)}">
        <div class="contact-status-info">
          <h3 class="contact-name">${escapeHtml(log.contact_name || `Contact ${idx + 1}`)}</h3>
          <p class="contact-phone">${escapeHtml(log.contact_phone || '--')} ${log.relationship ? `• ${escapeHtml(log.relationship)}` : ''}</p>
        </div>
        <div class="contact-status-meta">
          <span class="badge ${badgeClass} call-status-badge">${escapeHtml(statusText)}</span>
          <span class="call-status-time">${formatTime(log.ended_at || log.started_at)}</span>
          ${log.contact_phone ? `
            <a href="tel:${escapeHtml(String(log.contact_phone).replace(/[^\d+]/g, ''))}" class="btn btn-sm btn-danger mt-1" style="text-decoration:none;">
              📞 Call ${escapeHtml(log.contact_name || 'Contact')}
            </a>
          ` : ''}
          ${!isAnswered && !isUnanswered ? `
            <div class="inapp-emg-actions mt-1">
              <button type="button" class="btn btn-sm btn-success sim-emg-answer-btn" data-log-id="${escapeHtml(log.id)}" data-event-id="${escapeHtml(eventId)}" data-contact-id="${escapeHtml(log.contact_id || '')}">
                ✓ ${escapeHtml(t('simulateAnswered'))}
              </button>
              <button type="button" class="btn btn-sm btn-danger sim-emg-unanswered-btn" data-log-id="${escapeHtml(log.id)}" data-event-id="${escapeHtml(eventId)}" data-contact-id="${escapeHtml(log.contact_id || '')}">
                ✗ ${escapeHtml(t('simulateUnanswered'))}
              </button>
            </div>
          ` : ''}
        </div>
      </article>
    `;
  }).join('');

  container.querySelectorAll('.sim-emg-answer-btn').forEach((btn) => {
    btn.addEventListener('click', () => handleEmergencyInAppCallOutcome(btn.dataset, 'answered', container));
  });
  container.querySelectorAll('.sim-emg-unanswered-btn').forEach((btn) => {
    btn.addEventListener('click', () => handleEmergencyInAppCallOutcome(btn.dataset, 'unanswered', container));
  });
}

async function handleEmergencyInAppCallOutcome(dataset, outcome, container) {
  try {
    const data = await apiCall('/api/calls/in-app/emergency-respond', {
      method: 'POST',
      body: JSON.stringify({
        call_log_id: parseInt(dataset.logId, 10),
        emergency_event_id: parseInt(dataset.eventId, 10),
        contact_id: dataset.contactId ? parseInt(dataset.contactId, 10) : null,
        status: outcome,
      }),
    });

    showToast(
      (data && data.message) || (outcome === 'answered' ? t('callAnswered') : t('callUnanswered')),
      outcome === 'answered' ? 'success' : 'error'
    );

    if (dataset.eventId) {
      const refreshed = await apiCall(`/api/emergency/${dataset.eventId}/status`);
      if (refreshed && refreshed.call_logs) {
        renderEmergencyInAppCallConsole(container, refreshed.call_logs, dataset.eventId);
      }
      if (refreshed && refreshed.event && typeof window.renderEmergencyStatus === 'function') {
        window.renderEmergencyStatus(refreshed.event);
      }
    }
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  }
}

// ── In-App Call History Loader ────────────────────────────────────────

async function loadInAppCallHistory(patientId) {
  const container = document.getElementById('callHistoryList');
  if (!container) return;

  try {
    const url = patientId ? `/api/calls/${patientId}` : '/api/calls';
    const data = await apiCall(url);
    const calls = (data && data.all_calls) || [];

    if (!calls.length) {
      container.innerHTML = `<p class="empty-state">${escapeHtml(t('noData'))}</p>`;
      return;
    }

    container.innerHTML = calls.slice(0, 10).map((c) => {
      const status = (c.call_status || 'initiated').toLowerCase();
      const badgeClass =
        status === 'completed' || status === 'answered'
          ? 'badge-success'
          : ['unanswered', 'failed', 'no-answer', 'busy'].includes(status)
          ? 'badge-danger'
          : 'badge-warning';

      const title = c.call_type === 'emergency'
        ? `🆘 ${c.contact_name || 'Emergency Contact'}`
        : `💊 ${c.medicine_name || 'Medication'} (${c.dose || ''})`;

      return `
        <div class="call-history-item">
          <div class="call-history-main">
            <strong>${escapeHtml(title)}</strong>
            <small>${formatDateTime(c.started_at)} ${c.patient_response ? `• ${escapeHtml(t(c.patient_response === 'taken' ? 'taken' : c.patient_response === 'remind_later' ? 'remindLater' : c.patient_response))}` : ''}</small>
          </div>
          <span class="badge ${badgeClass}">${escapeHtml(status)}</span>
        </div>
      `;
    }).join('');
  } catch (_) {
    // Non-fatal
  }
}

window.startInAppMedicationCall = startInAppMedicationCall;
window.pollActiveInAppCalls = pollActiveInAppCalls;
window.renderEmergencyInAppCallConsole = renderEmergencyInAppCallConsole;
window.loadInAppCallHistory = loadInAppCallHistory;
window.speakText = speakText;
