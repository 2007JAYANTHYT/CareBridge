let sosCountdownTimer = null;
let sosPollingTimer = null;
let activeEmergencyId = null;
let sosRemainingSeconds = 3;

document.addEventListener('DOMContentLoaded', () => {
  setupSOSButton();
  if (window.location.pathname.includes('emergency.html')) {
    loadEmergencyPageData();
  }
});

function setupSOSButton() {
  const sosSelectors = ['#sosButton', '#bigSosButton', '#sosBtn', '.sos-button', '[data-action="activate-sos"]'];
  sosSelectors.forEach(selector => {
    document.querySelectorAll(selector).forEach(btn => {
      if (btn.dataset.sosBound) return;
      btn.dataset.sosBound = 'true';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        activateSOS();
      });
    });
  });

  const cancelBtn = document.getElementById('cancelSosBtn');
  if (cancelBtn && !cancelBtn.dataset.sosBound) {
    cancelBtn.dataset.sosBound = 'true';
    cancelBtn.addEventListener('click', (e) => {
      e.preventDefault();
      cancelSOS();
    });
  }

  const call112Btn = document.getElementById('call112Btn');
  if (call112Btn && !call112Btn.dataset.sosBound) {
    call112Btn.dataset.sosBound = 'true';
    call112Btn.addEventListener('click', (e) => {
      e.preventDefault();
      callEmergencyServices();
    });
  }
}

async function loadEmergencyPageData() {
  try {
    const [contactsRes, eventsRes] = await Promise.allSettled([
      apiCall('/api/patients/emergency-contacts'),
      apiCall('/api/emergency')
    ]);

    if (contactsRes.status === 'fulfilled' && contactsRes.value && Array.isArray(contactsRes.value.contacts)) {
      const contactListEl = document.getElementById('contactStatusList');
      if (contactListEl && contactsRes.value.contacts.length) {
        contactListEl.innerHTML = contactsRes.value.contacts.map((c, idx) => `
          <article class="contact-status-card" id="contactStatus${idx + 1}">
            <div class="contact-status-info">
              <h3 class="contact-name">${escapeHtml(c.name)}</h3>
              <p class="contact-phone">${escapeHtml(c.phone)} ${c.relationship ? `• ${escapeHtml(c.relationship)}` : ''}</p>
            </div>
            <div class="contact-status-meta">
              <span class="badge badge-muted call-status-badge">${escapeHtml(t('status_standby'))}</span>
              <span class="call-status-time">--</span>
            </div>
          </article>
        `).join('');
      }
    }

    if (eventsRes.status === 'fulfilled' && eventsRes.value && Array.isArray(eventsRes.value.events)) {
      renderEmergencyTimeline(eventsRes.value.events);
      const activeEv = eventsRes.value.events.find(e => ['active', 'acknowledged'].includes(e.status));
      if (activeEv) {
        activeEmergencyId = activeEv.id;
        renderEmergencyStatus(activeEv);
        if (activeEv.call_logs && typeof renderEmergencyInAppCallConsole === 'function') {
          renderEmergencyInAppCallConsole(document.getElementById('contactStatusList'), activeEv.call_logs, activeEv.id);
        }
        startEmergencyStatusPolling(activeEv.id);
      }
    }
  } catch (_) {
    // Non-fatal
  }
}

function activateSOS() {
  if (sosCountdownTimer) return;

  sosRemainingSeconds = 3;
  renderCountdownUI(sosRemainingSeconds);

  sosCountdownTimer = setInterval(async () => {
    sosRemainingSeconds -= 1;
    if (sosRemainingSeconds > 0) {
      updateCountdownDisplay(sosRemainingSeconds);
    } else {
      clearInterval(sosCountdownTimer);
      sosCountdownTimer = null;
      await dispatchEmergencySOS();
    }
  }, 1000);
}

function cancelSOS() {
  if (sosCountdownTimer) {
    clearInterval(sosCountdownTimer);
    sosCountdownTimer = null;
  }

  const inlineCountdown = document.getElementById('sosCountdown');
  if (inlineCountdown) inlineCountdown.classList.add('hidden');

  const overlay = document.getElementById('sosCountdownOverlay');
  if (overlay) {
    overlay.classList.remove('active');
    overlay.remove();
  }

  showToast(t('sosCancelled'), 'info');
}

function getLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve({ latitude: null, longitude: null, available: false, reason: 'Geolocation unsupported' });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          available: true
        });
      },
      (err) => {
        resolve({
          latitude: null,
          longitude: null,
          available: false,
          reason: err.message || 'Location denied'
        });
      },
      { enableHighAccuracy: true, timeout: 4000, maximumAge: 10000 }
    );
  });
}

