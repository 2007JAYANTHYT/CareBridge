let currentPatientProfile = null;
let currentEmergencyContacts = [];
let currentCaregivers = [];
let patientNotificationTimer = null;

document.addEventListener('DOMContentLoaded', () => {
  initPatientDashboard();
});

function initPatientDashboard() {
  const user = getUserData();
  if (user && user.role === 'caregiver' && window.location.pathname.includes('patient.html')) {
    window.location.href = '/caregiver.html';
    return;
  }

  const dateEl = document.getElementById('currentDateDisplay');
  if (dateEl) {
    dateEl.textContent = new Date().toLocaleDateString(undefined, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  loadDashboard();
  setupEmergencyContactForm();
  setupCaregiverConsentForm();
  setupPatientActions();

  if (typeof setupSOSButton === 'function') {
    setupSOSButton();
  }

  if (typeof setupUploadArea === 'function') {
    setupUploadArea();
  }

  if (patientNotificationTimer) clearInterval(patientNotificationTimer);
  patientNotificationTimer = setInterval(syncPatientDashboardSilently, 10000);

  window.addEventListener('languageChanged', () => {
    loadDashboard();
  });
}

let patientTodayMedsCount = 0;
let patientRemindersCount = 0;
let patientActiveMedsCount = 0;

function updateClearAllPatientButton() {
  const btn = document.getElementById('clearAllMedsPatientBtn');
  if (!btn) return;
  const hasAny = patientTodayMedsCount > 0 || patientRemindersCount > 0 || patientActiveMedsCount > 0;
  btn.classList.toggle('hidden', !hasAny);
}

async function loadDashboard() {
  showLoading();
  try {
    const [profileRes, medsRes, remindersRes, historyRes, contactsRes, notifsRes] = await Promise.allSettled([
      apiCall('/api/patients/profile'),
      apiCall('/api/medications/today'),
      apiCall('/api/medications/reminders'),
      apiCall('/api/medications/history'),
      apiCall('/api/patients/emergency-contacts'),
      apiCall('/api/caregiver/notifications/unread')
    ]);

    let patientId = null;
    if (profileRes.status === 'fulfilled' && profileRes.value) {
      const patient = profileRes.value.patient || profileRes.value.user || profileRes.value;
      currentPatientProfile = patient;
      patientId = patient.id || patient._id;
      renderProfile(patient, profileRes.value.latest_plan);
      if (Array.isArray(profileRes.value.caregivers)) {
        currentCaregivers = profileRes.value.caregivers;
        renderCaregiverConsentList(currentCaregivers);
      }

      if (patientId && typeof loadExistingPlan === 'function') {
        loadExistingPlan(patientId).catch(() => {});
      }
      if (patientId && typeof loadInAppCallHistory === 'function') {
        loadInAppCallHistory(patientId).catch(() => {});
      }
    } else {
      const fallbackUser = getUserData();
      if (fallbackUser) {
        currentPatientProfile = fallbackUser;
        renderProfile(fallbackUser);
      }
    }

    if (patientId) {
      try {
        const activeMedsRes = await apiCall(`/api/medications/${patientId}`);
        patientActiveMedsCount = activeMedsRes && Array.isArray(activeMedsRes.medications)
          ? activeMedsRes.medications.length
          : 0;
      } catch (_) {
        patientActiveMedsCount = 0;
      }
    } else {
      patientActiveMedsCount = 0;
    }

    if (medsRes.status === 'fulfilled' && medsRes.value) {
      const meds = medsRes.value.schedule || medsRes.value.medications || [];
      patientTodayMedsCount = meds.length;
      renderTodayMedications(meds, medsRes.value.summary);
    } else {
      patientTodayMedsCount = 0;
      renderTodayMedications([]);
    }

    if (remindersRes.status === 'fulfilled' && remindersRes.value) {
      const reminders = remindersRes.value.reminders || [];
      patientRemindersCount = reminders.length;
      renderUpcomingReminders(reminders);
    } else {
      patientRemindersCount = 0;
      renderUpcomingReminders([]);
    }

    updateClearAllPatientButton();

    if (historyRes.status === 'fulfilled' && historyRes.value) {
      const history = historyRes.value.history || historyRes.value.logs || [];
      renderPatientHistoryTable(history);
    }

    if (contactsRes.status === 'fulfilled' && contactsRes.value) {
      const contacts = contactsRes.value.contacts || [];
      currentEmergencyContacts = contacts;
      renderEmergencyContacts(contacts);
    } else {
      renderEmergencyContacts([]);
    }

    if (notifsRes.status === 'fulfilled' && notifsRes.value) {
      const notifs = notifsRes.value.notifications || [];
      renderNotifications(notifs);
      updateNotificationBadge(notifs.length);
    }
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  } finally {
    hideLoading();
  }
}

function renderProfile(patient, latestPlan = null) {
  if (!patient) return;
  const name = patient.name || patient.fullName || 'Patient';

  setText('welcomeName', name);
  setText('navUserName', name);
  setText('patientName', name);
  setText('patientEmail', patient.email || '');
  setText('patientPhone', patient.phone || '');
  setText('patientBloodGroup', patient.blood_group || patient.bloodGroup || 'N/A');
  setText('patientAllergies', patient.allergies || 'None');
  setText('patientConnectionCodeDisplay', patient.connection_code || patient.connectionCode || '------');

  const plan = latestPlan || {};
  const fDate = plan.follow_up_date || patient.followUpDate;
  const fDoc = plan.doctor_name || patient.doctorName;
  const fHosp = plan.hospital_name || patient.hospitalName;

  setText('followUpDate', fDate ? formatDate(fDate) : '--');
  setText('followUpDoctor', fDoc || '--');
  setText('followUpHospital', fHosp || '--');
}

function renderTodayMedications(meds, summary = null) {
  const container = document.getElementById('todayMedsList') || document.getElementById('todayMedicationsList');
  if (!container) return;

  container.innerHTML = '';

  const total = summary ? summary.total : meds.length;
  const completed = summary
    ? summary.completed
    : meds.filter(m => ['taken', 'completed'].includes((m.status || '').toLowerCase())).length;
  const pending = summary
    ? summary.pending
    : meds.filter(m => ['pending', 'snoozed', 'calling'].includes((m.status || 'pending').toLowerCase())).length;
  const missed = summary
    ? summary.missed
    : meds.filter(m => (m.status || '').toLowerCase() === 'missed').length;

  setText('statTodayMeds', total);
  setText('statTaken', completed);
  setText('statPending', pending);
  setText('statMissed', missed);
  setText('todayMedsCount', total > 0 ? `${completed}/${total}` : '');

  if (!meds.length) {
    container.innerHTML = `<p class="empty-state">${escapeHtml(t('no_meds_today'))}</p>`;
    return;
  }

  meds.forEach(med => {
    if (typeof renderMedicationCard === 'function') {
      container.appendChild(renderMedicationCard(med));
    }
  });
}

function renderUpcomingReminders(reminders) {
  const container = document.getElementById('upcomingRemindersList') || document.getElementById('upcomingReminders');
  if (!container) return;

  container.innerHTML = '';
  if (!reminders || !reminders.length) {
    container.innerHTML = `<li class="empty-state">${escapeHtml(t('no_upcoming_reminders'))}</li>`;
    return;
  }

  reminders.slice(0, 8).forEach(rem => {
    const remId = rem.id;
    const medId = rem.medication_id || rem.medicationId || rem.id;
    const item = document.createElement('li');
    item.className = 'reminder-item';
    item.innerHTML = `
      <div class="reminder-time">
        <span class="badge badge-primary">${formatTime(rem.scheduled_time || rem.scheduledTime || rem.timing)}</span>
      </div>
      <div class="reminder-details">
        <strong>${escapeHtml(rem.medicine_name || rem.medicineName || 'Medication')}</strong>
        <p>${escapeHtml(rem.dose || '')} ${rem.retry_count > 0 ? `• Retry #${rem.retry_count}` : ''}</p>
      </div>
      <div class="reminder-actions">
        <button type="button" class="btn btn-sm btn-primary call-rem-btn" title="${escapeHtml(t('callMeNow'))}">📞</button>
        <button type="button" class="btn btn-sm btn-success confirm-rem-btn">✓</button>
      </div>
    `;

    item.querySelector('.call-rem-btn').addEventListener('click', () => {
      if (typeof startInAppMedicationCall === 'function') {
        startInAppMedicationCall({ reminderId: remId, medicationId: medId });
      }
    });
    item.querySelector('.confirm-rem-btn').addEventListener('click', () => {
      if (typeof confirmMedication === 'function') confirmMedication(remId);
    });

    container.appendChild(item);
  });
}

function renderPatientHistoryTable(history) {
  const tbody = document.getElementById('medHistoryBody');
  if (!tbody) return;

  if (!history || !history.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">${escapeHtml(t('no_history'))}</td></tr>`;
    return;
  }

  tbody.innerHTML = history.slice(0, 20).map(entry => {
    const status = (entry.status || 'pending').toLowerCase();
    const badgeClass = status === 'completed' ? 'badge-success' : status === 'missed' ? 'badge-danger' : 'badge-warning';
    const responseText = entry.patient_response || entry.call_status || '--';
    return `
      <tr>
        <td>${formatDate(entry.scheduled_time)}</td>
        <td><strong>${escapeHtml(entry.medicine_name || 'Medication')}</strong></td>
        <td>${escapeHtml(entry.dose || '--')}</td>
        <td>${formatTime(entry.scheduled_time)}</td>
        <td><span class="badge ${badgeClass}">${escapeHtml(t(status))}</span></td>
        <td>${escapeHtml(responseText)}</td>
      </tr>
    `;
  }).join('');
}

function renderEmergencyContacts(contacts) {
  const container = document.getElementById('emergencyContactsList') || document.getElementById('emergencyContacts');
  if (!container) return;

  container.innerHTML = '';
  if (!contacts || !contacts.length) {
    container.innerHTML = `<p class="empty-state">${escapeHtml(t('no_contacts'))}</p>`;
    return;
  }

  contacts.forEach(contact => {
    const contactId = contact.id || contact._id;
    const isPrimary = Number(contact.priority) === 1 || contact.isPrimary;
    const card = document.createElement('div');
    card.className = 'contact-card';
    card.dataset.contactId = contactId;

    card.innerHTML = `
      <div class="contact-info">
        <div class="contact-header">
          <strong>${escapeHtml(contact.name)}</strong>
          ${isPrimary ? `<span class="badge badge-primary">P1</span>` : `<span class="badge badge-muted">P${escapeHtml(contact.priority || 2)}</span>`}
        </div>
        <p class="contact-relation">${escapeHtml(contact.relationship || contact.relation || '')}</p>
        <a href="tel:${escapeHtml(contact.phone)}" class="contact-phone">${escapeHtml(contact.phone)}</a>
      </div>
      <div class="contact-actions">
        <button type="button" class="btn btn-sm btn-outline edit-contact-btn">${escapeHtml(t('edit'))}</button>
        <button type="button" class="btn btn-sm btn-danger delete-contact-btn">${escapeHtml(t('delete'))}</button>
      </div>
    `;

    card.querySelector('.edit-contact-btn').addEventListener('click', () => openEditContactForm(contact));
    card.querySelector('.delete-contact-btn').addEventListener('click', () => confirmDeleteContact(contactId));

    container.appendChild(card);
  });
}

function setupEmergencyContactForm() {
  const form = document.getElementById('addContactForm');
  const showBtn = document.getElementById('showAddContactBtn');
  const cancelBtn = document.getElementById('cancelContactBtn');

  if (showBtn && form) {
    showBtn.addEventListener('click', () => {
      document.getElementById('contactEditId').value = '';
      form.reset();
      form.classList.remove('hidden');
    });
  }

  if (cancelBtn && form) {
    cancelBtn.addEventListener('click', () => {
      form.reset();
      document.getElementById('contactEditId').value = '';
      form.classList.add('hidden');
    });
  }

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('contactEditId').value;
      const name = document.getElementById('contactName').value.trim();
      const phone = document.getElementById('contactPhone').value.trim();
      const relationship = document.getElementById('contactRelationship').value.trim();
      const priority = parseInt(document.getElementById('contactPriority').value, 10) || 1;

      if (!name || !phone) {
        showToast(t('requiredFieldsMissing'), 'warning');
        return;
      }

      if (editId) {
        await updateEmergencyContact(editId, { name, phone, relationship, priority });
      } else {
        await addEmergencyContact({ name, phone, relationship, priority });
      }
      form.reset();
      document.getElementById('contactEditId').value = '';
      form.classList.add('hidden');
    });
  }
}

