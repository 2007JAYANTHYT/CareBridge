const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db, generateConnectionCode } = require('../database/db');

const router = express.Router();

function isSupabaseConfigured() {
  const url = String(process.env.SUPABASE_URL || '').trim();
  const key = String(process.env.SUPABASE_ANON_KEY || '').trim();
  return url.startsWith('http') && !url.includes('YOUR_PROJECT_REF') && key.length > 20;
}

function supabaseBaseUrl() {
  return String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
}

function supabaseAnonKey() {
  return String(process.env.SUPABASE_ANON_KEY || '').trim();
}

function base64Url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function findOrCreateLocalOAuthUser({ email, name, phone = null, role = 'patient', preferredLanguage = 'en', roleConfirmed = false }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error('Account email is required');
  }

  let existing = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(normalizedEmail);
  if (!existing) {
    const safeRole = ['patient', 'caregiver'].includes(role) ? role : 'patient';
    const safeName = String(name || normalizedEmail.split('@')[0] || 'MediVox User').trim();
    const safeLang = ['en', 'te', 'hi', 'kn'].includes(String(preferredLanguage || '').slice(0, 2))
      ? String(preferredLanguage).slice(0, 2)
      : 'en';
    const dummyHash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);

    const newUserId = db.transaction(() => {
      const uRes = db.prepare(
        `INSERT INTO users (email, password_hash, role, name, phone, preferred_language, role_confirmed)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(normalizedEmail, dummyHash, safeRole, safeName, phone, safeLang, roleConfirmed ? 1 : 0);
      const userId = uRes.lastInsertRowid;
      if (safeRole === 'patient') {
        db.prepare(
          `INSERT INTO patients (user_id, connection_code) VALUES (?, ?)`
        ).run(userId, generateConnectionCode());
      } else {
        db.prepare(`INSERT INTO caregivers (user_id) VALUES (?)`).run(userId);
      }
      return userId;
    })();
    existing = db.prepare('SELECT * FROM users WHERE id = ?').get(newUserId);
  }
  return existing;
}

async function ensureSupabaseProfile({ userObj, accessToken, fallbackEmail, role = 'patient', preferredLanguage = 'en', name = '', phone = '' }) {
  if (!isSupabaseConfigured() || !userObj || !userObj.id || !accessToken) return;
  try {
    const meta = userObj.user_metadata || {};
    const email = (userObj.email || fallbackEmail || '').trim().toLowerCase();
    const resolvedName = (name || meta.full_name || meta.name || email.split('@')[0] || 'MediVox User').trim();
    const resolvedRole = meta.role || role || 'patient';
    const resolvedLang = meta.preferred_language || preferredLanguage || 'en';
    const checkRes = await fetch(`${supabaseBaseUrl()}/rest/v1/profiles?id=eq.${encodeURIComponent(userObj.id)}&select=id`, {
      headers: {
        apikey: supabaseAnonKey(),
        Authorization: `Bearer ${accessToken}`,
      },
    });
    const rows = checkRes.ok ? await checkRes.json() : [];
    if (!Array.isArray(rows) || rows.length === 0) {
      await fetch(`${supabaseBaseUrl()}/rest/v1/profiles`, {
        method: 'POST',
        headers: {
          apikey: supabaseAnonKey(),
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          id: userObj.id,
          email,
          role: resolvedRole,
          name: resolvedName,
          phone: phone || meta.phone || null,
          preferred_language: resolvedLang,
          connection_code: resolvedRole === 'patient' ? generateConnectionCode() : null,
        }),
      });
    }
  } catch (_) {
    // Non-fatal Supabase sync fallback
  }
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access token required' });
  try {
    const user = jwt.verify(token, process.env.JWT_SECRET || 'default_secret');
    req.user = user;
    next();
  } catch (err) {
    return res.status(403).json({ error: 'Invalid or expired token' });
  }
}

const VALID_ROLES = ['patient', 'caregiver', 'admin'];

function signUserToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
    },
    process.env.JWT_SECRET || 'default_secret',
    { expiresIn: '30d' }
  );
}

function getUserProfileWithRoleDetails(userId) {
  const user = db
    .prepare(
      `SELECT id, email, role, name, phone, preferred_language, created_at, updated_at
       FROM users WHERE id = ?`
    )
    .get(userId);

  if (!user) return null;

  if (user.role === 'patient') {
    const patient = db
      .prepare('SELECT * FROM patients WHERE user_id = ?')
      .get(user.id);
    return { ...user, patient: patient || null, patient_id: patient ? patient.id : null };
  }

  if (user.role === 'caregiver') {
    const caregiver = db
      .prepare('SELECT * FROM caregivers WHERE user_id = ?')
      .get(user.id);
    return { ...user, caregiver: caregiver || null, caregiver_id: caregiver ? caregiver.id : null };
  }

  return user;
}

/**
 * POST /api/auth/register
 * Register user and create corresponding patient or caregiver profile.
 */
router.post('/register', async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      role = 'patient',
      phone = null,
      preferred_language,
      preferredLanguage,
      patientEmail = null,
      date_of_birth = null,
      blood_group = null,
      allergies = null,
      medical_conditions = null,
      address = null,
      emergency_phone = null,
      qualification = null,
      organization = null,
    } = req.body;
    const resolvedLanguage = preferred_language || preferredLanguage || 'en';

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }
    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: `Role must be one of: ${VALID_ROLES.join(', ')}` });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);

    const createUserTransaction = db.transaction(() => {
      const userResult = db
        .prepare(
          `INSERT INTO users (email, password_hash, role, name, phone, preferred_language)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          normalizedEmail,
          passwordHash,
          role,
          String(name).trim(),
          phone ? String(phone).trim() : null,
          resolvedLanguage || 'en'
        );

      const userId = userResult.lastInsertRowid;

      if (role === 'patient') {
        const code = generateConnectionCode();
        db.prepare(
          `INSERT INTO patients (user_id, date_of_birth, blood_group, allergies, medical_conditions, address, emergency_phone, connection_code)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(userId, date_of_birth, blood_group, allergies, medical_conditions, address, emergency_phone, code);
      } else if (role === 'caregiver') {
        const cgRes = db.prepare(
          `INSERT INTO caregivers (user_id, qualification, organization)
           VALUES (?, ?, ?)`
        ).run(userId, qualification, organization);

        if (patientEmail && String(patientEmail).trim()) {
          const linkedPatient = db.prepare(
            `SELECT p.id FROM patients p JOIN users u ON p.user_id = u.id WHERE LOWER(u.email) = LOWER(?)`
          ).get(String(patientEmail).trim());
          if (linkedPatient) {
            db.prepare(
              `INSERT OR IGNORE INTO caregiver_relationships (caregiver_id, patient_id, relationship, is_primary, status)
               VALUES (?, ?, 'caregiver', 1, 'pending')`
            ).run(cgRes.lastInsertRowid, linkedPatient.id);
          }
        }
      }

      return userId;
    });

    const newUserId = createUserTransaction();
    const userProfile = getUserProfileWithRoleDetails(newUserId);
    const token = signUserToken(userProfile);

    return res.status(201).json({
      message: 'User registered successfully',
      token,
      user: userProfile,
    });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ error: 'Failed to register user' });
  }
});

/**
 * POST /api/auth/login
 * Authenticate user with email and password.
 */
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const userRecord = db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(normalizedEmail);

    if (!userRecord) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const passwordValid = await bcrypt.compare(String(password), userRecord.password_hash);
    if (!passwordValid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const userProfile = getUserProfileWithRoleDetails(userRecord.id);
    const token = signUserToken(userProfile);

    return res.json({
      message: 'Login successful',
      token,
      user: userProfile,
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Failed to authenticate user' });
  }
});

/**
 * GET /api/auth/me
 * Get current authenticated user profile including patient or caregiver details.
 */
router.get('/me', authenticateToken, (req, res) => {
  try {
    const userProfile = getUserProfileWithRoleDetails(req.user.id);
    if (!userProfile) {
      return res.status(404).json({ error: 'User not found' });
    }

    return res.json({ user: userProfile });
  } catch (err) {
    console.error('Get /me error:', err);
    return res.status(500).json({ error: 'Failed to fetch user profile' });
  }
});

/**
 * PUT /api/auth/profile
 * Update current user's name, phone, or preferred_language.
 */
router.put('/profile', authenticateToken, (req, res) => {
  try {
    const { name, phone, preferred_language } = req.body;

    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!existing) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (name !== undefined && !String(name).trim()) {
      return res.status(400).json({ error: 'Name cannot be empty' });
    }

    const updatedName = name !== undefined ? String(name).trim() : existing.name;
    const updatedPhone = phone !== undefined ? (phone ? String(phone).trim() : null) : existing.phone;
    const updatedLang =
      preferred_language !== undefined && preferred_language
        ? String(preferred_language).trim()
        : existing.preferred_language;

    db.prepare(
      `UPDATE users
       SET name = ?, phone = ?, preferred_language = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(updatedName, updatedPhone, updatedLang, req.user.id);

    const userProfile = getUserProfileWithRoleDetails(req.user.id);

    return res.json({
      message: 'Profile updated successfully',
      user: userProfile,
    });
  } catch (err) {
    console.error('Update profile error:', err);
    return res.status(500).json({ error: 'Failed to update profile' });
  }
});

async function fetchGoogleProviderEnabled() {
  if (!isSupabaseConfigured()) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`${supabaseBaseUrl()}/auth/v1/settings`, {
      headers: { apikey: supabaseAnonKey() },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (json && json.external && typeof json.external.google === 'boolean') {
      return json.external.google;
    }
    return null;
  } catch (_) {
    return null;
  }
}

router.get('/supabase-status', async (req, res) => {
  const configured = isSupabaseConfigured();
  const providerEnabled = configured ? await fetchGoogleProviderEnabled() : false;
  return res.json({
    connected: configured,
    googleEnabled: configured,
    googleProviderEnabled: providerEnabled !== null ? providerEnabled : configured,
  });
});

/**
 * GET /api/auth/google/url
 * Build Supabase Google OAuth PKCE URL for MediVox web login.
 */
router.get('/google/url', async (req, res) => {
  if (!isSupabaseConfigured()) {
    return res.status(503).json({
      error: 'Supabase Google Auth is not configured in .env',
    });
  }
  const baseUrl = (req.query.redirectOrigin || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const redirectTo = `${baseUrl}/login.html`;
  const codeVerifier = base64Url(crypto.randomBytes(48));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const url = `${supabaseBaseUrl()}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectTo)}&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=S256`;
  const providerEnabled = await fetchGoogleProviderEnabled();
  return res.json({
    enabled: true,
    providerEnabled: providerEnabled !== false,
    url,
    codeVerifier,
  });
});

/**
 * POST /api/auth/google/session
 * Exchange Supabase OAuth PKCE code or access_token, sync user in Supabase profiles & SQLite, and issue JWT.
 */
router.post('/google/session', async (req, res) => {
  try {
    if (!isSupabaseConfigured()) {
      return res.status(503).json({ error: 'Supabase is not configured in .env' });
    }
    const {
      code,
      code_verifier,
      access_token: fragmentAccessToken,
      role = 'patient',
      preferred_language = 'en',
    } = req.body;

    let accessToken = fragmentAccessToken;
    let supaUser = null;

    if (code) {
      if (!code_verifier) {
        return res.status(400).json({ error: 'Missing PKCE code_verifier for Google sign-in' });
      }
      const tokenRes = await fetch(`${supabaseBaseUrl()}/auth/v1/token?grant_type=pkce`, {
        method: 'POST',
        headers: {
          apikey: supabaseAnonKey(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ auth_code: code, code_verifier }),
      });
      const tokenJson = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson.access_token) {
        return res.status(401).json({ error: tokenJson.error_description || tokenJson.msg || 'Google sign-in exchange failed' });
      }
      accessToken = tokenJson.access_token;
      supaUser = tokenJson.user || null;
    }

    if (!accessToken) {
      return res.status(400).json({ error: 'Google sign-in token or code is required' });
    }

    if (!supaUser || !supaUser.id) {
      const userRes = await fetch(`${supabaseBaseUrl()}/auth/v1/user`, {
        headers: {
          apikey: supabaseAnonKey(),
          Authorization: `Bearer ${accessToken}`,
        },
      });
      supaUser = await userRes.json().catch(() => null);
      if (!userRes.ok || !supaUser || !supaUser.email) {
        return res.status(401).json({ error: 'Failed to verify Google session with Supabase' });
      }
    }

    const meta = supaUser.user_metadata || {};
    const metaRoleConfirmed = Boolean(meta.role_confirmed);
    await ensureSupabaseProfile({
      userObj: supaUser,
      accessToken,
      fallbackEmail: supaUser.email,
      role,
      preferredLanguage: preferred_language,
    });

    const localUser = findOrCreateLocalOAuthUser({
      email: supaUser.email,
      name: meta.full_name || meta.name || supaUser.email.split('@')[0],
      phone: meta.phone || supaUser.phone || null,
      role: meta.role || role,
      preferredLanguage: meta.preferred_language || preferred_language,
      roleConfirmed: metaRoleConfirmed,
    });

    const roleAlreadySaved = metaRoleConfirmed || Boolean(localUser && localUser.role_confirmed === 1);
    if (metaRoleConfirmed && localUser && localUser.role_confirmed !== 1) {
      db.prepare('UPDATE users SET role_confirmed = 1 WHERE id = ?').run(localUser.id);
    }

    const userProfile = getUserProfileWithRoleDetails(localUser.id);
    const token = signUserToken(userProfile);

    return res.json({
      message: 'Signed in with Google successfully',
      needsRoleSelection: !roleAlreadySaved,
      token,
      user: userProfile,
      supabaseAccessToken: accessToken,
      supabaseUserId: supaUser.id,
    });
  } catch (err) {
    console.error('Google session error:', err);
    return res.status(500).json({ error: err.message || 'Google sign-in failed' });
  }
});

/**
 * POST /api/auth/google/role
 * Finalize Patient vs Guardian role selection after Google OAuth sign-in across SQLite & Supabase.
 */
router.post('/google/role', authenticateToken, async (req, res) => {
  try {
    const requestedRole = String(req.body.role || '').trim().toLowerCase();
    if (!['patient', 'caregiver'].includes(requestedRole)) {
      return res.status(400).json({ error: 'Role must be patient or caregiver' });
    }

    const existingUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!existingUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    let resolvedConnectionCode = null;
    db.transaction(() => {
      db.prepare('UPDATE users SET role = ?, role_confirmed = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
        requestedRole,
        req.user.id
      );

      if (requestedRole === 'patient') {
        const pat = db.prepare('SELECT id, connection_code FROM patients WHERE user_id = ?').get(req.user.id);
        if (!pat) {
          resolvedConnectionCode = generateConnectionCode();
          db.prepare('INSERT INTO patients (user_id, connection_code) VALUES (?, ?)').run(
            req.user.id,
            resolvedConnectionCode
          );
        } else if (!pat.connection_code) {
          resolvedConnectionCode = generateConnectionCode();
          db.prepare('UPDATE patients SET connection_code = ? WHERE id = ?').run(resolvedConnectionCode, pat.id);
        } else {
          resolvedConnectionCode = pat.connection_code;
        }
      } else {
        const cg = db.prepare('SELECT id FROM caregivers WHERE user_id = ?').get(req.user.id);
        if (!cg) {
          db.prepare('INSERT INTO caregivers (user_id) VALUES (?)').run(req.user.id);
        }
      }
    })();

    const supabaseAccessToken = req.body.supabaseAccessToken || '';
    const supabaseUserId = req.body.supabaseUserId || '';
    if (isSupabaseConfigured() && supabaseAccessToken && supabaseUserId) {
      try {
        const patchBody = { role: requestedRole };
        if (requestedRole === 'patient' && resolvedConnectionCode) {
          patchBody.connection_code = resolvedConnectionCode;
        }
        await fetch(`${supabaseBaseUrl()}/rest/v1/profiles?id=eq.${encodeURIComponent(supabaseUserId)}`, {
          method: 'PATCH',
          headers: {
            apikey: supabaseAnonKey(),
            Authorization: `Bearer ${supabaseAccessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(patchBody),
        });
        await fetch(`${supabaseBaseUrl()}/auth/v1/user`, {
          method: 'PUT',
          headers: {
            apikey: supabaseAnonKey(),
            Authorization: `Bearer ${supabaseAccessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ data: { role: requestedRole, role_confirmed: true } }),
        });
      } catch (_) {
        // Non-fatal Supabase role sync
      }
    }

    const updatedProfile = getUserProfileWithRoleDetails(req.user.id);
    const token = signUserToken(updatedProfile);
    return res.json({
      message: `Account ready as ${requestedRole === 'caregiver' ? 'Guardian' : 'Patient'}`,
      token,
      user: updatedProfile,
    });
  } catch (err) {
    console.error('Google role selection error:', err);
    return res.status(500).json({ error: 'Failed to save selected role' });
  }
});

router.router = router;
router.authenticateToken = authenticateToken;

module.exports = router;