async function dispatchEmergencySOS() {
  updateCountdownStatus(t('loading'));

  const location = await getLocation();

  try {
    const payload = {
      latitude: location.latitude,
      longitude: location.longitude,
      location_accuracy: location.accuracy || null
    };

    const data = await apiCall('/api/emergency/sos', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    const overlay = document.getElementById('sosCountdownOverlay');
    if (overlay) overlay.remove();
    const inlineCountdown = document.getElementById('sosCountdown');
    if (inlineCountdown) inlineCountdown.classList.add('hidden');

    const event = (data && data.event) || {
      id: Date.now(),
      status: 'active',
      latitude: location.latitude,
      longitude: location.longitude
    };

    const callLogs = (data && data.call_logs) || [];
    activeEmergencyId = event.id;

    renderEmergencyStatus({ ...event, call_logs: callLogs });

    const contactStatusList = document.getElementById('contactStatusList');
    if (contactStatusList && typeof renderEmergencyInAppCallConsole === 'function') {
      renderEmergencyInAppCallConsole(contactStatusList, callLogs, event.id);
    }

    const locTextEl = document.getElementById('locationStatusText');
    const locCoordsEl = document.getElementById('locationCoordsText');
    if (locTextEl) {
      locTextEl.textContent = location.available ? t('locationShared') : t('locationUnavailable');
    }
    if (locCoordsEl && location.available) {
      locCoordsEl.textContent = `${Number(location.latitude).toFixed(5)}, ${Number(location.longitude).toFixed(5)}`;
      locCoordsEl.classList.remove('hidden');
    }

    showToast(t('sosActivated'), 'error');
    if (typeof speakText === 'function') {
      speakText('Emergency SOS activated. Calling your registered emergency contacts and notifying your caregiver.', 'en-IN');
    }

    if (activeEmergencyId) {
      startEmergencyStatusPolling(activeEmergencyId);
    }

    const firstContact = Array.isArray(callLogs) ? callLogs.find(c => c && c.contact_phone) : null;
    const targetDial = (firstContact && firstContact.contact_phone) ? String(firstContact.contact_phone).replace(/[^\d+]/g, '') : '112';
    if (typeof window !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')) {
      try {
        window.location.href = `tel:${targetDial}`;
      } catch (_) {}
    }

    if (!window.location.pathname.includes('emergency.html') && typeof window.showToast === 'function') {
      showToast(`Emergency SOS active! Calling ${firstContact ? firstContact.contact_name : '112'}...`, 'error');
    }
  } catch (err) {
    const overlay = document.getElementById('sosCountdownOverlay');
    if (overlay) overlay.remove();
    showToast(err.message || t('error'), 'error');
  }
}

function renderCountdownUI(seconds) {
  let overlay = document.getElementById('sosCountdownOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'sosCountdownOverlay';
    overlay.className = 'modal-overlay active sos-overlay';
    document.body.appendChild(overlay);
  }

  overlay.innerHTML = `
    <div class="modal sos-countdown-modal">
      <div class="sos-pulse-ring">
        <span id="sosCountdownNumber" class="sos-countdown-number">${seconds}</span>
      </div>
      <h3>${escapeHtml(t('emergencySOS'))}</h3>
      <p id="sosCountdownText">${escapeHtml(t('sosCountdown'))} ${seconds}s...</p>
      <div class="sos-countdown-actions">
        <button type="button" class="btn btn-outline btn-lg" id="sosOverlayCancelBtn">${escapeHtml(t('cancelSOS'))}</button>
        <button type="button" class="btn btn-danger btn-lg" id="sosOverlayCall112Btn">${escapeHtml(t('callEmergency112'))}</button>
      </div>
    </div>
  `;

  overlay.classList.add('active');
  document.getElementById('sosOverlayCancelBtn').addEventListener('click', cancelSOS);
  document.getElementById('sosOverlayCall112Btn').addEventListener('click', callEmergencyServices);
}

function updateCountdownDisplay(seconds) {
  const numEl = document.getElementById('sosCountdownNumber');
  const textEl = document.getElementById('sosCountdownText');
  if (numEl) numEl.textContent = seconds;
  if (textEl) textEl.textContent = `${t('sosCountdown')} ${seconds}s...`;
}

function updateCountdownStatus(statusText) {
  const textEl = document.getElementById('sosCountdownText');
  if (textEl) textEl.textContent = statusText;
}

function renderEmergencyStatus(event) {
  if (!event) return;

  const sosActiveBanner = document.getElementById('sosActive');
  if (sosActiveBanner) {
    sosActiveBanner.classList.remove('hidden');
  }

  let container = document.getElementById('emergencyStatusContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'emergencyStatusContainer';
    container.className = 'emergency-status-banner container mt-2';
    const main = document.querySelector('main') || document.body;
    main.prepend(container);
  }

  const locAvailable = event.latitude !== null && event.latitude !== undefined && event.longitude !== null && event.longitude !== undefined;
  const eventState = (event.status || 'active').toLowerCase();
  const stateLabel = eventState === 'resolved'
    ? t('resolved')
    : eventState === 'acknowledged'
      ? t('acknowledged')
      : t('sosActivated');

  const callLogs = Array.isArray(event.call_logs) ? event.call_logs : [];

  container.innerHTML = `
    <div class="sos-status-banner status-${escapeHtml(eventState)}">
      <div style="flex:1">
        <div class="flex gap-2 mb-1">
          <strong class="text-danger">🆘 ${escapeHtml(stateLabel)}</strong>
          <span class="badge ${eventState === 'resolved' ? 'badge-success' : 'badge-danger'}">${escapeHtml(stateLabel)}</span>
        </div>
        <p class="mb-1">
          📍 ${locAvailable ? `${escapeHtml(t('locationShared'))} (${Number(event.latitude).toFixed(4)}, ${Number(event.longitude).toFixed(4)})` : escapeHtml(t('locationUnavailable'))}
          ${event.caregiverNotified ? ' • ✓ Caregiver alerted' : ''}
        </p>
        <div id="inlineEmergencyCallConsole" class="mt-2"></div>
      </div>
      <div class="flex-col gap-1">
        <button type="button" class="btn btn-danger btn-sm" id="bannerCall112Btn">${escapeHtml(t('callEmergency112'))}</button>
        ${eventState === 'resolved' ? `<button type="button" class="btn btn-outline btn-sm" id="dismissEmergencyBannerBtn">${escapeHtml(t('close'))}</button>` : ''}
      </div>
    </div>
  `;

  container.style.display = 'block';
  document.getElementById('bannerCall112Btn').addEventListener('click', callEmergencyServices);

  if (callLogs.length && typeof renderEmergencyInAppCallConsole === 'function' && !window.location.pathname.includes('emergency.html')) {
    renderEmergencyInAppCallConsole(document.getElementById('inlineEmergencyCallConsole'), callLogs, event.id);
  }

  const dismissBtn = document.getElementById('dismissEmergencyBannerBtn');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      container.style.display = 'none';
      stopEmergencyPolling();
    });
  }
}