function openEditContactForm(contact) {
  const form = document.getElementById('addContactForm');
  if (!form) return;
  document.getElementById('contactEditId').value = contact.id;
  document.getElementById('contactName').value = contact.name || '';
  document.getElementById('contactPhone').value = contact.phone || '';
  document.getElementById('contactRelationship').value = contact.relationship || '';
  document.getElementById('contactPriority').value = contact.priority || 1;
  form.classList.remove('hidden');
}

async function addEmergencyContact(contactData) {
  try {
    showLoading();
    const res = await apiCall('/api/patients/emergency-contacts', {
      method: 'POST',
      body: JSON.stringify(contactData)
    });
    if (res && res.contacts) {
      currentEmergencyContacts = res.contacts;
    } else if (res && res.contact) {
      currentEmergencyContacts.push(res.contact);
    }
    renderEmergencyContacts(currentEmergencyContacts);
    showToast(t('success'), 'success');
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  } finally {
    hideLoading();
  }
}

async function updateEmergencyContact(contactId, contactData) {
  try {
    showLoading();
    const res = await apiCall(`/api/patients/emergency-contacts/${contactId}`, {
      method: 'PUT',
      body: JSON.stringify(contactData)
    });
    if (res && res.contacts) {
      currentEmergencyContacts = res.contacts;
    }
    renderEmergencyContacts(currentEmergencyContacts);
    showToast(t('success'), 'success');
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  } finally {
    hideLoading();
  }
}

