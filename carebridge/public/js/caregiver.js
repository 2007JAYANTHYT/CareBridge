let caregiverPatients = [];
let selectedPatientId = null;
let caregiverAlertTimer = null;

document.addEventListener('DOMContentLoaded', () => {
  initCaregiverDashboard();
});

function initCaregiverDashboard() {
  const user = getUserData();
  if (user && user.role === 'patient' && window.location.pathname.includes('caregiver.html')) {
    window.location.href = '/patient.html';
    return;
  }

  if (user) {
    const cgName = document.getElementById('caregiverName');
    if (cgName) cgName.textContent = user.name || 'Caregiver';
  }

  setupCaregiverPatientLinking();
  loadCaregiverDashboard();

  if (caregiverAlertTimer) clearInterval(caregiverAlertTimer);
  caregiverAlertTimer = setInterval(pollAlerts, 15000);

  window.addEventListener('languageChanged', () => {
    loadCaregiverDashboard();
  });
}

function setupCaregiverPatientLinking() {
  const patientSelect = document.getElementById('patientSelect');
  if (patientSelect) {
    patientSelect.addEventListener('change', (e) => {
      if (e.target.value) selectPatient(e.target.value);
    });
  }

  const linkBtn = document.getElementById('linkPatientBtn');
  if (linkBtn) {
    linkBtn.addEventListener('click', openLinkPatientModal);
  }

  const addTabletBtn = document.getElementById('addTabletCaregiverBtn');
  if (addTabletBtn) {
    addTabletBtn.addEventListener('click', openAddTabletModal);
  }

  const callLangSelect = document.getElementById('caregiverPatientCallLangSelect');
  if (callLangSelect) {
    callLangSelect.addEventListener('change', async () => {
      if (!selectedPatientId) return;
      try {
        await apiCall(`/api/caregiver/patients/${selectedPatientId}/call-language`, {
          method: 'PUT',
          body: JSON.stringify({ call_language: callLangSelect.value })
        });
        showToast('Patient default call language updated!', 'success');
      } catch (err) {
        showToast(err.message || t('error'), 'error');
      }
    });
  }

  const reqConsentBtn = document.getElementById('requestConsentBtn');
  if (reqConsentBtn) {
    reqConsentBtn.addEventListener('click', () => {
      showToast('Ask the patient for their 6-character Connection Code or ask them to grant consent on their MediVox dashboard.', 'info');
    });
  }
}

function openLinkPatientModal() {
  const html = `
    <div class="form-group">
      <label for="linkMethodSelect">Connection Method</label>
      <select id="linkMethodSelect" class="form-control">
        <option value="code" selected>Patient Connection Code (Instant Access)</option>
        <option value="email">Patient Email (Send Consent Request)</option>
      </select>
    </div>
    <div class="form-group" id="linkByCodeGroup">
      <label for="linkPatientCodeInput">6-Character Patient Code</label>
      <input type="text" id="linkPatientCodeInput" class="form-control" placeholder="e.g. MVX742" maxlength="10" style="text-transform:uppercase; letter-spacing:2px; font-weight:700;" />
    </div>
    <div class="form-group hidden" id="linkByEmailGroup">
      <label for="linkPatientEmailInput">Patient Email Address</label>
      <input type="email" id="linkPatientEmailInput" class="form-control" placeholder="patient@example.com" />
    </div>
    <div class="form-group">
      <label for="linkPatientRelInput">${escapeHtml(t('relation'))}</label>
      <input type="text" id="linkPatientRelInput" class="form-control" value="Family Guardian" />
    </div>
  `;
  showModal(t('linkPatientBtn'), html, async () => {
    const method = document.getElementById('linkMethodSelect').value;
    const relationship = document.getElementById('linkPatientRelInput').value.trim();
    try {
      if (method === 'code') {
        const code = document.getElementById('linkPatientCodeInput').value.trim();
        if (!code) {
          showToast('Please enter the patient connection code', 'warning');
          return false;
        }
        const res = await apiCall('/api/caregiver/link-by-code', {
          method: 'POST',
          body: JSON.stringify({ code, relationship })
        });
        showToast((res && res.message) || t('success'), 'success');
      } else {
        const patientEmail = document.getElementById('linkPatientEmailInput').value.trim();
        if (!patientEmail) {
          showToast(t('requiredFieldsMissing'), 'warning');
          return false;
        }
        const res = await apiCall('/api/caregiver/link-patient', {
          method: 'POST',
          body: JSON.stringify({ patientEmail, relationship })
        });
        showToast((res && res.message) || t('success'), 'success');
      }
      await loadCaregiverDashboard();
    } catch (err) {
      showToast(err.message || t('error'), 'error');
      return false;
    }
  });

  const sel = document.getElementById('linkMethodSelect');
  if (sel) {
    sel.addEventListener('change', () => {
      const byCode = sel.value === 'code';
      document.getElementById('linkByCodeGroup').classList.toggle('hidden', !byCode);
      document.getElementById('linkByEmailGroup').classList.toggle('hidden', byCode);
    });
  }
}

