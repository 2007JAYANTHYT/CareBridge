async function confirmMedication(medOrReminderId) {
  const cardEl = document.querySelector(`[data-medication-id="${medOrReminderId}"]`) || document.querySelector(`[data-reminder-id="${medOrReminderId}"]`);
  const btns = cardEl ? cardEl.querySelectorAll('button') : [];
  btns.forEach(b => (b.disabled = true));

  try {
    const data = await apiCall(`/api/medications/${medOrReminderId}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ takenAt: new Date().toISOString() })
    });

    if (cardEl) {
      updateMedicationStatus(cardEl, 'completed');
    }

    showToast((data && data.message) || t('medicationsUpdated'), 'success');

    if (typeof window.loadDashboard === 'function') {
      setTimeout(() => window.loadDashboard(), 400);
    }
    return data;
  } catch (err) {
    btns.forEach(b => (b.disabled = false));
    showToast(err.message || t('error'), 'error');
    throw err;
  }
}

async function remindLater(medOrReminderId) {
  const cardEl = document.querySelector(`[data-medication-id="${medOrReminderId}"]`) || document.querySelector(`[data-reminder-id="${medOrReminderId}"]`);
  const btns = cardEl ? cardEl.querySelectorAll('button') : [];
  btns.forEach(b => (b.disabled = true));

  try {
    const data = await apiCall(`/api/medications/${medOrReminderId}/remind-later`, {
      method: 'POST',
      body: JSON.stringify({ delayMinutes: 10 })
    });

    if (cardEl) {
      updateMedicationStatus(cardEl, 'snoozed');
    }

    showToast((data && data.message) || t('remindLater'), 'info');
    if (typeof window.loadDashboard === 'function') {
      setTimeout(() => window.loadDashboard(), 400);
    }
    return data;
  } catch (err) {
    btns.forEach(b => (b.disabled = false));
    showToast(err.message || t('error'), 'error');
    throw err;
  }
}

async function reportMedicationProblem(medOrReminderId) {
  const modalBody = `
    <div class="form-group">
      <label for="medProblemNotes">${escapeHtml(t('problem'))}</label>
      <textarea id="medProblemNotes" class="form-control" rows="3" placeholder="Describe the side effect or difficulty..."></textarea>
    </div>
  `;

  showModal(t('problem'), modalBody, async () => {
    const notes = document.getElementById('medProblemNotes').value.trim();
    try {
      await apiCall(`/api/medications/${medOrReminderId}/problem`, {
        method: 'POST',
        body: JSON.stringify({ notes, reportedAt: new Date().toISOString() })
      });
      showToast(t('problemReported'), 'warning');
      if (typeof window.loadDashboard === 'function') {
        setTimeout(() => window.loadDashboard(), 400);
      }
    } catch (err) {
      showToast(err.message || t('error'), 'error');
      return false;
    }
  });
}

async function loadMedicationHistory(patientId) {
  const container = document.getElementById('medicationHistoryList') || document.getElementById('medicationHistory');
  if (!container) return [];

  try {
    const endpoint = patientId ? `/api/medications/${patientId}/history` : '/api/medications/history';
    const data = await apiCall(endpoint);
    const history = Array.isArray(data) ? data : (data && (data.history || data.logs || data.medications)) || [];
    return history;
  } catch (err) {
    return [];
  }
}

function renderMedicationCard(med) {
  const reminderId = med.id;
  const medId = med.medication_id || med.id;
  const rawStatus = (med.status || 'pending').toLowerCase();
  const status = rawStatus === 'taken' ? 'completed' : rawStatus;

  const stripClass = status === 'completed' ? 'taken' : status === 'missed' ? 'missed' : status === 'snoozed' ? 'snoozed' : 'pending';
  const badgeClass = status === 'completed' ? 'badge-success' : status === 'missed' ? 'badge-danger' : status === 'snoozed' ? 'badge-info' : 'badge-warning';

  const card = document.createElement('article');
  card.className = `medication-card status-${status}`;
  card.dataset.medicationId = medId;
  card.dataset.reminderId = reminderId;
  card.dataset.status = status;

  const timingText = med.scheduled_time || med.timing || med.scheduledTime;
  const isCompleted = status === 'completed';
  const instructions = med.special_instructions || med.specialInstructions || med.instructions;

  card.innerHTML = `
    <div class="status-strip ${stripClass}"></div>
    <div class="med-info">
      <div class="med-name">
        <span>${escapeHtml(med.medicine_name || med.medicineName || med.name)}</span>
        <span class="badge badge-primary">${escapeHtml(med.dose || '')}</span>
        <span class="badge ${badgeClass} status-badge">${escapeHtml(t(status))}</span>
      </div>
      <div class="med-time">
        <strong>${escapeHtml(t('timing'))}:</strong> ${formatTime(timingText)}
        ${med.frequency ? ` • <strong>${escapeHtml(t('frequency'))}:</strong> ${escapeHtml(med.frequency)}` : ''}
      </div>
      ${instructions ? `<p class="med-instructions"><strong>${escapeHtml(t('specialInstructions'))}:</strong> ${escapeHtml(instructions)}</p>` : ''}
    </div>
    <div class="med-actions">
      <button type="button" class="btn btn-success btn-sm btn-confirm-med" ${isCompleted ? 'disabled' : ''}>
        ✓ ${escapeHtml(t('confirmTaken'))}
      </button>
      <button type="button" class="btn btn-primary btn-sm btn-call-med" ${isCompleted ? 'disabled' : ''}>
        📞 ${escapeHtml(t('callMeNow'))}
      </button>
      <button type="button" class="btn btn-outline btn-sm btn-snooze-med" ${isCompleted ? 'disabled' : ''}>
        ⏱ ${escapeHtml(t('remindLater'))}
      </button>
      <button type="button" class="btn btn-warning btn-sm btn-problem-med">
        ⚠ ${escapeHtml(t('problem'))}
      </button>
    </div>
  `;

  card.querySelector('.btn-confirm-med').addEventListener('click', () => confirmMedication(reminderId));
  card.querySelector('.btn-snooze-med').addEventListener('click', () => remindLater(reminderId));
  card.querySelector('.btn-problem-med').addEventListener('click', () => reportMedicationProblem(reminderId));
  card.querySelector('.btn-call-med').addEventListener('click', () => {
    if (typeof startInAppMedicationCall === 'function') {
      startInAppMedicationCall({ reminderId, medicationId: medId });
    }
  });

  return card;
}

function updateMedicationStatus(cardEl, status) {
  if (!cardEl) return;
  const normalized = status === 'taken' ? 'completed' : status.toLowerCase();

  cardEl.classList.remove('status-pending', 'status-completed', 'status-missed', 'status-snoozed', 'status-calling');
  cardEl.classList.add(`status-${normalized}`);
  cardEl.dataset.status = normalized;

  const strip = cardEl.querySelector('.status-strip');
  if (strip) {
    strip.className = `status-strip ${normalized === 'completed' ? 'taken' : normalized}`;
  }

  const badge = cardEl.querySelector('.status-badge');
  if (badge) {
    const badgeClass = normalized === 'completed' ? 'badge-success' : normalized === 'missed' ? 'badge-danger' : normalized === 'snoozed' ? 'badge-info' : 'badge-warning';
    badge.className = `badge ${badgeClass} status-badge`;
    badge.textContent = t(normalized);
  }

  const confirmBtn = cardEl.querySelector('.btn-confirm-med');
  const snoozeBtn = cardEl.querySelector('.btn-snooze-med');
  const callBtn = cardEl.querySelector('.btn-call-med');

  if (normalized === 'completed') {
    if (confirmBtn) confirmBtn.disabled = true;
    if (snoozeBtn) snoozeBtn.disabled = true;
    if (callBtn) callBtn.disabled = true;
  } else {
    if (confirmBtn) confirmBtn.disabled = false;
    if (snoozeBtn) snoozeBtn.disabled = normalized === 'snoozed';
    if (callBtn) callBtn.disabled = false;
  }
}

window.confirmMedication = confirmMedication;
window.remindLater = remindLater;
window.reportMedicationProblem = reportMedicationProblem;
window.loadMedicationHistory = loadMedicationHistory;
window.renderMedicationCard = renderMedicationCard;
window.updateMedicationStatus = updateMedicationStatus;
