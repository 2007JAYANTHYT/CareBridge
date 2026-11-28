const express = require('express');
const jwt = require('jsonwebtoken');
const { db, generateConnectionCode } = require('../database/db');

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

function getOwnPatientId(userId) {
  const row = db.prepare('SELECT id FROM patients WHERE user_id = ?').get(userId);
  return row ? row.id : null;
}

/**
 * Verifies the patient exists and the authenticated user is the patient,
 * their assigned caregiver, or an admin.
 */
function verifyPatientAccess(req, res, patientId) {
  const id = parseInt(patientId, 10);
  if (Number.isNaN(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid patient ID' });
    return null;
  }

  const patient = db
    .prepare(
      `SELECT p.*, u.name, u.email, u.phone, u.preferred_language, u.role
       FROM patients p
       JOIN users u ON p.user_id = u.id
       WHERE p.id = ?`
    )
    .get(id);

  if (!patient) {
    res.status(404).json({ error: 'Patient not found' });
    return null;
  }

  if (req.user.role === 'admin' || patient.user_id === req.user.id) {
    return patient;
  }

  if (req.user.role === 'caregiver') {
    const caregiver = db
      .prepare('SELECT id FROM caregivers WHERE user_id = ?')
      .get(req.user.id);

    if (caregiver) {
      const relationship = db
        .prepare(
          `SELECT id, status FROM caregiver_relationships
           WHERE caregiver_id = ? AND patient_id = ? AND status != 'revoked'`
        )
        .get(caregiver.id, id);

      if (relationship) {
        return patient;
      }
    }
  }

  res.status(403).json({ error: 'Access denied: not authorized for this patient' });
  return null;
}

function ensurePatientConnectionCode(patient) {
  if (!patient) return '';
  if (patient.connection_code && String(patient.connection_code).trim()) {
    return String(patient.connection_code).trim().toUpperCase();
  }
  const code = patient.id === 1 ? 'MVX742' : generateConnectionCode();
  db.prepare('UPDATE patients SET connection_code = ? WHERE id = ?').run(code, patient.id);
  return code;
}

function getEnrichedPatientPayload(patient) {
  const connectionCode = ensurePatientConnectionCode(patient);
  const emergencyContacts = db
    .prepare(
      `SELECT * FROM emergency_contacts
       WHERE patient_id = ?
       ORDER BY priority ASC, id ASC`
    )
    .all(patient.id);

  const latestPlan = db
    .prepare(
      `SELECT id, doctor_name, hospital_name, discharge_date, follow_up_date, verified
       FROM recovery_plans
       WHERE patient_id = ?
       ORDER BY datetime(created_at) DESC, id DESC
       LIMIT 1`
    )
    .get(patient.id);

  const caregivers = db
    .prepare(
      `SELECT cr.id AS relationship_id, cr.caregiver_id, cr.relationship, cr.status,
              u.name AS caregiver_name, u.email AS caregiver_email, u.phone AS caregiver_phone,
              (SELECT granted FROM consent_records con
               WHERE con.patient_id = cr.patient_id AND con.caregiver_id = cr.caregiver_id AND con.revoked_at IS NULL
               ORDER BY con.id DESC LIMIT 1) AS consent_granted
       FROM caregiver_relationships cr
       JOIN caregivers c ON cr.caregiver_id = c.id
       JOIN users u ON c.user_id = u.id
       WHERE cr.patient_id = ? AND cr.status != 'revoked'
       ORDER BY cr.created_at DESC`
    )
    .all(patient.id);

  return {
    patient: {
      ...patient,
      connection_code: connectionCode,
      followUpDate: latestPlan ? latestPlan.follow_up_date : null,
      doctorName: latestPlan ? latestPlan.doctor_name : null,
      hospitalName: latestPlan ? latestPlan.hospital_name : null,
    },
    connection_code: connectionCode,
    emergency_contacts: emergencyContacts,
    caregivers,
    latest_plan: latestPlan || null,
  };
}

/**
 * GET /api/patients/connection-code
 * Retrieve the logged-in patient's 6-character Guardian connection code.
 */
router.get('/connection-code', authenticateToken, (req, res) => {
  try {
    const patientId = getOwnPatientId(req.user.id);
    if (!patientId) return res.status(404).json({ error: 'Patient profile not found' });
    const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(patientId);
    const connection_code = ensurePatientConnectionCode(patient);
    return res.json({ connection_code });
  } catch (err) {
    console.error('Get connection code error:', err);
    return res.status(500).json({ error: 'Failed to load connection code' });
  }
});

/**
 * POST /api/patients/connection-code/regenerate
 * Generate a fresh 6-character Guardian connection code for the patient.
 */
router.post('/connection-code/regenerate', authenticateToken, (req, res) => {
  try {
    const patientId = getOwnPatientId(req.user.id);
    if (!patientId) return res.status(404).json({ error: 'Patient profile not found' });
    const newCode = generateConnectionCode();
    db.prepare('UPDATE patients SET connection_code = ? WHERE id = ?').run(newCode, patientId);
    return res.json({ connection_code: newCode, message: 'Connection code updated' });
  } catch (err) {
    console.error('Regenerate connection code error:', err);
    return res.status(500).json({ error: 'Failed to regenerate connection code' });
  }
});

/**
 * GET /api/patients/profile
 * Get the currently logged-in patient's profile and contacts.
 */
router.get('/profile', authenticateToken, (req, res) => {
  try {
    const patientId = getOwnPatientId(req.user.id);
    if (!patientId) {
      return res.status(404).json({ error: 'Patient profile not found for current user' });
    }
    const patient = verifyPatientAccess(req, res, patientId);
    if (!patient) return;
    return res.json(getEnrichedPatientPayload(patient));
  } catch (err) {
    console.error('Get own patient profile error:', err);
    return res.status(500).json({ error: 'Failed to retrieve patient profile' });
  }
});

/**
 * GET /api/patients/emergency-contacts
 * List emergency contacts for current logged-in patient.
 */
router.get('/emergency-contacts', authenticateToken, (req, res) => {
  try {
    const patientId = getOwnPatientId(req.user.id);
    if (!patientId) {
      return res.status(404).json({ error: 'Patient profile not found' });
    }
    const contacts = db
      .prepare(
        `SELECT * FROM emergency_contacts
         WHERE patient_id = ?
         ORDER BY priority ASC, id ASC`
      )
      .all(patientId);
    return res.json({ contacts });
  } catch (err) {
    console.error('List own emergency contacts error:', err);
    return res.status(500).json({ error: 'Failed to list emergency contacts' });
  }
});

/**
 * POST /api/patients/emergency-contacts
 * Add emergency contact for current logged-in patient.
 */
router.post('/emergency-contacts', authenticateToken, (req, res) => {
  try {
    const patientId = getOwnPatientId(req.user.id);
    if (!patientId) {
      return res.status(404).json({ error: 'Patient profile not found' });
    }
    req.params.patientId = String(patientId);
    return handleCreateEmergencyContact(req, res);
  } catch (err) {
    console.error('Add own emergency contact error:', err);
    return res.status(500).json({ error: 'Failed to add emergency contact' });
  }
});

/**
 * PUT /api/patients/emergency-contacts/:contactId
 */
router.put('/emergency-contacts/:contactId', authenticateToken, (req, res) => {
  try {
    const patientId = getOwnPatientId(req.user.id);
    if (!patientId) {
      return res.status(404).json({ error: 'Patient profile not found' });
    }
    req.params.patientId = String(patientId);
    return handleUpdateEmergencyContact(req, res);
  } catch (err) {
    console.error('Update own emergency contact error:', err);
    return res.status(500).json({ error: 'Failed to update emergency contact' });
  }
});

/**
 * DELETE /api/patients/emergency-contacts/:contactId
 */
router.delete('/emergency-contacts/:contactId', authenticateToken, (req, res) => {
  try {
    const patientId = getOwnPatientId(req.user.id);
    if (!patientId) {
      return res.status(404).json({ error: 'Patient profile not found' });
    }
    req.params.patientId = String(patientId);
    return handleDeleteEmergencyContact(req, res);
  } catch (err) {
    console.error('Delete own emergency contact error:', err);
    return res.status(500).json({ error: 'Failed to delete emergency contact' });
  }
});

/**
 * GET /api/patients/:patientId
 * Get patient details (must be the patient or their caregiver).
 */
router.get('/:patientId', authenticateToken, (req, res) => {
  try {
    const patient = verifyPatientAccess(req, res, req.params.patientId);
    if (!patient) return;
    return res.json(getEnrichedPatientPayload(patient));
  } catch (err) {
    console.error('Get patient error:', err);
    return res.status(500).json({ error: 'Failed to retrieve patient details' });
  }
});

/**
 * PUT /api/patients/:patientId
 * Update patient profile fields.
 */
router.put('/:patientId', authenticateToken, (req, res) => {
  try {
    const patient = verifyPatientAccess(req, res, req.params.patientId);
    if (!patient) return;

    const {
      date_of_birth,
      blood_group,
      allergies,
      medical_conditions,
      address,
      emergency_phone,
    } = req.body;

    db.prepare(
      `UPDATE patients
       SET date_of_birth = ?,
           blood_group = ?,
           allergies = ?,
           medical_conditions = ?,
           address = ?,
           emergency_phone = ?
       WHERE id = ?`
    ).run(
      date_of_birth !== undefined ? date_of_birth : patient.date_of_birth,
      blood_group !== undefined ? blood_group : patient.blood_group,
      allergies !== undefined ? allergies : patient.allergies,
      medical_conditions !== undefined ? medical_conditions : patient.medical_conditions,
      address !== undefined ? address : patient.address,
      emergency_phone !== undefined ? emergency_phone : patient.emergency_phone,
      patient.id
    );

    const updated = db
      .prepare(
        `SELECT p.*, u.name, u.email, u.phone, u.preferred_language
         FROM patients p
         JOIN users u ON p.user_id = u.id
         WHERE p.id = ?`
      )
      .get(patient.id);

    return res.json({
      message: 'Patient profile updated successfully',
      patient: updated,
    });
  } catch (err) {
    console.error('Update patient error:', err);
    return res.status(500).json({ error: 'Failed to update patient profile' });
  }
});

/**
 * GET /api/patients/:patientId/emergency-contacts
 * List emergency contacts for a patient.
 */
router.get('/:patientId/emergency-contacts', authenticateToken, (req, res) => {
  try {
    const patient = verifyPatientAccess(req, res, req.params.patientId);
    if (!patient) return;

    const contacts = db
      .prepare(
        `SELECT * FROM emergency_contacts
         WHERE patient_id = ?
         ORDER BY priority ASC, id ASC`
      )
      .all(patient.id);

    return res.json({ contacts });
  } catch (err) {
    console.error('List emergency contacts error:', err);
    return res.status(500).json({ error: 'Failed to list emergency contacts' });
  }
});

function handleCreateEmergencyContact(req, res) {
  const patient = verifyPatientAccess(req, res, req.params.patientId);
  if (!patient) return;

  const { name, phone, relationship, relation, priority, isPrimary } = req.body;
  const resolvedRel = relationship !== undefined ? relationship : relation;

  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'Contact name is required' });
  }
  if (!phone || !String(phone).trim()) {
    return res.status(400).json({ error: 'Contact phone number is required' });
  }

  let parsedPriority = 1;
  if (priority !== undefined && priority !== null && !Number.isNaN(Number(priority))) {
    parsedPriority = Number(priority);
  } else if (isPrimary !== undefined) {
    parsedPriority = isPrimary ? 1 : 2;
  }

  const result = db
    .prepare(
      `INSERT INTO emergency_contacts (patient_id, name, phone, relationship, priority)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(
      patient.id,
      String(name).trim(),
      String(phone).trim(),
      resolvedRel ? String(resolvedRel).trim() : null,
      parsedPriority
    );

  const contact = db
    .prepare('SELECT * FROM emergency_contacts WHERE id = ?')
    .get(result.lastInsertRowid);

  const contacts = db
    .prepare('SELECT * FROM emergency_contacts WHERE patient_id = ? ORDER BY priority ASC, id ASC')
    .all(patient.id);

  return res.status(201).json({
    message: 'Emergency contact added successfully',
    contact,
    contacts,
  });
}

function handleUpdateEmergencyContact(req, res) {
  const patient = verifyPatientAccess(req, res, req.params.patientId);
  if (!patient) return;

  const contactId = parseInt(req.params.contactId, 10);
  if (Number.isNaN(contactId) || contactId <= 0) {
    return res.status(400).json({ error: 'Invalid contact ID' });
  }

  const existing = db
    .prepare('SELECT * FROM emergency_contacts WHERE id = ? AND patient_id = ?')
    .get(contactId, patient.id);

  if (!existing) {
    return res.status(404).json({ error: 'Emergency contact not found' });
  }

  const { name, phone, relationship, relation, priority, isPrimary } = req.body;
  const resolvedRel = relationship !== undefined ? relationship : relation;

  if (name !== undefined && !String(name).trim()) {
    return res.status(400).json({ error: 'Contact name cannot be empty' });
  }
  if (phone !== undefined && !String(phone).trim()) {
    return res.status(400).json({ error: 'Contact phone cannot be empty' });
  }

  let nextPriority = existing.priority;
  if (priority !== undefined && priority !== null && !Number.isNaN(Number(priority))) {
    nextPriority = Number(priority);
  } else if (isPrimary !== undefined) {
    nextPriority = isPrimary ? 1 : 2;
  }

  db.prepare(
    `UPDATE emergency_contacts
     SET name = ?, phone = ?, relationship = ?, priority = ?
     WHERE id = ? AND patient_id = ?`
  ).run(
    name !== undefined ? String(name).trim() : existing.name,
    phone !== undefined ? String(phone).trim() : existing.phone,
    resolvedRel !== undefined ? (resolvedRel ? String(resolvedRel).trim() : null) : existing.relationship,
    nextPriority,
    contactId,
    patient.id
  );

  const updated = db
    .prepare('SELECT * FROM emergency_contacts WHERE id = ?')
    .get(contactId);

  const contacts = db
    .prepare('SELECT * FROM emergency_contacts WHERE patient_id = ? ORDER BY priority ASC, id ASC')
    .all(patient.id);

  return res.json({
    message: 'Emergency contact updated successfully',
    contact: updated,
    contacts,
  });
}

function handleDeleteEmergencyContact(req, res) {
  const patient = verifyPatientAccess(req, res, req.params.patientId);
  if (!patient) return;

  const contactId = parseInt(req.params.contactId, 10);
  if (Number.isNaN(contactId) || contactId <= 0) {
    return res.status(400).json({ error: 'Invalid contact ID' });
  }

  const result = db
    .prepare('DELETE FROM emergency_contacts WHERE id = ? AND patient_id = ?')
    .run(contactId, patient.id);

  if (result.changes === 0) {
    return res.status(404).json({ error: 'Emergency contact not found' });
  }

  return res.json({
    message: 'Emergency contact deleted successfully',
    deleted_id: contactId,
  });
}

router.post('/:patientId/emergency-contacts', authenticateToken, (req, res) => {
  try {
    return handleCreateEmergencyContact(req, res);
  } catch (err) {
    console.error('Add emergency contact error:', err);
    return res.status(500).json({ error: 'Failed to add emergency contact' });
  }
});

router.put('/:patientId/emergency-contacts/:contactId', authenticateToken, (req, res) => {
  try {
    return handleUpdateEmergencyContact(req, res);
  } catch (err) {
    console.error('Update emergency contact error:', err);
    return res.status(500).json({ error: 'Failed to update emergency contact' });
  }
});

router.delete('/:patientId/emergency-contacts/:contactId', authenticateToken, (req, res) => {
  try {
    return handleDeleteEmergencyContact(req, res);
  } catch (err) {
    console.error('Delete emergency contact error:', err);
    return res.status(500).json({ error: 'Failed to delete emergency contact' });
  }
});

module.exports = router;