function openAddTabletModal() {
  if (!selectedPatientId) {
    showToast('Select a connected patient first', 'warning');
    return;
  }
  const patientCallLangSelect = document.getElementById('caregiverPatientCallLangSelect');
  const defaultCallLang = (patientCallLangSelect && patientCallLangSelect.value) || 'en';
  const html = `
    <div class="form-group">
      <label for="tabletMedName">Medicine / Tablet Name</label>
      <input type="text" id="tabletMedName" class="form-control" placeholder="e.g. Metformin 500mg" required />
    </div>
    <div class="form-row">
      <div class="form-group">
        <label for="tabletDose">Dose</label>
        <input type="text" id="tabletDose" class="form-control" value="1 tablet" required />
      </div>
      <div class="form-group">
        <label for="tabletCallLanguage">AI Call Language</label>
        <select id="tabletCallLanguage" class="form-control">
          <option value="en" ${defaultCallLang === 'en' ? 'selected' : ''}>English</option>
          <option value="te" ${defaultCallLang === 'te' ? 'selected' : ''}>తెలుగు (Telugu)</option>
          <option value="hi" ${defaultCallLang === 'hi' ? 'selected' : ''}>हिंदी (Hindi)</option>
          <option value="kn" ${defaultCallLang === 'kn' ? 'selected' : ''}>ಕನ್ನಡ (Kannada)</option>
        </select>
      </div>
    </div>
    <div class="form-group">
      <label>Daily Schedule Times (12-Hour Format)</label>
      <div class="flex gap-1 flex-wrap mb-1" id="tabletSlotPresets">
        <button type="button" class="btn btn-sm btn-outline slot-toggle-btn active" data-slot="08:00 AM">Morning 8:00 AM</button>
        <button type="button" class="btn btn-sm btn-outline slot-toggle-btn" data-slot="01:00 PM">Afternoon 1:00 PM</button>
        <button type="button" class="btn btn-sm btn-outline slot-toggle-btn" data-slot="06:00 PM">Evening 6:00 PM</button>
        <button type="button" class="btn btn-sm btn-outline slot-toggle-btn" data-slot="09:00 PM">Night 9:00 PM</button>
      </div>
      <div class="flex gap-1 mb-1" style="align-items:center; flex-wrap:wrap;">
        <select id="tabletCustomHour" class="form-control" aria-label="Hour" style="width:auto; min-width:72px;">
          ${Array.from({ length: 12 }, (_, idx) => {
            const h = String(idx + 1).padStart(2, '0');
            return `<option value="${h}" ${h === '08' ? 'selected' : ''}>${h}</option>`;
          }).join('')}
        </select>
        <span>:</span>
        <select id="tabletCustomMinute" class="form-control" aria-label="Minute" style="width:auto; min-width:72px;">
          ${Array.from({ length: 60 }, (_, m) => {
            const mm = String(m).padStart(2, '0');
            return `<option value="${mm}">${mm}</option>`;
          }).join('')}
        </select>
        <select id="tabletCustomAmPm" class="form-control" aria-label="AM or PM" style="width:auto; min-width:76px;">
          <option value="AM">AM</option>
          <option value="PM">PM</option>
        </select>
        <button type="button" class="btn btn-sm btn-outline" id="addCustomTimeBtn">+ Add Time</button>
      </div>
      <input type="text" id="tabletTiming" class="form-control" value="08:00 AM" placeholder="08:00 AM, 09:00 PM" required />
    </div>
    <div class="form-row">
      <div class="form-group">
        <label for="tabletFrequency">Frequency</label>
        <input type="text" id="tabletFrequency" class="form-control" value="Once daily" />
      </div>
      <div class="form-group">
        <label for="tabletDuration">Course Duration (Days)</label>
        <input type="number" id="tabletDuration" class="form-control" min="1" max="90" value="7" />
      </div>
    </div>
    <div class="form-group">
      <label for="tabletInstructions">Special Instructions</label>
      <input type="text" id="tabletInstructions" class="form-control" placeholder="e.g. Take after food" />
    </div>
  `;

  showModal('+ Add Medicine & Schedule', html, async () => {
    const medicine_name = document.getElementById('tabletMedName').value.trim();
    const dose = document.getElementById('tabletDose').value.trim();
    const timing = document.getElementById('tabletTiming').value.trim();
    const call_language = document.getElementById('tabletCallLanguage').value;
    const frequency = document.getElementById('tabletFrequency').value.trim();
    const duration_days = parseInt(document.getElementById('tabletDuration').value, 10) || 7;
    const special_instructions = document.getElementById('tabletInstructions').value.trim();

    if (!medicine_name || !dose || !timing) {
      showToast('Medicine name, dose, and timing are required', 'warning');
      return false;
    }

    try {
      showLoading();
      const nowLocal = new Date();
      const localDate = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
      const res = await apiCall('/api/medications', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: Number(selectedPatientId),
          medicine_name,
          dose,
          timing,
          frequency,
          duration_days,
          special_instructions,
          call_language,
          start_date: localDate,
          tz_offset_minutes: nowLocal.getTimezoneOffset()
        })
      });
      showToast((res && res.message) || 'Medicine & schedule saved!', 'success');
      await selectPatient(selectedPatientId);
    } catch (err) {
      showToast(err.message || t('error'), 'error');
      return false;
    } finally {
      hideLoading();
    }
  });

  const presetsWrap = document.getElementById('tabletSlotPresets');
  const timingInput = document.getElementById('tabletTiming');
  const freqInput = document.getElementById('tabletFrequency');
  const updateFreqFromTiming = () => {
    if (!freqInput || !timingInput) return;
    const count = timingInput.value.split(/[,;]+/).map((s) => s.trim()).filter(Boolean).length;
    if (count > 0) {
      freqInput.value = count === 1 ? 'Once daily' : count === 2 ? 'Twice daily' : `${count}x daily`;
    }
  };

  if (presetsWrap && timingInput) {
    presetsWrap.querySelectorAll('.slot-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.classList.toggle('active');
        btn.classList.toggle('btn-primary');
        const activeSlots = Array.from(presetsWrap.querySelectorAll('.slot-toggle-btn.active'))
          .map((b) => b.dataset.slot);
        if (activeSlots.length) {
          timingInput.value = activeSlots.join(', ');
          updateFreqFromTiming();
        }
      });
    });
  }

  const addCustomBtn = document.getElementById('addCustomTimeBtn');
  if (addCustomBtn && timingInput) {
    addCustomBtn.addEventListener('click', () => {
      const hh = document.getElementById('tabletCustomHour')?.value || '08';
      const mm = document.getElementById('tabletCustomMinute')?.value || '00';
      const mer = document.getElementById('tabletCustomAmPm')?.value || 'AM';
      const slot = `${hh}:${mm} ${mer}`;
      const existing = timingInput.value
        .split(/[,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!existing.includes(slot)) {
        existing.push(slot);
        timingInput.value = existing.join(', ');
        updateFreqFromTiming();
      }
    });
  }
}