function renderEmergencyTimeline(events) {
  const container = document.getElementById('emergencyTimelineList');
  if (!container) return;

  if (!events || !events.length) {
    container.innerHTML = `<p class="empty-state">${escapeHtml(t('no_past_emergencies'))}</p>`;
    return;
  }

  container.innerHTML = `<div class="timeline">` + events.map(ev => {
    const status = (ev.status || 'active').toLowerCase();
    const cls = status === 'resolved' ? 'completed' : status === 'acknowledged' ? 'warning' : 'danger';
    return `
      <div class="timeline-item ${cls}">
        <div class="timeline-date">${formatDateTime(ev.triggered_at)}</div>
        <div class="timeline-content">
          <div class="flex-between">
            <strong>Emergency SOS #${ev.id}</strong>
            <span class="badge ${status === 'resolved' ? 'badge-success' : status === 'acknowledged' ? 'badge-warning' : 'badge-danger'}">${escapeHtml(t(status))}</span>
          </div>
          ${ev.resolution_notes ? `<p class="mt-1">${escapeHtml(ev.resolution_notes)}</p>` : ''}
        </div>
      </div>
    `;
  }).join('') + `</div>`;
}

function callEmergencyServices() {
  try {
    window.location.href = 'tel:112';
  } catch (_) {}
  showToast('Initiating direct call to 112 Emergency Services...', 'error');
}

function startEmergencyStatusPolling(eventId) {
  stopEmergencyPolling();
  sosPollingTimer = setInterval(async () => {
    try {
      const data = await apiCall(`/api/emergency/${eventId}/status`);
      const event = data && data.event;
      if (event) {
        renderEmergencyStatus(event);
        const contactStatusList = document.getElementById('contactStatusList');
        if (contactStatusList && Array.isArray(data.call_logs) && typeof renderEmergencyInAppCallConsole === 'function') {
          renderEmergencyInAppCallConsole(contactStatusList, data.call_logs, event.id);
        }
        if ((event.status || '').toLowerCase() === 'resolved') {
          stopEmergencyPolling();
        }
      }
    } catch (_) {
      /* silent poll failure */
    }
  }, 5000);
}

function stopEmergencyPolling() {
  if (sosPollingTimer) {
    clearInterval(sosPollingTimer);
    sosPollingTimer = null;
  }
}

window.activateSOS = activateSOS;
window.cancelSOS = cancelSOS;
window.getLocation = getLocation;
window.renderEmergencyStatus = renderEmergencyStatus;
window.callEmergencyServices = callEmergencyServices;
window.setupSOSButton = setupSOSButton;
window.stopEmergencyPolling = stopEmergencyPolling;