function confirmDeleteContact(contactId) {
  showModal(t('delete'), `<p>${escapeHtml(t('deleteContactConfirm'))}</p>`, async () => {
    try {
      showLoading();
      await apiCall(`/api/patients/emergency-contacts/${contactId}`, {
        method: 'DELETE'
      });
      currentEmergencyContacts = currentEmergencyContacts.filter(c => String(c.id) !== String(contactId));
      renderEmergencyContacts(currentEmergencyContacts);
      showToast(t('success'), 'success');
    } catch (err) {
      showToast(err.message || t('error'), 'error');
    } finally {
      hideLoading();
    }
  });
}

function setupCaregiverConsentForm() {
  const copyBtn = document.getElementById('copyConnectionCodeBtn');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const codeEl = document.getElementById('patientConnectionCodeDisplay');
      const code = codeEl ? codeEl.textContent.trim() : '';
      if (!code || code === '------') return;
      try {
        await navigator.clipboard.writeText(code);
        showToast(`Copied code ${code}`, 'success');
      } catch (_) {
        showToast(`Your code is ${code}`, 'info');
      }
    });
  }

  const regenBtn = document.getElementById('regenConnectionCodeBtn');
  if (regenBtn) {
    regenBtn.addEventListener('click', async () => {
      try {
        showLoading();
        const res = await apiCall('/api/patients/connection-code/regenerate', { method: 'POST' });
        if (res && res.connection_code) {
          setText('patientConnectionCodeDisplay', res.connection_code);
          showToast(`New connection code: ${res.connection_code}`, 'success');
        }
      } catch (err) {
        showToast(err.message || t('error'), 'error');
      } finally {
        hideLoading();
      }
    });
  }

  const form = document.getElementById('grantCaregiverConsentForm');
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const emailInput = document.getElementById('caregiverEmailInput');
    const caregiverEmail = emailInput ? emailInput.value.trim() : '';
    if (!caregiverEmail) {
      showToast(t('requiredFieldsMissing'), 'warning');
      return;
    }
    try {
      showLoading();
      const res = await apiCall('/api/caregiver/consent', {
        method: 'POST',
        body: JSON.stringify({ caregiverEmail, granted: true })
      });
      showToast((res && res.message) || t('consentGranted'), 'success');
      if (emailInput) emailInput.value = '';
      const listRes = await apiCall('/api/caregiver/patient-caregivers');
      if (listRes && listRes.caregivers) {
        currentCaregivers = listRes.caregivers;
        renderCaregiverConsentList(currentCaregivers);
      }
    } catch (err) {
      showToast(err.message || t('error'), 'error');
    } finally {
      hideLoading();
    }
  });
}