async function loadCaregiverDashboard() {
  showLoading();
  try {
    const [patientsRes, alertsRes, emergenciesRes] = await Promise.allSettled([
      apiCall('/api/caregiver/patients'),
      apiCall('/api/caregiver/alerts'),
      apiCall('/api/caregiver/emergencies')
    ]);

    if (patientsRes.status === 'fulfilled' && patientsRes.value) {
      caregiverPatients = patientsRes.value.patients || [];
      renderPatientList(caregiverPatients);

      if (caregiverPatients.length > 0) {
        const targetId = selectedPatientId || caregiverPatients[0].id;
        await selectPatient(targetId);
      }
    } else {
      renderPatientList([]);
    }

    if (alertsRes.status === 'fulfilled' && alertsRes.value) {
      const alerts = alertsRes.value.alerts || [];
      renderAlerts(alerts);
    } else {
      renderAlerts([]);
    }

    if (emergenciesRes.status === 'fulfilled' && emergenciesRes.value) {
      const events = emergenciesRes.value.emergencies || emergenciesRes.value.events || [];
      renderEmergencyEvents(events);
    } else {
      renderEmergencyEvents([]);
    }
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  } finally {
    hideLoading();
  }
}

function renderPatientList(patients) {
  const selectEl = document.getElementById('patientSelect');
  if (selectEl) {
    const current = selectedPatientId || selectEl.value;
    selectEl.innerHTML = `<option value="">${escapeHtml(t('select_patient_placeholder'))}</option>` +
      patients.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${escapeHtml(p.consentStatus === 'granted' ? t('consentGranted') : t('consentPending'))})</option>`).join('');
    if (current && patients.some(p => String(p.id) === String(current))) {
      selectEl.value = current;
    } else if (patients.length) {
      selectEl.value = patients[0].id;
    }
  }
}

async function selectPatient(patientId) {
  if (!patientId) return;
  selectedPatientId = patientId;

  const selectEl = document.getElementById('patientSelect');
  if (selectEl) selectEl.value = patientId;

  const patientObj = caregiverPatients.find(p => String(p.id) === String(patientId));
  const consentBanner = document.getElementById('consentSection');
  const addTabletBtn = document.getElementById('addTabletCaregiverBtn');
  const callLangSelect = document.getElementById('caregiverPatientCallLangSelect');
  const hasConsent = patientObj && patientObj.consentStatus === 'granted';

  if (patientObj) {
    renderSelectedPatientOverview(patientObj);
  }

  if (addTabletBtn) {
    addTabletBtn.classList.toggle('hidden', !hasConsent);
  }
  if (callLangSelect) {
    callLangSelect.classList.toggle('hidden', !hasConsent);
    if (patientObj && patientObj.preferred_language) {
      callLangSelect.value = patientObj.preferred_language;
    }
  }

  if (consentBanner) {
    consentBanner.classList.toggle('hidden', Boolean(hasConsent));
  }

  if (!hasConsent) {
    renderActiveScheduleRules([]);
    renderMedicationSchedule([]);
    renderAdherenceStats({ adherenceRate: 0, total: 0, taken: 0, missed: 0, snoozed: 0 });
    return;
  }

  try {
    const [medsRes, adherenceRes] = await Promise.allSettled([
      apiCall(`/api/caregiver/patients/${patientId}/medications`),
      apiCall(`/api/caregiver/patients/${patientId}/adherence`)
    ]);

    if (medsRes.status === 'fulfilled' && medsRes.value) {
      if (callLangSelect && medsRes.value.patient_call_language) {
        callLangSelect.value = medsRes.value.patient_call_language;
      }
      renderActiveScheduleRules(medsRes.value.active_medications || []);
      const meds = medsRes.value.schedule || medsRes.value.medications || [];
      const missedCalls = medsRes.value.missed_calls || [];
      renderMedicationSchedule(meds, missedCalls);
    } else {
      renderActiveScheduleRules([]);
      renderMedicationSchedule([], []);
    }

    if (adherenceRes.status === 'fulfilled' && adherenceRes.value) {
      renderAdherenceStats(adherenceRes.value);
    } else {
      renderAdherenceStats({ adherenceRate: 0, total: 0, taken: 0, missed: 0, snoozed: 0 });
    }
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  }
}

function renderSelectedPatientOverview(patient) {
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set('overviewPatientName', patient.name || '--');
  set('overviewBloodGroup', patient.blood_group || 'N/A');
  set('overviewAllergies', patient.allergies || 'None');

  const consentBadge = document.getElementById('overviewConsentBadge');
  const granted = patient.consentStatus === 'granted';
  if (consentBadge) {
    consentBadge.textContent = granted ? t('consentGranted') : t('consentPending');
    consentBadge.className = `badge ${granted ? 'badge-success' : 'badge-warning'}`;
  }
}

function renderActiveScheduleRules(activeMeds) {
  const container = document.getElementById('caregiverScheduleRules');
  if (!container) return;
  if (!Array.isArray(activeMeds) || !activeMeds.length) {
    container.innerHTML = '';
    return;
  }

  container.innerHTML = `
    <div style="margin-bottom:8px;"><strong style="font-size:0.9rem;">Active Medicine Schedule</strong></div>
    ${activeMeds.map((med) => `
      <div class="medication-card" style="justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:8px;">
        <div class="med-info">
          <div class="med-name">
            <strong>${escapeHtml(med.medicine_name)}</strong>
            <span class="badge badge-primary">${escapeHtml(med.dose || '1 tablet')}</span>
          </div>
          <div class="med-time">
            ⏰ ${escapeHtml(typeof formatTiming12Hour === 'function' ? formatTiming12Hour(med.timing || '08:00 AM') : (med.timing || '08:00 AM'))} • ${escapeHtml(med.duration_days || 7)} day(s)
            ${med.special_instructions ? ` • ${escapeHtml(med.special_instructions)}` : ''}
          </div>
        </div>
        <div class="flex gap-1" style="align-items:center;">
          <select class="form-control schedule-call-lang-select" data-med-id="${escapeHtml(med.id)}" style="width:auto; padding:4px 8px; font-size:0.82rem;">
            <option value="en" ${(med.call_language || 'en') === 'en' ? 'selected' : ''}>🗣️ English</option>
            <option value="te" ${med.call_language === 'te' ? 'selected' : ''}>🗣️ తెలుగు</option>
            <option value="hi" ${med.call_language === 'hi' ? 'selected' : ''}>🗣️ हिंदी</option>
            <option value="kn" ${med.call_language === 'kn' ? 'selected' : ''}>🗣️ ಕನ್ನಡ</option>
          </select>
          <button type="button" class="btn btn-sm btn-outline-danger remove-sched-med-btn" data-med-id="${escapeHtml(med.id)}">Remove</button>
        </div>
      </div>
    `).join('')}
  `;

  container.querySelectorAll('.schedule-call-lang-select').forEach((sel) => {
    sel.addEventListener('change', async () => {
      try {
        await apiCall(`/api/medications/${sel.dataset.medId}/call-language`, {
          method: 'PATCH',
          body: JSON.stringify({ call_language: sel.value })
        });
        showToast('Medicine call language updated!', 'success');
      } catch (err) {
        showToast(err.message || t('error'), 'error');
      }
    });
  });

  container.querySelectorAll('.remove-sched-med-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiCall(`/api/medications/${btn.dataset.medId}`, { method: 'DELETE' });
        showToast('Medicine removed from schedule', 'info');
        if (selectedPatientId) await selectPatient(selectedPatientId);
      } catch (err) {
        showToast(err.message || t('error'), 'error');
      }
    });
  });
}

function renderMedicationSchedule(meds, missedCalls = []) {
  const container = document.getElementById('caregiverMedList') || document.getElementById('medicationScheduleList');
  if (!container) return;

  container.innerHTML = '';

  if (Array.isArray(missedCalls) && missedCalls.length) {
    const missedBanner = document.createElement('div');
    missedBanner.className = 'mb-2';
    missedBanner.innerHTML = `
      <div style="margin-bottom:6px;"><strong style="font-size:0.9rem; color:#dc2626;">📵 Missed / Not Lifted Voice Calls (${missedCalls.length})</strong></div>
      ${missedCalls.slice(0, 6).map((mc) => `
        <div class="medication-card status-missed" style="margin-bottom:6px; border-left:4px solid #dc2626;">
          <div class="med-info">
            <div class="med-name">
              <span>${escapeHtml(mc.medicine_name || 'Medication')}</span>
              <span class="badge badge-danger">MISSED CALL (NOT LIFTED)</span>
            </div>
            <div class="med-time">
              📞 Ring at ${formatTime(mc.started_at || mc.scheduled_time)} • ${escapeHtml(mc.dose || '')}
            </div>
          </div>
        </div>
      `).join('')}
    `;
    container.appendChild(missedBanner);
  }

  if (!meds || !meds.length) {
    if (!missedCalls || !missedCalls.length) {
      container.innerHTML = `<p class="empty-state">${escapeHtml(t('no_patient_meds'))}</p>`;
    }
    return;
  }

  meds.forEach(med => {
    const rawStatus = (med.status || 'pending').toLowerCase();
    const status = rawStatus === 'taken' ? 'completed' : rawStatus;
    const badgeClass = status === 'completed' ? 'badge-success' : status === 'missed' ? 'badge-danger' : status === 'snoozed' ? 'badge-info' : 'badge-warning';

    const row = document.createElement('div');
    row.className = `medication-card status-${status}`;
    row.innerHTML = `
      <div class="status-strip ${status === 'completed' ? 'taken' : status}"></div>
      <div class="med-info">
        <div class="med-name">
          <span>${escapeHtml(med.medicine_name || med.medicineName)}</span>
          <span class="badge badge-primary">${escapeHtml(med.dose || '')}</span>
          <span class="badge ${badgeClass}">${escapeHtml(t(status))}</span>
        </div>
        <div class="med-time">
          ${formatTime(med.scheduled_time || med.timing)}
          ${med.takenAt ? ` • Confirmed: ${formatDateTime(med.takenAt)}` : ''}
        </div>
      </div>
    `;
    container.appendChild(row);
  });
}

function renderAdherenceStats(data) {
  const stats = (data && data.adherence) || data || {};
  const total = Number(stats.total || 0);
  const taken = Number(stats.taken || stats.completed || 0);
  const missed = Number(stats.missed || 0);
  const snoozed = Number(stats.snoozed || 0);
  const rate = stats.adherenceRate !== undefined
    ? Math.round(Number(stats.adherenceRate))
    : (total > 0 ? Math.round((taken / total) * 100) : 0);

  const takenPct = total > 0 ? Math.round((taken / total) * 100) : 0;
  const missedPct = total > 0 ? Math.round((missed / total) * 100) : 0;
  const snoozedPct = total > 0 ? Math.round((snoozed / total) * 100) : 0;

  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  const setWidth = (id, pct) => { const el = document.getElementById(id); if (el) el.style.width = `${pct}%`; };

  set('overallAdherenceScore', `${rate}%`);
  set('adherenceTakenPct', `${takenPct}% (${taken})`);
  set('adherenceMissedPct', `${missedPct}% (${missed})`);
  set('adherenceSnoozedPct', `${snoozedPct}% (${snoozed})`);

  setWidth('adherenceTakenBar', takenPct);
  setWidth('adherenceMissedBar', missedPct);
  setWidth('adherenceSnoozedBar', snoozedPct);
}

function renderAlerts(alerts) {
  const medContainer = document.getElementById('medicationAlertsList');
  const notifList = document.getElementById('notificationList');
  const unread = alerts.filter(a => !a.is_read);
  updateNotificationBadge(unread.length);

  if (medContainer) {
    const medAlerts = alerts.filter(a => !['emergency_sos', 'emergency_unanswered'].includes(a.type));
    if (!medAlerts.length) {
      medContainer.innerHTML = `<p class="empty-state">${escapeHtml(t('no_medication_alerts'))}</p>`;
    } else {
      medContainer.innerHTML = medAlerts.slice(0, 10).map(a => `
        <div class="alert ${a.type === 'medication_problem' ? 'alert-danger' : 'alert-warning'}">
          <div style="flex:1">
            <div class="flex-between">
              <strong>${escapeHtml(a.title)}</strong>
              <small>${formatDateTime(a.created_at)}</small>
            </div>
            <p class="mt-1 mb-1">${escapeHtml(a.message || '')}</p>
            ${!a.is_read ? `<button type="button" class="btn btn-sm btn-outline mark-alert-btn" data-id="${escapeHtml(a.id)}">${escapeHtml(t('markRead'))}</button>` : ''}
          </div>
        </div>
      `).join('');

      medContainer.querySelectorAll('.mark-alert-btn').forEach(btn => {
        btn.addEventListener('click', () => markAlertRead(btn.dataset.id));
      });
    }
  }

  if (notifList) {
    if (!unread.length) {
      notifList.innerHTML = `<li class="empty-state">${escapeHtml(t('no_notifications'))}</li>`;
    } else {
      notifList.innerHTML = unread.map(a => `
        <li class="notification-item unread">
          <div class="notif-title">${escapeHtml(a.title)}</div>
          <p>${escapeHtml(a.message || '')}</p>
          <small class="notif-time">${formatDateTime(a.created_at)}</small>
          <button type="button" class="btn btn-sm btn-outline mt-1 mark-alert-btn" data-id="${escapeHtml(a.id)}">${escapeHtml(t('markRead'))}</button>
        </li>
      `).join('');

      notifList.querySelectorAll('.mark-alert-btn').forEach(btn => {
        btn.addEventListener('click', () => markAlertRead(btn.dataset.id));
      });
    }
  }
}

async function markAlertRead(alertId) {
  try {
    await apiCall(`/api/caregiver/notifications/${alertId}/read`, { method: 'PUT' });
    pollAlerts();
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  }
}

function renderEmergencyEvents(events) {
  const alertsContainer = document.getElementById('emergencyAlertsList');
  const timelineContainer = document.getElementById('emergencyEventsTimeline');
  const pendingContainer = document.getElementById('pendingActionsList');

  const activeEvents = events.filter(e => e.status !== 'resolved');

  if (alertsContainer) {
    if (!activeEvents.length) {
      alertsContainer.innerHTML = `<p class="empty-state">${escapeHtml(t('no_emergency_alerts'))}</p>`;
    } else {
      alertsContainer.innerHTML = activeEvents.map(ev => {
        const hasCoords = ev.latitude !== null && ev.latitude !== undefined && ev.longitude !== null && ev.longitude !== undefined;
        const callLogs = Array.isArray(ev.call_logs) ? ev.call_logs : [];
        return `
          <div class="alert alert-danger" style="flex-direction:column;">
            <div class="flex-between w-100">
              <strong>🚨 ${escapeHtml(ev.patientName || ev.patient_name || 'Patient')}</strong>
              <span class="badge ${ev.status === 'acknowledged' ? 'badge-warning' : 'badge-danger'}">${escapeHtml(t(ev.status))}</span>
            </div>
            <small>${formatDateTime(ev.triggered_at)}</small>
            <p class="mt-1 mb-1">
              📍 ${hasCoords ? `${escapeHtml(t('locationShared'))}: ${Number(ev.latitude).toFixed(4)}, ${Number(ev.longitude).toFixed(4)}` : escapeHtml(t('locationUnavailable'))}
            </p>
            ${callLogs.length ? `
              <div class="w-100 mb-1">
                ${callLogs.map(cl => {
                  const answered = Number(cl.answered) === 1 || cl.call_status === 'answered';
                  const unanswered = ['unanswered', 'failed', 'no-answer'].includes(cl.call_status);
                  return `<span class="badge ${answered ? 'badge-success' : unanswered ? 'badge-danger' : 'badge-warning'} mr-1">
                    📞 ${escapeHtml(cl.contact_name || 'Contact')}: ${escapeHtml(cl.call_status)}
                  </span>`;
                }).join('')}
              </div>
            ` : ''}
            <div class="flex gap-1 mt-1">
              ${ev.status === 'active' ? `<button type="button" class="btn btn-sm btn-warning ack-emergency-btn" data-id="${escapeHtml(ev.id)}">${escapeHtml(t('acknowledge'))}</button>` : ''}
              <button type="button" class="btn btn-sm btn-success resolve-emergency-btn" data-id="${escapeHtml(ev.id)}">${escapeHtml(t('resolve'))}</button>
            </div>
          </div>
        `;
      }).join('');

      alertsContainer.querySelectorAll('.ack-emergency-btn').forEach(btn => {
        btn.addEventListener('click', () => acknowledgeEmergency(btn.dataset.id));
      });
      alertsContainer.querySelectorAll('.resolve-emergency-btn').forEach(btn => {
        btn.addEventListener('click', () => resolveEmergency(btn.dataset.id));
      });
    }
  }

  if (timelineContainer) {
    if (!events.length) {
      timelineContainer.innerHTML = `<p class="empty-state">${escapeHtml(t('no_emergency_events'))}</p>`;
    } else {
      timelineContainer.innerHTML = `<div class="timeline">` + events.slice(0, 10).map(ev => {
        const cls = ev.status === 'resolved' ? 'completed' : ev.status === 'acknowledged' ? 'warning' : 'danger';
        return `
          <div class="timeline-item ${cls}">
            <div class="timeline-date">${formatDateTime(ev.triggered_at)}</div>
            <div class="timeline-content">
              <strong>${escapeHtml(ev.patientName || ev.patient_name || 'Patient')}</strong>
              <span class="badge ${ev.status === 'resolved' ? 'badge-success' : 'badge-danger'} ml-1">${escapeHtml(t(ev.status))}</span>
              ${ev.resolution_notes ? `<p class="mt-1">${escapeHtml(ev.resolution_notes)}</p>` : ''}
            </div>
          </div>
        `;
      }).join('') + `</div>`;
    }
  }

  if (pendingContainer) {
    if (!activeEvents.length) {
      pendingContainer.innerHTML = `<li class="empty-state">${escapeHtml(t('no_pending_actions'))}</li>`;
    } else {
      pendingContainer.innerHTML = activeEvents.map(ev => `
        <li>🚨 Active SOS from <strong>${escapeHtml(ev.patientName || ev.patient_name || 'Patient')}</strong> (${escapeHtml(t(ev.status))})</li>
      `).join('');
    }
  }
}

async function acknowledgeEmergency(eventId) {
  try {
    showLoading();
    await apiCall(`/api/caregiver/emergencies/${eventId}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ acknowledgedAt: new Date().toISOString() })
    });
    showToast(t('acknowledged'), 'success');
    await pollAlerts();
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  } finally {
    hideLoading();
  }
}

