document.addEventListener('DOMContentLoaded', () => {
  initAuthPage();
});

function initAuthPage() {
  const urlParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const hasOAuthReturn = Boolean(
    urlParams.get('code') ||
    urlParams.get('error') ||
    hashParams.get('access_token') ||
    hashParams.get('error')
  );

  const token = localStorage.getItem('token');
  const existingUser = typeof getUserData === 'function' ? getUserData() : null;
  if (token && existingUser && window.location.pathname.includes('login') && !hasOAuthReturn) {
    redirectByRole(existingUser.role);
    return;
  }

  setupAuthTabs();
  setupAuthForms();
  setupRoleFieldsToggle();
  setupGoogleAuth();
  setupGoogleRolePopup();
  handleGoogleOAuthCallback();

  if (urlParams.get('tab') === 'register' || window.location.hash === '#register') {
    switchAuthTab('register');
  }
}

let pendingGoogleAuthState = null;

function setupGoogleAuth() {
  const buttons = [
    document.getElementById('googleLoginBtn'),
    document.getElementById('googleRegisterBtn')
  ].filter(Boolean);

  buttons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      clearFormError();
      const preferred_language = typeof getCurrentLanguage === 'function' ? getCurrentLanguage() : 'en';

      try {
        setButtonLoading(btn, true);
        const apiBase = typeof API_BASE !== 'undefined' ? API_BASE : '';
        const res = await fetch(
          `${apiBase}/api/auth/google/url?redirectOrigin=${encodeURIComponent(window.location.origin)}`
        );
        const data = await res.json();
        if (!res.ok || !data.url) {
          throw new Error((data && data.error) || 'Google Sign-In is unavailable');
        }
        if (data.providerEnabled === false) {
          throw new Error('Google Sign-In is linked to Supabase, but the Google provider still needs to be enabled in Supabase Authentication -> Providers -> Google.');
        }
        sessionStorage.setItem('medivox_pkce_verifier', data.codeVerifier || '');
        sessionStorage.setItem('medivox_oauth_lang', preferred_language);
        window.location.href = data.url;
      } catch (err) {
        setButtonLoading(btn, false);
        showFormError(err.message || 'Could not start Google Sign-In', 'login');
      }
    });
  });
}

function setupGoogleRolePopup() {
  const modal = document.getElementById('googleRoleModal');
  if (!modal) return;
  modal.querySelectorAll('[data-google-role]').forEach((cardBtn) => {
    cardBtn.addEventListener('click', () => {
      const selectedRole = cardBtn.getAttribute('data-google-role');
      confirmGoogleRoleSelection(selectedRole);
    });
  });
}

function openGoogleRolePopup(sessionPayload) {
  pendingGoogleAuthState = sessionPayload;
  const modal = document.getElementById('googleRoleModal');
  const userPill = document.getElementById('googleRoleUserPill');
  if (userPill && sessionPayload.user) {
    userPill.textContent = sessionPayload.user.email || sessionPayload.user.name || 'Signed in with Google';
  }
  if (!modal) {
    redirectByRole((sessionPayload.user && sessionPayload.user.role) || 'patient');
    return;
  }
  modal.classList.remove('hidden');
}

