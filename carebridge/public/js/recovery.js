let currentRecoveryPlan = null;

document.addEventListener('DOMContentLoaded', () => {
  setupUploadArea();
  setupRecoveryPageControls();

  const user = typeof getUserData === 'function' ? getUserData() : null;
  if (user) {
    loadExistingPlan(user.patient_id || user.id || user._id);
  }
});

function setupUploadArea() {
  const dropZone = document.getElementById('uploadArea') || document.getElementById('dropZone');
  const fileInput = document.getElementById('recoveryFileInput') || document.getElementById('prescriptionFile') || document.getElementById('fileInput');

  if (!dropZone && !fileInput) return;

  if (dropZone && fileInput && !dropZone.dataset.uploadBound) {
    dropZone.dataset.uploadBound = 'true';
    dropZone.addEventListener('click', (e) => {
      if (e.target !== fileInput) {
        fileInput.click();
      }
    });

    ['dragenter', 'dragover'].forEach(evtName => {
      dropZone.addEventListener(evtName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach(evtName => {
      dropZone.addEventListener(evtName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.remove('drag-over');
      });
    });

    dropZone.addEventListener('drop', (e) => {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length > 0) {
        handleSelectedRecoveryFile(files[0]);
      }
    });
  }

  if (fileInput && !fileInput.dataset.uploadBound) {
    fileInput.dataset.uploadBound = 'true';
    fileInput.addEventListener('change', (e) => {
      const files = e.target.files;
      if (files && files.length > 0) {
        handleSelectedRecoveryFile(files[0]);
      }
    });
  }
}

function handleSelectedRecoveryFile(file) {
  const allowedTypes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'text/plain'];
  const allowedExts = ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.txt'];
  const fileNameLower = (file.name || '').toLowerCase();
  const hasAllowedExt = allowedExts.some(ext => fileNameLower.endsWith(ext));

  if (!allowedTypes.includes(file.type) && !hasAllowedExt) {
    showToast(t('invalidFileType'), 'error');
    return;
  }

  const maxSize = 10 * 1024 * 1024;
  if (file.size > maxSize) {
    showToast(t('fileTooLarge'), 'error');
    return;
  }

  uploadRecovery(file);
}

async function uploadRecovery(file) {
  if (!file) return;

  const formData = new FormData();
  formData.append('prescription', file);

  const user = typeof getUserData === 'function' ? getUserData() : null;
  if (user && (user.patient_id || user.id)) {
    formData.append('patient_id', user.patient_id || user.id);
  }

  showLoading();
  try {
    const data = await apiCall('/api/recovery/upload', {
      method: 'POST',
      body: formData
    });

    const plan = (data && data.plan) || data;
    currentRecoveryPlan = plan;
    renderExtractedPlan(plan);
    showToast((data && data.message) || t('success'), 'success');
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  } finally {
    hideLoading();
  }
}

