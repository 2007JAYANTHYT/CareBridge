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

  // Poll for due scheduled in-app reminder calls every 5 seconds
  pollActiveInAppCalls();
  if (inAppCallPollTimer) clearInterval(inAppCallPollTimer);
  inAppCallPollTimer = setInterval(pollActiveInAppCalls, 5000);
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

      <div class="inapp-caller-avatar pulse-ring">🩺</div>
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

        <div class="inapp-audio-tools">
          <button type="button" class="btn btn-sm btn-outline" id="inAppReplayBtn">🔊 ${escapeHtml(t('replayAudio'))}</button>
          <button type="button" class="btn btn-sm btn-primary" id="inAppSpeakReplyBtn">🎤 ${escapeHtml(t('speakReply'))}</button>
        </div>
        <p id="inAppVoiceStatus" class="inapp-voice-status hidden"></p>

        <div class="inapp-keypad-grid">
          <button type="button" class="btn btn-success inapp-dtmf-btn" data-response="taken">
            <span class="dtmf-num">1</span>
            <span>${escapeHtml(t('medicineTaken'))}</span>
          </button>
          <button type="button" class="btn btn-warning inapp-dtmf-btn" data-response="not_taken">
            <span class="dtmf-num">2</span>
            <span>${escapeHtml(t('notTaken'))}</span>
          </button>
          <button type="button" class="btn btn-outline inapp-dtmf-btn" data-response="remind_later">
            <span class="dtmf-num">3</span>
            <span>${escapeHtml(t('remindLater'))}</span>
          </button>
          <button type="button" class="btn btn-danger inapp-dtmf-btn" data-response="problem">
            <span class="dtmf-num">4</span>
            <span>${escapeHtml(t('problem'))}</span>
          </button>
        </div>

        <button type="button" class="btn btn-ghost btn-sm mt-2" id="inAppHangupBtn">
          📵 ${escapeHtml(t('endCallNoReply'))}
        </button>
      </div>
    </div>
  `;

  overlay.classList.add('active');
  startRingtone();

  document.getElementById('inAppAnswerBtn').addEventListener('click', () => answerInAppMedicationCall());
  document.getElementById('inAppDeclineBtn').addEventListener('click', () => finishInAppAsUnanswered());
  document.getElementById('inAppReplayBtn').addEventListener('click', () => speakCallPrompt(call));
  document.getElementById('inAppSpeakReplyBtn').addEventListener('click', () => listenForVoiceReply(call));
  document.getElementById('inAppHangupBtn').addEventListener('click', () => finishInAppAsUnanswered());

  overlay.querySelectorAll('.inapp-dtmf-btn').forEach((btn) => {
    btn.addEventListener('click', () => submitInAppCallResponse(btn.dataset.response));
  });
}

async function answerInAppMedicationCall() {
  if (!activeInAppCall) return;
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

  speakCallPrompt(activeInAppCall);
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

function startRingtone() {
  stopRingtone();
  if (ringtoneMuted) return;

  const playChime = () => {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioCtx) audioCtx = new AudioContextClass();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const now = audioCtx.currentTime;
      [440, 523.25].forEach((freq, i) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.18);
        gain.gain.setValueAtTime(0.001, now + i * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.18 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.18 + 0.3);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + i * 0.18);
        osc.stop(now + i * 0.18 + 0.32);
      });
    } catch (_) {
      // Autoplay policy may block before user gesture; UI stays active
    }
  };

  playChime();
  ringtoneInterval = setInterval(playChime, 2200);
}

function stopRingtone() {
  if (ringtoneInterval) {
    clearInterval(ringtoneInterval);
    ringtoneInterval = null;
  }
}

// ── Web Speech Synthesis & Recognition ────────────────────────────────

function speakCallPrompt(call) {
  if (!call || !call.script_data) return;
  speakText(call.script_data.script, call.script_data.bcp47 || 'en-IN');
}

function speakText(text, bcp47 = 'en-IN') {
  if (!text || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = bcp47;
    utterance.rate = 0.95;

    const voices = window.speechSynthesis.getVoices();
    if (voices && voices.length) {
      const langPrefix = bcp47.split('-')[0].toLowerCase();
      const exactMatch = voices.find((v) => v.lang.toLowerCase() === bcp47.toLowerCase());
      const prefixMatch = voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
      if (exactMatch || prefixMatch) {
        utterance.voice = exactMatch || prefixMatch;
      }
    }

    window.speechSynthesis.speak(utterance);
  } catch (_) {
    // Graceful fallback to on-screen transcript
  }
}

function listenForVoiceReply(call) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const statusEl = document.getElementById('inAppVoiceStatus');

  if (!SpeechRec) {
    if (statusEl) {
      statusEl.textContent = 'Voice input unavailable in this browser. Please tap options 1–4 below.';
      statusEl.classList.remove('hidden');
    }
    return;
  }

  try {
    if (activeRecognition) {
      activeRecognition.abort();
    }
    const recognition = new SpeechRec();
    activeRecognition = recognition;
    recognition.lang = (call && call.script_data && call.script_data.bcp47) || 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 3;

    if (statusEl) {
      statusEl.textContent = t('listeningVoice');
      statusEl.classList.remove('hidden');
    }

    recognition.onresult = (event) => {
      const transcript = Array.from(event.results[0])
        .map((r) => r.transcript.toLowerCase())
        .join(' ');

      if (statusEl) {
        statusEl.textContent = `Heard: "${transcript}"`;
      }

      const mapped = mapVoiceTranscriptToResponse(transcript);
      if (mapped) {
        submitInAppCallResponse(mapped);
      } else if (statusEl) {
        statusEl.textContent = `Heard "${transcript}" — please tap 1, 2, 3, or 4.`;
      }
    };

    recognition.onerror = (evt) => {
      if (statusEl) {
        statusEl.textContent = `Mic error (${evt.error}). Please tap 1–4 below.`;
      }
    };

    recognition.start();
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = 'Voice input could not start. Please tap 1–4 below.';
      statusEl.classList.remove('hidden');
    }
  }
}

function mapVoiceTranscriptToResponse(text) {
  const s = String(text || '').toLowerCase();
  if (/(\b4\b|problem|pain|issue|sick|trouble|help|సమస్య|समस्या|ಸಮಸ್ಯೆ)/.test(s)) return 'problem';
  if (/(\b3\b|remind|later|ten|10|snooze|తర్వాత|बाद|ನಂತರ)/.test(s)) return 'remind_later';
  if (/(\b2\b|not taken|no|did not|didn't|missed|లేదు|नहीं|ಇಲ್ಲ)/.test(s)) return 'not_taken';
  if (/(\b1\b|taken|yes|took|done|confirm|తీసుకున్నాను|ली|ತೆಗೆದುಕೊಂಡಿದ್ದೇನೆ)/.test(s)) return 'taken';
  return null;
}

function stopSpeechAndRecognition() {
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
