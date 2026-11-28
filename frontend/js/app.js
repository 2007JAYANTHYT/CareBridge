const MEDIVOX_THEME_KEY = 'medivox_theme';

function getSavedTheme() {
  return localStorage.getItem(MEDIVOX_THEME_KEY) === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme) {
  const mode = theme === 'dark' ? 'dark' : 'light';
  localStorage.setItem(MEDIVOX_THEME_KEY, mode);
  if (mode === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  const btn = document.getElementById('themeToggleBtn');
  if (btn) {
    btn.textContent = mode === 'dark' ? '☀️ Normal' : '🌙 Dark';
    btn.setAttribute('aria-pressed', mode === 'dark' ? 'true' : 'false');
    btn.title = mode === 'dark' ? 'Switch to Normal Mode' : 'Switch to Dark Mode';
  }
}

function toggleThemeMode() {
  const next = getSavedTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
}

function ensureThemeToggleButton() {
  const actions = document.querySelector('.navbar-actions');
  if (!actions || document.getElementById('themeToggleBtn')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'themeToggleBtn';
  btn.className = 'theme-toggle-btn';
  btn.addEventListener('click', toggleThemeMode);
  const langWrapper = actions.querySelector('.lang-selector-wrapper');
  if (langWrapper) {
    actions.insertBefore(btn, langWrapper);
  } else {
    actions.prepend(btn);
  }
  applyTheme(getSavedTheme());
}

applyTheme(getSavedTheme());

document.addEventListener('DOMContentLoaded', () => {
  initApp();
});

function initApp() {
  ensureThemeToggleButton();
  const path = window.location.pathname;
  const publicPages = ['/', '/index.html', '/login.html'];
  const token = localStorage.getItem('token');
  if (!publicPages.includes(path) && !token) {
    window.location.href = '/login.html';
    return;
  }

  // Setup language selector and sync with backend if authenticated
  const lang = getCurrentLanguage();
  const langSelector = document.getElementById('languageSelector');
  if (langSelector) {
    langSelector.value = lang;
    langSelector.addEventListener('change', async (e) => {
      const nextLang = e.target.value;
      setLanguage(nextLang);
      window.dispatchEvent(new CustomEvent('languageChanged', { detail: { lang: nextLang } }));

      if (localStorage.getItem('token')) {
        try {
          const updated = await apiCall('/api/auth/profile', {
            method: 'PUT',
            body: JSON.stringify({ preferred_language: nextLang })
          });
          if (updated && updated.user) {
            localStorage.setItem('userData', JSON.stringify(updated.user));
          }
        } catch (_) {
          // Non-fatal if offline
        }
      }
    });
  }
  setLanguage(lang);

  setupNavigation();

  if (token && !publicPages.includes(path)) {
    checkNotifications();
    setInterval(checkNotifications, 20000);
  }

  const navToggle = document.getElementById('navToggle');
  const navMenu = document.getElementById('navMenu');
  if (navToggle && navMenu) {
    navToggle.addEventListener('click', () => navMenu.classList.toggle('active'));
  }

  // User dropdown toggle
  const userDropdownBtn = document.getElementById('userDropdownBtn');
  const userDropdownMenu = document.getElementById('userDropdownMenu');
  if (userDropdownBtn && userDropdownMenu) {
    userDropdownBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      userDropdownMenu.classList.toggle('hidden');
    });
  }

  // Notification bell & panel
  const notifBtn = document.getElementById('notifBellBtn') || document.getElementById('notifBtn') || document.getElementById('notificationToggle');
  const closeNotifBtn = document.getElementById('closeNotifPanelBtn');
  if (notifBtn) {
    notifBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleNotificationPanel();
    });
  }
  if (closeNotifBtn) {
    closeNotifBtn.addEventListener('click', () => {
      const panel = document.getElementById('notificationPanel');
      if (panel) {
        panel.classList.remove('open');
        panel.classList.add('hidden');
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (userDropdownMenu && !userDropdownMenu.classList.contains('hidden')) {
      if (!userDropdownMenu.contains(e.target) && (!userDropdownBtn || !userDropdownBtn.contains(e.target))) {
        userDropdownMenu.classList.add('hidden');
      }
    }
    const panel = document.getElementById('notificationPanel');
    if (panel && panel.classList.contains('open')) {
      if (!panel.contains(e.target) && (!notifBtn || !notifBtn.contains(e.target))) {
        panel.classList.remove('open');
        panel.classList.add('hidden');
      }
    }
  });
}

const API_BASE = (
  window.MEDIVOX_API_BASE ||
  (typeof localStorage !== 'undefined' && localStorage.getItem('medivox_api_base')) ||
  ''
).replace(/\/+$/, '');

function getAuthHeaders() {
  const token = localStorage.getItem('token');
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`
  };
}

async function apiCall(url, options = {}) {
  try {
    if (!options.headers) options.headers = {};
    const authHeaders = getAuthHeaders();
    if (options.body instanceof FormData) {
      if (localStorage.getItem('token')) {
        options.headers['Authorization'] = authHeaders['Authorization'];
      }
    } else {
      options.headers = { ...authHeaders, ...options.headers };
    }

    const res = await fetch(API_BASE + url, options);
    if (res.status === 401) {
      localStorage.clear();
      window.location.href = '/login.html';
      return null;
    }

    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : { message: await res.text() };

    if (!res.ok) {
      throw new Error(data.error || data.message || 'Request failed');
    }
    return data;
  } catch (err) {
    console.error('API Error:', err);
    throw err;
  }
}

function showToast(message, type = 'info') {
  let container = document.getElementById('toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastContainer';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const icons = { success: '✓', error: '✗', warning: '⚠', info: 'ℹ' };
  toast.innerHTML = `<span>${icons[type] || 'ℹ'}</span><span>${escapeHtml(String(message))}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('removing');
    setTimeout(() => toast.remove(), 300);
  }, 4500);
}