function resolveEmergency(eventId) {
  const modalContent = `
    <div class="form-group">
      <label for="resolutionNotesInput">${escapeHtml(t('resolutionNotes'))}</label>
      <textarea id="resolutionNotesInput" class="form-control" rows="3" placeholder="Describe how the emergency was resolved..."></textarea>
    </div>
  `;

  showModal(t('resolve'), modalContent, async () => {
    const notes = document.getElementById('resolutionNotesInput').value.trim();
    try {
      showLoading();
      await apiCall(`/api/caregiver/emergencies/${eventId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          resolutionNotes: notes,
          resolvedAt: new Date().toISOString()
        })
      });
      showToast(t('resolved'), 'success');
      await pollAlerts();
    } catch (err) {
      showToast(err.message || t('error'), 'error');
      return false;
    } finally {
      hideLoading();
    }
  });
}

async function pollAlerts() {
  try {
    const [alertsRes, emergenciesRes] = await Promise.allSettled([
      apiCall('/api/caregiver/alerts'),
      apiCall('/api/caregiver/emergencies')
    ]);

    if (alertsRes.status === 'fulfilled' && alertsRes.value) {
      renderAlerts(alertsRes.value.alerts || []);
    }

    if (emergenciesRes.status === 'fulfilled' && emergenciesRes.value) {
      renderEmergencyEvents(emergenciesRes.value.emergencies || emergenciesRes.value.events || []);
    }

    if (selectedPatientId) {
      const patientObj = caregiverPatients.find(p => String(p.id) === String(selectedPatientId));
      if (patientObj && patientObj.consentStatus === 'granted') {
        const [medsRes, adherenceRes] = await Promise.allSettled([
          apiCall(`/api/caregiver/patients/${selectedPatientId}/medications`),
          apiCall(`/api/caregiver/patients/${selectedPatientId}/adherence`)
        ]);
        if (medsRes.status === 'fulfilled' && medsRes.value) {
          renderMedicationSchedule(medsRes.value.schedule || medsRes.value.medications || []);
        }
        if (adherenceRes.status === 'fulfilled' && adherenceRes.value) {
          renderAdherenceStats(adherenceRes.value);
        }
      }
    }
  } catch (_) {
    /* silent background polling */
  }
}

window.loadCaregiverDashboard = loadCaregiverDashboard;
window.renderPatientList = renderPatientList;
window.selectPatient = selectPatient;
window.renderMedicationSchedule = renderMedicationSchedule;
window.renderAdherenceStats = renderAdherenceStats;
window.renderAlerts = renderAlerts;
window.renderEmergencyEvents = renderEmergencyEvents;
window.acknowledgeEmergency = acknowledgeEmergency;
window.resolveEmergency = resolveEmergency;
window.pollAlerts = pollAlerts;
