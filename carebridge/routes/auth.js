const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../database/db');

const router = express.Router();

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
    { expiresIn: '7d' }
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
        db.prepare(
          `INSERT INTO patients (user_id, date_of_birth, blood_group, allergies, medical_conditions, address, emergency_phone)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(userId, date_of_birth, blood_group, allergies, medical_conditions, address, emergency_phone);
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

router.router = router;
router.authenticateToken = authenticateToken;

module.exports = router;