function renderExtractedPlan(plan) {
  if (!plan) return;
  currentRecoveryPlan = plan;

  const extracted = plan.extracted_data || {};
  const isVerified = Boolean(plan.verified === 1 || plan.verified === true);
  const medications = Array.isArray(plan.medications) && plan.medications.length
    ? plan.medications
    : Array.isArray(extracted.medications)
    ? extracted.medications
    : [];
  const warningSigns = Array.isArray(plan.warning_signs) && plan.warning_signs.length
    ? plan.warning_signs
    : Array.isArray(extracted.warning_signs)
    ? extracted.warning_signs
    : [];

  const doctorName = plan.doctor_name || extracted.doctor_name || '--';
  const hospitalName = plan.hospital_name || extracted.hospital_name || '--';
  const dischargeDate = plan.discharge_date || extracted.discharge_date || '';
  const followUpDate = plan.follow_up_date || extracted.follow_up_date || '';

  // 1. Update Patient Dashboard preview (#recoveryPlanDisplay)
  const previewDisplay = document.getElementById('recoveryPlanDisplay');
  const summaryMeta = document.getElementById('planSummaryMeta');
  const verifyBtn = document.getElementById('verifyPlanBtn');

  if (previewDisplay && summaryMeta) {
    previewDisplay.classList.remove('hidden');
    summaryMeta.innerHTML = `
      <div class="plan-preview-header">
        <span class="badge ${isVerified ? 'badge-success' : 'badge-warning'}">
          ${escapeHtml(isVerified ? t('verified') : t('unverified'))}
        </span>
        <small>${escapeHtml(plan.original_file || '')}</small>
      </div>
      <div class="plan-preview-grid mt-2">
        <p><strong>${escapeHtml(t('doctorName'))}:</strong> ${escapeHtml(doctorName)}</p>
        <p><strong>${escapeHtml(t('hospitalName'))}:</strong> ${escapeHtml(hospitalName)}</p>
        <p><strong>${escapeHtml(t('followUpDate'))}:</strong> ${followUpDate ? formatDate(followUpDate) : '--'}</p>
        <p><strong>${escapeHtml(t('todayMedications'))}:</strong> ${medications.length}</p>
      </div>
      ${medications.length ? `
        <ul class="plan-med-preview-list">
          ${medications.map(m => `<li>💊 <strong>${escapeHtml(m.medicine_name || m.name)}</strong> — ${escapeHtml(m.dose)} (${escapeHtml(typeof formatTiming12Hour === 'function' ? formatTiming12Hour(m.timing) : m.timing)})</li>`).join('')}
        </ul>
      ` : ''}
      ${warningSigns.length ? `
        <ul class="warning-signs-list mt-2">
          ${warningSigns.map(w => `<li>⚠ ${escapeHtml(w)}</li>`).join('')}
        </ul>
      ` : ''}
    `;

    if (verifyBtn) {
      if (isVerified) {
        verifyBtn.classList.add('hidden');
      } else {
        verifyBtn.classList.remove('hidden');
        verifyBtn.onclick = () => verifyPlan(plan.id);
      }
    }
  }

  // 2. Update Recovery Detail Page (recovery.html)
  const planDateDisplay = document.getElementById('planDateDisplay');
  const planStatusBadge = document.getElementById('planStatusBadge');
  const docPreviewContent = document.getElementById('docPreviewContent');
  const doctorInput = document.getElementById('doctorNameInput');
  const hospitalInput = document.getElementById('hospitalNameInput');
  const dischargeInput = document.getElementById('dischargeDateInput');
  const followUpInput = document.getElementById('followUpDateInput');
  const medsTbody = document.getElementById('medicationsTableBody');
  const warningUl = document.getElementById('warningSigns');
  const checklistDiv = document.getElementById('verificationChecklist');
  const verifyAllBtn = document.getElementById('verifyAllBtn');

  if (planDateDisplay) planDateDisplay.textContent = formatDate(plan.created_at || dischargeDate);
  if (planStatusBadge) {
    planStatusBadge.textContent = isVerified ? `${t('verified')} ✓` : t('unverified');
    planStatusBadge.className = `badge ${isVerified ? 'badge-success' : 'badge-warning'}`;
  }
  if (docPreviewContent && plan.original_file) {
    const ext = plan.original_file.split('.').pop().toLowerCase();
    if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
      docPreviewContent.innerHTML = `<img src="/uploads/${escapeHtml(plan.original_file)}" alt="Uploaded Prescription" style="max-height:360px;margin:auto;border-radius:8px;" />`;
    } else if (ext === 'pdf') {
      docPreviewContent.innerHTML = `<p>📄 <strong>${escapeHtml(plan.original_file)}</strong></p><a href="/uploads/${escapeHtml(plan.original_file)}" target="_blank" class="btn btn-sm btn-outline mt-1">Open PDF</a>`;
    } else {
      docPreviewContent.innerHTML = `<p>📄 <strong>${escapeHtml(plan.original_file)}</strong> (Uploaded Document)</p>`;
    }
  }

  if (doctorInput) doctorInput.value = doctorName !== '--' ? doctorName : '';
  if (hospitalInput) hospitalInput.value = hospitalName !== '--' ? hospitalName : '';
  if (dischargeInput) dischargeInput.value = formatInputDate(dischargeDate);
  if (followUpInput) followUpInput.value = formatInputDate(followUpDate);

  if (medsTbody && medications.length) {
    medsTbody.innerHTML = medications.map(m => buildMedicationRowHtml(m, isVerified)).join('');
    bindRemoveRowButtons(medsTbody);
  }

  if (warningUl && warningSigns.length) {
    warningUl.innerHTML = warningSigns.map(w => `<li class="warning-sign-item">⚠ ${escapeHtml(w)}</li>`).join('');
  }

  if (checklistDiv && medications.length) {
    checklistDiv.innerHTML = medications.map((m, idx) => `
      <label class="checkbox-item">
        <input type="checkbox" class="med-verify-checkbox" ${isVerified ? 'checked disabled' : ''} data-idx="${idx}">
        <span>I confirm <strong>${escapeHtml(m.medicine_name || m.name)}</strong> (${escapeHtml(m.dose || '')}, ${escapeHtml(typeof formatTiming12Hour === 'function' && m.timing ? formatTiming12Hour(m.timing) : (m.timing || ''))}) instructions match my prescription</span>
      </label>
    `).join('');
  }

  if (verifyAllBtn) {
    if (isVerified) {
      verifyAllBtn.disabled = true;
      verifyAllBtn.textContent = `${t('verified')} ✓`;
    } else {
      verifyAllBtn.disabled = false;
      verifyAllBtn.onclick = () => verifyPlanFromDetailPage(plan.id);
    }
  }
}