function showLoading() {
  const overlay = document.getElementById('loadingOverlay');
  if (overlay) {
    overlay.classList.remove('hidden');
    overlay.classList.add('active');
  }
}

function hideLoading() {
  const overlay = document.getElementById('loadingOverlay');
  if (overlay) {
    overlay.classList.remove('active');
    overlay.classList.add('hidden');
  }
}

function showModal(title, content, onConfirm, onCancel) {
  let overlay = document.getElementById('modalOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'modalOverlay';
    overlay.className = 'modal-overlay';
    document.body.appendChild(overlay);
  }

  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3 id="modalTitle">${escapeHtml(title)}</h3>
        <button type="button" class="btn-icon" id="modalCloseBtn" aria-label="Close">✕</button>
      </div>
      <div id="modalBody" class="modal-body">${content}</div>
      <div id="modalFooter" class="modal-footer">
        <button type="button" class="btn btn-outline" id="modalCancelBtn">${t('cancel')}</button>
        ${onConfirm ? `<button type="button" class="btn btn-primary" id="modalConfirm">${t('confirm')}</button>` : ''}
      </div>
    </div>
  `;
  overlay.classList.remove('hidden');
  overlay.classList.add('active');

  const handleClose = () => {
    closeModal();
    if (typeof onCancel === 'function') onCancel();
  };

  document.getElementById('modalCloseBtn').addEventListener('click', handleClose);
  document.getElementById('modalCancelBtn').addEventListener('click', handleClose);

  if (onConfirm) {
    document.getElementById('modalConfirm').addEventListener('click', async () => {
      const result = await onConfirm();
      if (result !== false) {
        closeModal();
      }
    });
  }
}

function closeModal() {
  const overlay = document.getElementById('modalOverlay');
  if (overlay) {
    overlay.classList.remove('active');
    overlay.classList.add('hidden');
  }
}

function pushBrowserNotificationForAlert(item) {
  if (!item || item.is_read) return;
  if (!window.__medivoxNotifiedAlertIds) window.__medivoxNotifiedAlertIds = new Set();
  const key = String(item.id || `${item.type}_${item.title}`);
  if (window.__medivoxNotifiedAlertIds.has(key)) return;
  window.__medivoxNotifiedAlertIds.add(key);

  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(item.title || 'MediVox Alert', {
        body: item.message || '',
        icon: '/icon.svg',
        tag: `medivox-alert-${key}`,
        vibrate: [800, 200, 800],
      });
      n.onclick = () => {
        try { window.focus(); } catch (_) {}
        n.close();
      };
    } catch (_) {}
  }
}

async function checkNotifications() {
  try {
    const data = await apiCall('/api/caregiver/notifications/unread');
    if (data && Array.isArray(data.notifications)) {
      updateNotificationBadge(data.notifications.length);
      data.notifications.forEach((n) => pushBrowserNotificationForAlert(n));
      if (typeof window.renderNotifications === 'function') {
        window.renderNotifications(data.notifications);
      }
    }
  } catch (e) {
    /* silent background notification poll */
  }
}

function updateNotificationBadge(count) {
  const badge = document.getElementById('notifBadge');
  if (badge) {
    badge.textContent = count;
    badge.style.display = count > 0 ? 'flex' : 'none';
  }
}

function toggleNotificationPanel() {
  const panel = document.getElementById('notificationPanel');
  if (!panel) return;
  const isOpen = panel.classList.contains('open');
  if (isOpen) {
    panel.classList.remove('open');
    panel.classList.add('hidden');
  } else {
    panel.classList.remove('hidden');
    requestAnimationFrame(() => panel.classList.add('open'));
  }
}

function openProfileModal() {
  const user = getUserData();
  if (!user) return;
  const currentName = user.name || user.fullName || '';
  const codeBlock = user.connection_code
    ? `<div class="form-group">
         <label class="form-label">Guardian Connection Code</label>
         <input type="text" class="form-control" value="${escapeHtml(user.connection_code)}" readonly />
       </div>`
    : '';
  const html = `
    <div class="form-group">
      <label class="form-label" for="profileNameInput">Full Name</label>
      <input type="text" id="profileNameInput" class="form-control" value="${escapeHtml(currentName)}" placeholder="Enter your name" required />
    </div>
    <div class="form-group">
      <label class="form-label" for="profileEmailReadonly">Email</label>
      <input type="email" id="profileEmailReadonly" class="form-control" value="${escapeHtml(user.email || '')}" readonly />
    </div>
    <div class="form-group">
      <label class="form-label" for="profileRoleReadonly">Account Role</label>
      <input type="text" id="profileRoleReadonly" class="form-control" value="${escapeHtml(user.role === 'caregiver' ? 'Guardian / Family Caregiver' : 'Patient')}" readonly />
    </div>
    ${codeBlock}
  `;

  showModal('My Profile', html, async () => {
    const newName = (document.getElementById('profileNameInput')?.value || '').trim();
    if (!newName) {
      showToast('Name cannot be empty', 'warning');
      return false;
    }
    try {
      showLoading();
      const res = await apiCall('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({ name: newName }),
      });
      const updatedUser = (res && res.user) || { ...user, name: newName };
      localStorage.setItem('userData', JSON.stringify(updatedUser));
      ['navUserName', 'welcomeName', 'patientName', 'caregiverName'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = updatedUser.name;
      });
      if (typeof window.loadDashboard === 'function') window.loadDashboard();
      if (typeof window.loadCaregiverDashboard === 'function') window.loadCaregiverDashboard();
      showToast('Profile name updated!', 'success');
    } catch (err) {
      showToast(err.message || t('error'), 'error');
      return false;
    } finally {
      hideLoading();
    }
  });
}

function setupNavigation() {
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) logoutBtn.addEventListener('click', logout);

  const profileMenuBtn = document.getElementById('profileMenuBtn');
  if (profileMenuBtn) {
    profileMenuBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const menu = document.getElementById('userDropdownMenu');
      if (menu) menu.classList.add('hidden');
      openProfileModal();
    });
  }

  const user = getUserData();
  const userNameDisplay = document.getElementById('navUserName');
  if (user && userNameDisplay) {
    userNameDisplay.textContent = user.name || user.fullName || user.email || '';
  }
}

function logout() {
  localStorage.clear();
  window.location.href = '/login.html';
}

function getUserData() {
  const data = localStorage.getItem('userData');
  if (!data) return null;
  try {
    return JSON.parse(data);
  } catch (e) {
    return null;
  }
}

function formatDate(dateStr) {
  if (!dateStr) return 'N/A';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString();
}

function formatTimingSlot12Hour(slot) {
  const raw = String(slot || '').trim();
  if (!raw) return '';
  if (/now|immediate/i.test(raw)) return 'Now';
  const match = raw.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/i);
  if (!match) return raw;
  let hour = parseInt(match[1], 10);
  const minute = String(match[2] ? parseInt(match[2], 10) : 0).padStart(2, '0');
  const merRaw = (match[3] || '').toLowerCase();
  if (Number.isNaN(hour)) return raw;
  if (merRaw.startsWith('p') && hour < 12) hour += 12;
  if (merRaw.startsWith('a') && hour === 12) hour = 0;
  if (hour < 0 || hour > 23) return raw;
  const ampm = hour >= 12 ? 'PM' : 'AM';
  const h12 = String(hour % 12 || 12).padStart(2, '0');
  return `${h12}:${minute} ${ampm}`;
}

function formatTiming12Hour(timingStr) {
  if (!timingStr) return 'N/A';
  const parts = String(timingStr)
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return String(timingStr);
  return parts.map(formatTimingSlot12Hour).join(', ');
}

function formatTime(timeStr) {
  if (!timeStr) return 'N/A';
  const raw = String(timeStr).trim();
  const isSlotList = /^(\d{1,2}(:\d{2})?\s*(am|pm)?|morning|afternoon|evening|night|breakfast|lunch|dinner|bedtime|now)(\s*[,;]\s*.*)?$/i.test(raw);
  if (isSlotList) {
    return formatTiming12Hour(raw);
  }
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
    ? raw.replace(' ', 'T') + 'Z'
    : raw;
  const d = new Date(normalized);
  if (isNaN(d.getTime())) return raw;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
}

function formatDateTime(dateStr) {
  if (!dateStr) return 'N/A';
  const normalized = typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(dateStr)
    ? dateStr.replace(' ', 'T') + 'Z'
    : dateStr;
  const d = new Date(normalized);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleString();
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

window.apiCall = apiCall;
window.showToast = showToast;
window.showLoading = showLoading;
window.hideLoading = hideLoading;
window.showModal = showModal;
window.closeModal = closeModal;
window.logout = logout;
window.getUserData = getUserData;
window.formatDate = formatDate;
window.formatTime = formatTime;
window.formatTiming12Hour = formatTiming12Hour;
window.formatDateTime = formatDateTime;
window.escapeHtml = escapeHtml;
window.toggleNotificationPanel = toggleNotificationPanel;
window.checkNotifications = checkNotifications;
window.updateNotificationBadge = updateNotificationBadge;

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