async function confirmGoogleRoleSelection(selectedRole) {
  if (!pendingGoogleAuthState) return;
  const modal = document.getElementById('googleRoleModal');
  const statusEl = document.getElementById('googleRoleStatus');
  const cards = modal ? Array.from(modal.querySelectorAll('[data-google-role]')) : [];
  cards.forEach((c) => { c.disabled = true; });
  if (statusEl) {
    statusEl.textContent = selectedRole === 'caregiver'
      ? 'Setting up Guardian dashboard...'
      : 'Setting up Patient dashboard...';
  }

  try {
    const apiBase = typeof API_BASE !== 'undefined' ? API_BASE : '';
    const res = await fetch(`${apiBase}/api/auth/google/role`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${pendingGoogleAuthState.token}`
      },
      body: JSON.stringify({
        role: selectedRole,
        supabaseAccessToken: pendingGoogleAuthState.supabaseAccessToken || '',
        supabaseUserId: pendingGoogleAuthState.supabaseUserId || ''
      })
    });
    const data = await res.json();
    if (!res.ok || !data.token) {
      throw new Error((data && data.error) || 'Failed to save role');
    }
    const finalUser = data.user || pendingGoogleAuthState.user;
    localStorage.setItem('token', data.token);
    localStorage.setItem('userData', JSON.stringify(finalUser));
    if (finalUser.preferred_language) {
      setLanguage(finalUser.preferred_language);
    }
    if (modal) modal.classList.add('hidden');
    pendingGoogleAuthState = null;
    showToast(data.message || t('loginSuccess'), 'success');
    setTimeout(() => redirectByRole(finalUser.role || selectedRole), 260);
  } catch (err) {
    cards.forEach((c) => { c.disabled = false; });
    if (statusEl) statusEl.textContent = err.message || 'Could not update role. Try again.';
  }
}

async function handleGoogleOAuthCallback() {
  const urlParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const oauthError = urlParams.get('error_description') || urlParams.get('error') || hashParams.get('error_description') || hashParams.get('error');
  const code = urlParams.get('code');
  const accessToken = hashParams.get('access_token');

  if (oauthError) {
    showFormError(`Google Sign-In error: ${oauthError}`, 'login');
    window.history.replaceState({}, document.title, window.location.pathname);
    return;
  }

  if (!code && !accessToken) return;

  try {
    const code_verifier = sessionStorage.getItem('medivox_pkce_verifier') || '';
    const preferred_language = sessionStorage.getItem('medivox_oauth_lang') || 'en';
    sessionStorage.removeItem('medivox_pkce_verifier');

    const data = await apiCall('/api/auth/google/session', {
      method: 'POST',
      body: JSON.stringify({ code, code_verifier, access_token: accessToken, preferred_language })
    });

    window.history.replaceState({}, document.title, window.location.pathname);
    if (data.needsRoleSelection) {
      openGoogleRolePopup(data);
    } else {
      const finalUser = data.user || data;
      localStorage.setItem('token', data.token);
      localStorage.setItem('userData', JSON.stringify(finalUser));
      if (finalUser.preferred_language) {
        setLanguage(finalUser.preferred_language);
      }
      showToast(data.message || t('loginSuccess'), 'success');
      setTimeout(() => redirectByRole(finalUser.role || 'patient'), 200);
    }
  } catch (err) {
    window.history.replaceState({}, document.title, window.location.pathname);
    showFormError(err.message || 'Google Sign-In failed', 'login');
  }
}

function setupAuthTabs() {
  const loginTab = document.getElementById('loginTabBtn') || document.getElementById('loginTab') || document.querySelector('[data-tab="login"]');
  const registerTab = document.getElementById('registerTabBtn') || document.getElementById('registerTab') || document.querySelector('[data-tab="register"]');
  const switchToRegister = document.getElementById('switchToRegisterLink') || document.getElementById('switchToRegister');
  const switchToLogin = document.getElementById('switchToLoginLink') || document.getElementById('switchToLogin');

  if (loginTab) {
    loginTab.addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthTab('login');
    });
  }

  if (registerTab) {
    registerTab.addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthTab('register');
    });
  }

  if (switchToRegister) {
    switchToRegister.addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthTab('register');
    });
  }

  if (switchToLogin) {
    switchToLogin.addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthTab('login');
    });
  }
}

function switchAuthTab(tab) {
  const loginTab = document.getElementById('loginTabBtn') || document.getElementById('loginTab') || document.querySelector('[data-tab="login"]');
  const registerTab = document.getElementById('registerTabBtn') || document.getElementById('registerTab') || document.querySelector('[data-tab="register"]');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');

  clearFormError();

  if (tab === 'register') {
    if (loginTab) {
      loginTab.classList.remove('active');
      loginTab.setAttribute('aria-selected', 'false');
    }
    if (registerTab) {
      registerTab.classList.add('active');
      registerTab.setAttribute('aria-selected', 'true');
    }
    if (loginForm) {
      loginForm.classList.add('hidden');
      loginForm.style.display = 'none';
    }
    if (registerForm) {
      registerForm.classList.remove('hidden');
      registerForm.style.display = 'block';
    }
  } else {
    if (registerTab) {
      registerTab.classList.remove('active');
      registerTab.setAttribute('aria-selected', 'false');
    }
    if (loginTab) {
      loginTab.classList.add('active');
      loginTab.setAttribute('aria-selected', 'true');
    }
    if (registerForm) {
      registerForm.classList.add('hidden');
      registerForm.style.display = 'none';
    }
    if (loginForm) {
      loginForm.classList.remove('hidden');
      loginForm.style.display = 'block';
    }
  }
}

function setupAuthForms() {
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');

  if (loginForm) {
    loginForm.addEventListener('submit', handleLogin);
  }

  if (registerForm) {
    registerForm.addEventListener('submit', handleRegister);
  }
}

function setupRoleFieldsToggle() {
  const roleSelect = document.getElementById('registerRole') || document.getElementById('role');
  const patientFields = document.getElementById('patientExtraFields');
  const caregiverFields = document.getElementById('caregiverExtraFields');

  if (!roleSelect) return;

  const updateVisibility = () => {
    const role = roleSelect.value;
    if (patientFields) {
      patientFields.style.display = role === 'patient' ? 'block' : 'none';
    }
    if (caregiverFields) {
      caregiverFields.style.display = role === 'caregiver' ? 'block' : 'none';
    }
  };

  roleSelect.addEventListener('change', updateVisibility);
  updateVisibility();
}

async function handleLogin(e) {
  e.preventDefault();
  clearFormError('login');

  const emailEl = document.getElementById('loginEmail') || document.querySelector('#loginForm [name="email"]');
  const passwordEl = document.getElementById('loginPassword') || document.querySelector('#loginForm [name="password"]');

  const email = emailEl ? emailEl.value.trim() : '';
  const password = passwordEl ? passwordEl.value : '';

  if (!email || !password) {
    showFormError(t('requiredFieldsMissing'), 'login');
    return;
  }

  if (!isValidEmail(email)) {
    showFormError(t('invalidEmail'), 'login');
    return;
  }

  const submitBtn = document.querySelector('#loginForm button[type="submit"]');
  setButtonLoading(submitBtn, true);

  try {
    const data = await apiCall('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });

    if (!data || !data.token) {
      throw new Error(t('error'));
    }

    const user = data.user || data;
    localStorage.setItem('token', data.token);
    localStorage.setItem('userData', JSON.stringify(user));
    const userLang = user.preferred_language || user.preferredLanguage;
    if (userLang) {
      setLanguage(userLang);
    }

    showToast(t('loginSuccess'), 'success');
    setTimeout(() => redirectByRole(user.role), 350);
  } catch (err) {
    showFormError(err.message || t('error'), 'login');
    showToast(err.message || t('error'), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

async function handleRegister(e) {
  e.preventDefault();
  clearFormError('register');

  const nameEl = document.getElementById('registerName') || document.querySelector('#registerForm [name="name"]');
  const emailEl = document.getElementById('registerEmail') || document.querySelector('#registerForm [name="email"]');
  const phoneEl = document.getElementById('registerPhone') || document.querySelector('#registerForm [name="phone"]');
  const passwordEl = document.getElementById('registerPassword') || document.querySelector('#registerForm [name="password"]');
  const confirmEl = document.getElementById('registerConfirmPassword') || document.querySelector('#registerForm [name="confirmPassword"]');
  const roleEl = document.getElementById('registerRole') || document.querySelector('#registerForm [name="role"]');
  const langEl = document.getElementById('registerLanguage') || document.querySelector('#registerForm [name="preferredLanguage"]');
  const patientEmailEl = document.getElementById('linkedPatientEmail') || document.querySelector('#registerForm [name="patientEmail"]');

  const name = nameEl ? nameEl.value.trim() : '';
  const email = emailEl ? emailEl.value.trim() : '';
  const phone = phoneEl ? phoneEl.value.trim() : '';
  const password = passwordEl ? passwordEl.value : '';
  const confirmPassword = confirmEl ? confirmEl.value : password;
  const role = roleEl ? roleEl.value : 'patient';
  const preferred_language = langEl ? langEl.value : getCurrentLanguage();

  if (!name || !email || !phone || !password || !role) {
    showFormError(t('requiredFieldsMissing'), 'register');
    return;
  }

  if (!isValidEmail(email)) {
    showFormError(t('invalidEmail'), 'register');
    return;
  }

  if (confirmEl && password !== confirmPassword) {
    showFormError(t('passwordsDoNotMatch'), 'register');
    return;
  }

  if (password.length < 6) {
    showFormError('Password must be at least 6 characters long.', 'register');
    return;
  }

  const payload = {
    name,
    email,
    phone,
    password,
    role,
    preferred_language
  };

  if (patientEmailEl && patientEmailEl.value.trim()) {
    payload.patientEmail = patientEmailEl.value.trim();
  }

  const submitBtn = document.querySelector('#registerForm button[type="submit"]');
  setButtonLoading(submitBtn, true);

  try {
    const data = await apiCall('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    if (!data || !data.token) {
      throw new Error(t('error'));
    }

    const user = data.user || data;
    localStorage.setItem('token', data.token);
    localStorage.setItem('userData', JSON.stringify(user));
    if (preferred_language) {
      setLanguage(preferred_language);
    }

    showToast(t('registerSuccess'), 'success');
    setTimeout(() => redirectByRole(user.role || role), 350);
  } catch (err) {
    showFormError(err.message || t('error'), 'register');
    showToast(err.message || t('error'), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

function redirectByRole(role) {
  if (role === 'caregiver') {
    window.location.href = '/caregiver.html';
  } else {
    window.location.href = '/patient.html';
  }
}

function showFormError(message, formType) {
  const errorBox =
    document.getElementById('authError') ||
    document.getElementById(`${formType}Error`) ||
    createInlineErrorBox(formType);

  if (errorBox) {
    errorBox.textContent = message;
    errorBox.classList.remove('hidden');
    errorBox.style.display = 'block';
    errorBox.classList.add('active');
  }
}

function clearFormError(formType) {
  const targets = formType
    ? [document.getElementById(`${formType}Error`), document.getElementById('authError')]
    : [document.getElementById('loginError'), document.getElementById('registerError'), document.getElementById('authError')];

  targets.forEach(el => {
    if (el) {
      el.textContent = '';
      el.classList.add('hidden');
      el.style.display = 'none';
      el.classList.remove('active');
    }
  });
}

function createInlineErrorBox(formType) {
  const form = document.getElementById(`${formType}Form`);
  if (!form) return null;
  const box = document.createElement('div');
  box.id = `${formType}Error`;
  box.className = 'form-error alert alert-danger';
  box.style.display = 'none';
  form.prepend(box);
  return box;
}

function setButtonLoading(btn, isLoading) {
  if (!btn) return;
  if (isLoading) {
    btn.dataset.originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = t('loading');
  } else {
    btn.disabled = false;
    if (btn.dataset.originalText) {
      btn.textContent = btn.dataset.originalText;
    }
  }
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

window.handleLogin = handleLogin;
window.handleRegister = handleRegister;
window.switchAuthTab = switchAuthTab;
window.redirectByRole = redirectByRole;