function renderCaregiverConsentList(caregivers) {
  const container = document.getElementById('caregiverConsentList');
  if (!container) return;
  if (!caregivers || !caregivers.length) {
    container.innerHTML = `<p class="empty-state">${escapeHtml(t('noData'))}</p>`;
    return;
  }

  container.innerHTML = caregivers.map(cg => {
    const granted = cg.status === 'active' || cg.consent_granted === 1;
    return `
      <div class="consent-row">
        <div>
          <strong>${escapeHtml(cg.caregiver_name)}</strong>
          <small class="d-block text-light">${escapeHtml(cg.caregiver_email || '')}</small>
        </div>
        <div class="flex gap-1">
          <span class="badge ${granted ? 'badge-success' : 'badge-warning'}">
            ${escapeHtml(granted ? t('consentGranted') : t('consentPending'))}
          </span>
          <button type="button" class="btn btn-sm ${granted ? 'btn-outline-danger' : 'btn-success'} toggle-consent-btn"
            data-caregiver-id="${escapeHtml(cg.caregiver_id)}"
            data-next-granted="${granted ? 'false' : 'true'}">
            ${escapeHtml(granted ? t('revokeConsent') : t('grantConsent'))}
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.toggle-consent-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const caregiver_id = parseInt(btn.dataset.caregiverId, 10);
      const granted = btn.dataset.nextGranted === 'true';
      try {
        await apiCall('/api/caregiver/consent', {
          method: 'POST',
          body: JSON.stringify({ caregiver_id, granted })
        });
        showToast(granted ? t('consentGranted') : t('consentPending'), 'success');
        const listRes = await apiCall('/api/caregiver/patient-caregivers');
        if (listRes && listRes.caregivers) {
          renderCaregiverConsentList(listRes.caregivers);
        }
      } catch (err) {
        showToast(err.message || t('error'), 'error');
      }
    });
  });
}

function renderNotifications(notifications) {
  const container = document.getElementById('notificationList') || document.getElementById('notificationsList');
  if (!container) return;

  container.innerHTML = '';
  if (!notifications || !notifications.length) {
    container.innerHTML = `<li class="empty-state">${escapeHtml(t('noNotifications'))}</li>`;
    return;
  }

  notifications.forEach(notif => {
    const notifId = notif.id;
    const isRead = Boolean(notif.is_read || notif.read);
    const el = document.createElement('li');
    el.className = `notification-item ${isRead ? 'read' : 'unread'}`;
    el.innerHTML = `
      <div class="notification-content">
        <div class="notif-title">${escapeHtml(notif.title || t('newAlert'))}</div>
        <p>${escapeHtml(notif.message || '')}</p>
        <small class="notif-time">${formatDateTime(notif.created_at || notif.createdAt)}</small>
      </div>
      ${!isRead ? `<button type="button" class="btn btn-sm btn-outline mark-read-btn mt-1">${escapeHtml(t('markRead'))}</button>` : ''}
    `;

    const markBtn = el.querySelector('.mark-read-btn');
    if (markBtn) {
      markBtn.addEventListener('click', () => markNotificationRead(notifId, el));
    }

    container.appendChild(el);
  });
}

async function markNotificationRead(notifId, element) {
  try {
    await apiCall(`/api/caregiver/notifications/${notifId}/read`, { method: 'PUT' });
    if (element) element.remove();
    pollPatientNotifications();
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  }
}

async function syncPatientDashboardSilently() {
  try {
    const pid = (currentPatientProfile && (currentPatientProfile.id || currentPatientProfile._id)) || null;
    const [medsRes, remindersRes, activeRes] = await Promise.allSettled([
      apiCall('/api/medications/today'),
      apiCall('/api/medications/reminders'),
      pid ? apiCall(`/api/medications/${pid}`) : Promise.resolve(null),
    ]);
    if (medsRes.status === 'fulfilled' && medsRes.value) {
      const meds = medsRes.value.schedule || medsRes.value.medications || [];
      patientTodayMedsCount = meds.length;
      renderTodayMedications(meds, medsRes.value.summary);
    }
    if (remindersRes.status === 'fulfilled' && remindersRes.value) {
      const reminders = remindersRes.value.reminders || [];
      patientRemindersCount = reminders.length;
      renderUpcomingReminders(reminders);
    }
    if (activeRes.status === 'fulfilled' && activeRes.value && Array.isArray(activeRes.value.medications)) {
      patientActiveMedsCount = activeRes.value.medications.length;
    }
    updateClearAllPatientButton();
  } catch (_) {}
  await pollPatientNotifications();
}

async function pollPatientNotifications() {
  try {
    const data = await apiCall('/api/caregiver/notifications/unread');
    if (data && Array.isArray(data.notifications)) {
      renderNotifications(data.notifications);
      updateNotificationBadge(data.notifications.length);
    }
  } catch (e) {
    /* silent background poll */
  }
}

function setupPatientActions() {
  const toggleHistBtn = document.getElementById('toggleHistoryBtn');
  const histContent = document.getElementById('medHistoryContent');
  if (toggleHistBtn && histContent) {
    toggleHistBtn.addEventListener('click', () => {
      histContent.classList.toggle('hidden');
    });
  }

  const clearAllBtn = document.getElementById('clearAllMedsPatientBtn');
  if (clearAllBtn) {
    clearAllBtn.addEventListener('click', () => {
      showModal(
        'Clear All Medicines?',
        '<p>This will remove all active medicines from your schedule and cancel all pending/snoozed reminders.</p>',
        async () => {
          try {
            await apiCall('/api/medications/clear-all', { method: 'DELETE' });
            showToast('All medicines cleared from schedule', 'info');
            await loadDashboard();
          } catch (err) {
            showToast(err.message || t('error'), 'error');
            return false;
          }
        }
      );
    });
  }

  const testAiCallBtn = document.getElementById('testAiCallBtn');
  if (testAiCallBtn) {
    testAiCallBtn.addEventListener('click', async () => {
      if (typeof startInAppMedicationCall !== 'function') return;
      // Pick first pending medication from today's schedule, or prompt to create a demo med
      try {
        const sched = await apiCall('/api/medications/today');
        const list = (sched && (sched.schedule || sched.medications)) || [];
        const pending = list.find(m => ['pending', 'calling', 'snoozed'].includes(m.status)) || list[0];
        if (pending) {
          await startInAppMedicationCall({
            reminderId: pending.id,
            medicationId: pending.medication_id,
          });
        } else {
          // Create a quick sample medication if patient hasn't uploaded/verified a plan yet
          const nextMin = new Date(Date.now() + 60000);
          const today = `${nextMin.getFullYear()}-${String(nextMin.getMonth() + 1).padStart(2, '0')}-${String(nextMin.getDate()).padStart(2, '0')}`;
          const h24 = nextMin.getHours();
          const h12 = String(h24 % 12 || 12).padStart(2, '0');
          const ampm = h24 >= 12 ? 'PM' : 'AM';
          const hhmm = `${h12}:${String(nextMin.getMinutes()).padStart(2, '0')} ${ampm}`;
          const created = await apiCall('/api/medications', {
            method: 'POST',
            body: JSON.stringify({
              medicine_name: 'Amoxicillin 500mg',
              dose: '1 tablet',
              timing: hhmm,
              frequency: 'After food',
              duration_days: 5,
              start_date: today,
              tz_offset_minutes: nextMin.getTimezoneOffset(),
              special_instructions: 'Take with a full glass of water after meal'
            })
          });
          if (created && created.medication) {
            await loadDashboard();
            await startInAppMedicationCall({ medicationId: created.medication.id });
          }
        }
      } catch (err) {
        showToast(err.message || t('error'), 'error');
      }
    });
  }
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

window.loadDashboard = loadDashboard;
window.renderProfile = renderProfile;
window.renderTodayMedications = renderTodayMedications;
window.renderUpcomingReminders = renderUpcomingReminders;
window.renderEmergencyContacts = renderEmergencyContacts;
window.renderNotifications = renderNotifications;
window.addEmergencyContact = addEmergencyContact;
window.currentPatientProfile = () => currentPatientProfile;