function buildMedicationRowHtml(m = {}, readonly = false) {
  const ro = readonly ? 'readonly' : '';
  const formattedTiming = typeof formatTiming12Hour === 'function' && m.timing
    ? formatTiming12Hour(m.timing)
    : (m.timing || '');
  return `
    <tr>
      <td><input type="text" class="form-control med-input-name" value="${escapeHtml(m.medicine_name || m.name || '')}" placeholder="Medicine name" ${ro}></td>
      <td><input type="text" class="form-control med-input-dose" value="${escapeHtml(m.dose || '')}" placeholder="1 tablet" ${ro}></td>
      <td><input type="text" class="form-control med-input-timing" value="${escapeHtml(formattedTiming)}" placeholder="08:00 AM, 08:00 PM" ${ro}></td>
      <td><input type="text" class="form-control med-input-frequency" value="${escapeHtml(m.frequency || '')}" placeholder="Twice daily" ${ro}></td>
      <td><input type="text" class="form-control med-input-duration" value="${escapeHtml(m.duration_days || m.duration || 7)}" placeholder="7" ${ro}></td>
      <td><input type="text" class="form-control med-input-instructions" value="${escapeHtml(m.special_instructions || m.instructions || '')}" placeholder="After food" ${ro}></td>
      <td>${readonly ? '' : '<button type="button" class="btn btn-sm btn-danger remove-med-row-btn" aria-label="Remove row">&times;</button>'}</td>
    </tr>
  `;
}

function bindRemoveRowButtons(tbody) {
  tbody.querySelectorAll('.remove-med-row-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      btn.closest('tr').remove();
    });
  });
}

function setupRecoveryPageControls() {
  const addRowBtn = document.getElementById('addMedRowBtn');
  const tbody = document.getElementById('medicationsTableBody');
  if (addRowBtn && tbody) {
    addRowBtn.addEventListener('click', () => {
      tbody.insertAdjacentHTML('beforeend', buildMedicationRowHtml({}, false));
      bindRemoveRowButtons(tbody);
    });
  }
}

async function verifyPlan(planId) {
  showLoading();
  try {
    const data = await apiCall('/api/recovery/verify', {
      method: 'POST',
      body: JSON.stringify({ planId })
    });

    if (data && data.plan) {
      renderExtractedPlan(data.plan);
    }
    showToast((data && data.message) || t('verified'), 'success');
    if (typeof window.loadDashboard === 'function') {
      window.loadDashboard();
    }
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  } finally {
    hideLoading();
  }
}

async function verifyPlanFromDetailPage(planId) {
  const checkboxes = document.querySelectorAll('.med-verify-checkbox');
  const allChecked = Array.from(checkboxes).every(cb => cb.checked);
  if (checkboxes.length > 0 && !allChecked) {
    showToast('Please check every medication confirmation box before verifying.', 'warning');
    return;
  }

  const rows = document.querySelectorAll('#medicationsTableBody tr');
  const medications = Array.from(rows).map(row => ({
    medicine_name: row.querySelector('.med-input-name')?.value.trim() || '',
    dose: row.querySelector('.med-input-dose')?.value.trim() || '1 tablet',
    timing: row.querySelector('.med-input-timing')?.value.trim() || '08:00 AM',
    frequency: row.querySelector('.med-input-frequency')?.value.trim() || '',
    duration_days: parseInt(row.querySelector('.med-input-duration')?.value, 10) || 7,
    special_instructions: row.querySelector('.med-input-instructions')?.value.trim() || ''
  })).filter(m => m.medicine_name);

  const payload = {
    planId,
    doctorName: getVal('doctorNameInput'),
    hospitalName: getVal('hospitalNameInput'),
    dischargeDate: getVal('dischargeDateInput'),
    followUpDate: getVal('followUpDateInput'),
    medications
  };

  showLoading();
  try {
    const data = await apiCall('/api/recovery/verify', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    if (data && data.plan) renderExtractedPlan(data.plan);
    showToast((data && data.message) || t('verified'), 'success');
  } catch (err) {
    showToast(err.message || t('error'), 'error');
  } finally {
    hideLoading();
  }
}

async function loadExistingPlan(patientId) {
  try {
    const url = patientId ? `/api/recovery/${patientId}` : '/api/recovery';
    const data = await apiCall(url);
    const plans = (data && data.plans) || [];
    if (plans.length > 0) {
      renderExtractedPlan(plans[0]);
      return plans[0];
    }
    return null;
  } catch (err) {
    return null;
  }
}

function formatInputDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  return d.toISOString().split('T')[0];
}

function getVal(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : '';
}

window.setupUploadArea = setupUploadArea;
window.uploadRecovery = uploadRecovery;
window.renderExtractedPlan = renderExtractedPlan;
window.verifyPlan = verifyPlan;
window.loadExistingPlan = loadExistingPlan;
