const express = require('express');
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

function getOwnCaregiver(userId) {
  return db.prepare('SELECT * FROM caregivers WHERE user_id = ?').get(userId);
}

function getOwnPatient(userId) {
  return db.prepare('SELECT * FROM patients WHERE user_id = ?').get(userId);
}

function hasCaregiverConsent(caregiverId, patientId) {
  const rel = db
    .prepare(
      `SELECT cr.*, con.granted
       FROM caregiver_relationships cr
       LEFT JOIN consent_records con
         ON con.patient_id = cr.patient_id
        AND con.caregiver_id = cr.caregiver_id
        AND con.granted = 1
        AND con.revoked_at IS NULL
       WHERE cr.caregiver_id = ? AND cr.patient_id = ? AND cr.status != 'revoked'
       ORDER BY con.id DESC LIMIT 1`
    )
    .get(caregiverId, patientId);
  if (!rel) return { authorized: false, consented: false, relationship: null };
  const consented = rel.status === 'active' || rel.granted === 1;
  return { authorized: true, consented, relationship: rel };
}

function getPatientAdherence(patientId) {
  const rows = db
    .prepare(
      `SELECT status, COUNT(*) AS cnt
       FROM medication_reminders
       WHERE patient_id = ?
       GROUP BY status`
    )
    .all(patientId);

  const counts = { completed: 0, missed: 0, snoozed: 0, pending: 0, calling: 0 };
  for (const r of rows) {
    counts[r.status] = (counts[r.status] || 0) + r.cnt;
  }
  const taken = counts.completed;
  const missed = counts.missed;
  const snoozed = counts.snoozed;
  const pending = counts.pending + counts.calling;
  const total = taken + missed + snoozed + pending;
  const adherenceRate = total > 0 ? Math.round((taken / total) * 100) : 0;

  return {
    total,
    taken,
    completed: taken,
    missed,
    snoozed,
    pending,
    adherenceRate,
  };
}

// ── Self-scoped Notification Routes (for both Patients and Caregivers) ──

router.get('/notifications/unread', authenticateToken, (req, res) => {
  try {
    const notifications = db
      .prepare(
        `SELECT * FROM notifications
         WHERE user_id = ? AND is_read = 0
         ORDER BY datetime(created_at) DESC, id DESC`
      )
      .all(req.user.id);
    return res.json({ notifications });
  } catch (err) {
    console.error('Get unread notifications error:', err);
    return res.status(500).json({ error: 'Failed to load notifications' });
  }
});

function handleMarkRead(req, res) {
  try {
    const notificationId = parseInt(req.params.notificationId, 10);
    if (Number.isNaN(notificationId) || notificationId <= 0) {
      return res.status(400).json({ error: 'Invalid notification ID' });
    }

    const notification = db.prepare('SELECT * FROM notifications WHERE id = ?').get(notificationId);
    if (!notification) {
      return res.status(404).json({ error: 'Notification not found' });
    }

    if (req.user.role !== 'admin' && notification.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }

    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(notificationId);
    const updated = db.prepare('SELECT * FROM notifications WHERE id = ?').get(notificationId);

    return res.json({ message: 'Notification marked as read', notification: updated });
  } catch (err) {
    console.error('Mark notification read error:', err);
    return res.status(500).json({ error: 'Failed to mark notification as read' });
  }
}

router.put('/notifications/:notificationId/read', authenticateToken, handleMarkRead);
router.post('/alerts/:notificationId/read', authenticateToken, handleMarkRead);

// ── Self-scoped Patient <-> Caregiver Linking & Consent ──

router.get('/patient-caregivers', authenticateToken, (req, res) => {
  try {
    const patient = getOwnPatient(req.user.id);
    if (!patient) return res.status(404).json({ error: 'Patient profile not found' });

    const caregivers = db
      .prepare(
        `SELECT cr.id AS relationship_id, cr.caregiver_id, cr.relationship, cr.status, cr.created_at,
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

    return res.json({ caregivers });
  } catch (err) {
    console.error('Get patient caregivers error:', err);
    return res.status(500).json({ error: 'Failed to fetch caregivers' });
  }
});

router.post('/link-patient', authenticateToken, (req, res) => {
  try {
    const caregiver = getOwnCaregiver(req.user.id);
    if (!caregiver) {
      return res.status(403).json({ error: 'Caregiver profile required' });
    }

    const { patientEmail, relationship = 'family_caregiver' } = req.body;
    if (!patientEmail || !String(patientEmail).trim()) {
      return res.status(400).json({ error: 'Patient email is required' });
    }

    const patient = db
      .prepare(
        `SELECT p.id, p.user_id, u.name, u.email
         FROM patients p JOIN users u ON p.user_id = u.id
         WHERE LOWER(u.email) = LOWER(?)`
      )
      .get(String(patientEmail).trim());

    if (!patient) {
      return res.status(404).json({ error: 'No patient found with that email address' });
    }

    const existing = db
      .prepare('SELECT * FROM caregiver_relationships WHERE caregiver_id = ? AND patient_id = ?')
      .get(caregiver.id, patient.id);

    if (existing) {
      if (existing.status === 'revoked') {
        db.prepare(`UPDATE caregiver_relationships SET status = 'pending' WHERE id = ?`).run(existing.id);
      }
    } else {
      db.prepare(
        `INSERT INTO caregiver_relationships (caregiver_id, patient_id, relationship, is_primary, status)
         VALUES (?, ?, ?, 1, 'pending')`
      ).run(caregiver.id, patient.id, relationship);
    }

    // Notify patient that caregiver requested access
    const cgUser = db.prepare('SELECT name, email FROM users WHERE id = ?').get(req.user.id);
    db.prepare(
      `INSERT INTO notifications (user_id, type, title, message, related_event_type, related_event_id)
       VALUES (?, 'consent_request', ?, ?, 'caregiver_relationship', ?)`
    ).run(
      patient.user_id,
      'Caregiver Access Request',
      `${cgUser ? cgUser.name : 'A caregiver'} (${cgUser ? cgUser.email : ''}) requested access to your MediVox recovery dashboard.`,
      caregiver.id
    );

    return res.status(201).json({
      message: 'Link request sent! Waiting for patient consent.',
      patient: { id: patient.id, name: patient.name, email: patient.email },
    });
  } catch (err) {
    console.error('Link patient error:', err);
    return res.status(500).json({ error: 'Failed to link patient' });
  }
});

/**
 * POST /api/caregiver/link-by-code
 * Connect a Guardian/Caregiver to a Patient immediately using the Patient's shared 6-char connection code.
 */
router.post('/link-by-code', authenticateToken, (req, res) => {
  try {
    const caregiver = getOwnCaregiver(req.user.id);
    if (!caregiver) {
      return res.status(403).json({ error: 'Caregiver / Guardian profile required' });
    }

    const rawCode = req.body.code || req.body.connectionCode || '';
    const normalizedCode = String(rawCode).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const relationship = String(req.body.relationship || 'Family Guardian').trim() || 'Family Guardian';

    if (normalizedCode.length < 4) {
      return res.status(400).json({ error: 'Please enter a valid 6-character patient connection code' });
    }

    const patient = db
      .prepare(
        `SELECT p.id, p.user_id, u.name, u.email
         FROM patients p JOIN users u ON p.user_id = u.id
         WHERE UPPER(p.connection_code) = ?`
      )
      .get(normalizedCode);

    if (!patient) {
      return res.status(404).json({ error: 'No patient found with connection code ' + normalizedCode });
    }

    db.transaction(() => {
      const existing = db
        .prepare('SELECT * FROM caregiver_relationships WHERE caregiver_id = ? AND patient_id = ?')
        .get(caregiver.id, patient.id);

      if (existing) {
        db.prepare(`UPDATE caregiver_relationships SET status = 'active', relationship = ? WHERE id = ?`)
          .run(relationship, existing.id);
      } else {
        db.prepare(
          `INSERT INTO caregiver_relationships (caregiver_id, patient_id, relationship, is_primary, status)
           VALUES (?, ?, ?, 1, 'active')`
        ).run(caregiver.id, patient.id, relationship);
      }

      db.prepare(
        `INSERT INTO consent_records (patient_id, caregiver_id, consent_type, granted, granted_at)
         VALUES (?, ?, 'data_sharing', 1, CURRENT_TIMESTAMP)`
      ).run(patient.id, caregiver.id);

      const cgUser = db.prepare('SELECT name, email FROM users WHERE id = ?').get(req.user.id);
      db.prepare(
        `INSERT INTO notifications (user_id, type, title, message, related_event_type, related_event_id)
         VALUES (?, 'consent_request', ?, ?, 'caregiver_relationship', ?)`
      ).run(
        patient.user_id,
        'Guardian Connected via Code',
        `${cgUser ? cgUser.name : 'Your guardian'} (${relationship}) connected using your MediVox code and can now add tablets & monitor alerts.`,
        caregiver.id
      );
    })();

    return res.status(201).json({
      message: `Connected to ${patient.name} instantly! You can now add tablets and view schedules.`,
      patient: { id: patient.id, name: patient.name, email: patient.email },
    });
  } catch (err) {
    console.error('Link patient by code error:', err);
    return res.status(500).json({ error: 'Failed to connect using code' });
  }
});

router.post('/consent', authenticateToken, (req, res) => {
  try {
    const patient = getOwnPatient(req.user.id);
    if (!patient) {
      return res.status(403).json({ error: 'Patient profile required' });
    }

    const { caregiverEmail, caregiver_id, granted = true, relationship = 'caregiver' } = req.body;
    let caregiver = null;

    if (caregiver_id) {
      caregiver = db.prepare('SELECT * FROM caregivers WHERE id = ?').get(caregiver_id);
    } else if (caregiverEmail && String(caregiverEmail).trim()) {
      caregiver = db
        .prepare(
          `SELECT c.* FROM caregivers c JOIN users u ON c.user_id = u.id WHERE LOWER(u.email) = LOWER(?)`
        )
        .get(String(caregiverEmail).trim());
    }

    if (!caregiver) {
      return res.status(404).json({ error: 'Caregiver account not found for that email/ID' });
    }

    const tx = db.transaction(() => {
      if (granted) {
        db.prepare(
          `INSERT INTO consent_records (patient_id, caregiver_id, consent_type, granted, granted_at)
           VALUES (?, ?, 'data_sharing', 1, CURRENT_TIMESTAMP)`
        ).run(patient.id, caregiver.id);

        const existingRel = db
          .prepare('SELECT * FROM caregiver_relationships WHERE caregiver_id = ? AND patient_id = ?')
          .get(caregiver.id, patient.id);

        if (existingRel) {
          db.prepare(`UPDATE caregiver_relationships SET status = 'active' WHERE id = ?`).run(existingRel.id);
        } else {
          db.prepare(
            `INSERT INTO caregiver_relationships (caregiver_id, patient_id, relationship, is_primary, status)
             VALUES (?, ?, ?, 1, 'active')`
          ).run(caregiver.id, patient.id, relationship);
        }
      } else {
        db.prepare(
          `UPDATE consent_records SET granted = 0, revoked_at = CURRENT_TIMESTAMP
           WHERE patient_id = ? AND caregiver_id = ? AND revoked_at IS NULL`
        ).run(patient.id, caregiver.id);
        db.prepare(
          `UPDATE caregiver_relationships SET status = 'revoked'
           WHERE caregiver_id = ? AND patient_id = ?`
        ).run(caregiver.id, patient.id);
      }
    });

    tx();

    return res.json({
      message: granted ? 'Caregiver consent granted!' : 'Caregiver consent revoked.',
      caregiver_id: caregiver.id,
      granted: Boolean(granted),
    });
  } catch (err) {
    console.error('Patient consent update error:', err);
    return res.status(500).json({ error: 'Failed to update caregiver consent' });
  }
});

// ── Self-scoped Caregiver Dashboard Endpoints ──

router.get('/patients', authenticateToken, (req, res) => {
  try {
    const caregiver = getOwnCaregiver(req.user.id);
    if (!caregiver) {
      return res.status(403).json({ error: 'Caregiver profile required' });
    }

    const patients = db
      .prepare(
        `SELECT p.*, u.name, u.email, u.phone, u.preferred_language,
                cr.relationship, cr.is_primary, cr.status AS relationship_status,
                con.granted AS consent_granted, con.granted_at
         FROM caregiver_relationships cr
         JOIN patients p ON cr.patient_id = p.id
         JOIN users u ON p.user_id = u.id
         LEFT JOIN consent_records con
           ON con.patient_id = cr.patient_id
          AND con.caregiver_id = cr.caregiver_id
          AND con.granted = 1
          AND con.revoked_at IS NULL
         WHERE cr.caregiver_id = ? AND cr.status != 'revoked'
         GROUP BY p.id
         ORDER BY cr.is_primary DESC, u.name ASC`
      )
      .all(caregiver.id)
      .map((p) => {
        const consented = p.relationship_status === 'active' || p.consent_granted === 1;
        const adherence = consented ? getPatientAdherence(p.id) : { adherenceRate: 0 };
        return {
          ...p,
          consentStatus: consented ? 'granted' : 'pending',
          adherenceRate: adherence.adherenceRate,
        };
      });

    return res.json({ patients });
  } catch (err) {
    console.error('Get own caregiver patients error:', err);
    return res.status(500).json({ error: 'Failed to fetch patients' });
  }
});

router.get('/alerts', authenticateToken, (req, res) => {
  try {
    const alerts = db
      .prepare(
        `SELECT * FROM notifications
         WHERE user_id = ?
         ORDER BY is_read ASC, datetime(created_at) DESC, id DESC
         LIMIT 50`
      )
      .all(req.user.id);
    return res.json({ alerts });
  } catch (err) {
    console.error('Get caregiver alerts error:', err);
    return res.status(500).json({ error: 'Failed to fetch alerts' });
  }
});

router.get('/emergencies', authenticateToken, (req, res) => {
  try {
    const caregiver = getOwnCaregiver(req.user.id);
    if (!caregiver) return res.json({ emergencies: [] });

    const events = db
      .prepare(
        `SELECT ee.*, u.name AS patient_name, u.phone AS patient_phone
         FROM emergency_events ee
         JOIN patients p ON ee.patient_id = p.id
         JOIN users u ON p.user_id = u.id
         JOIN caregiver_relationships cr ON cr.patient_id = p.id
         WHERE cr.caregiver_id = ? AND cr.status = 'active'
         ORDER BY CASE WHEN ee.status = 'active' THEN 0 WHEN ee.status = 'acknowledged' THEN 1 ELSE 2 END,
                  datetime(ee.triggered_at) DESC
         LIMIT 30`
      )
      .all(caregiver.id)
      .map((ev) => ({
        ...ev,
        patientName: ev.patient_name,
        call_logs: db
          .prepare(
            `SELECT ecl.*, ec.name AS contact_name, ec.phone AS contact_phone, ec.relationship
             FROM emergency_call_logs ecl
             LEFT JOIN emergency_contacts ec ON ecl.contact_id = ec.id
             WHERE ecl.emergency_event_id = ?
             ORDER BY ec.priority ASC, ecl.id ASC`
          )
          .all(ev.id),
      }));

    return res.json({ emergencies: events, events });
  } catch (err) {
    console.error('Get caregiver emergencies error:', err);
    return res.status(500).json({ error: 'Failed to fetch emergencies' });
  }
});

router.get('/patients/:patientId/medications', authenticateToken, (req, res) => {
  try {
    const patientId = parseInt(req.params.patientId, 10);
    const caregiver = getOwnCaregiver(req.user.id);
    if (!caregiver) return res.status(403).json({ error: 'Caregiver profile required' });

    const access = hasCaregiverConsent(caregiver.id, patientId);
    if (!access.authorized) return res.status(403).json({ error: 'Not linked to this patient' });
    if (!access.consented) return res.status(403).json({ error: 'Patient consent required' });

    const targetDate = req.query.date || new Date().toISOString().slice(0, 10);
    const schedule = db
      .prepare(
        `SELECT r.*, m.medicine_name, m.dose, m.timing, m.special_instructions,
                COALESCE(r.call_language, m.call_language, u.preferred_language, 'en') AS call_language,
                (SELECT MAX(ended_at) FROM medication_call_logs WHERE reminder_id = r.id AND patient_response = 'taken') AS takenAt
         FROM medication_reminders r
         JOIN medications m ON r.medication_id = m.id
         JOIN patients p ON r.patient_id = p.id
         JOIN users u ON p.user_id = u.id
         WHERE r.patient_id = ? AND m.is_active = 1 AND r.status != 'cancelled' AND date(r.scheduled_time) = date(?)
         ORDER BY datetime(r.scheduled_time) ASC`
      )
      .all(patientId, targetDate);

    const activeMedications = db
      .prepare(
        `SELECT m.*
         FROM medications m
         WHERE m.patient_id = ? AND m.is_active = 1
         ORDER BY m.id DESC`
      )
      .all(patientId);

    const missedCalls = db
      .prepare(
        `SELECT mcl.*, m.medicine_name, m.dose, mr.scheduled_time
         FROM medication_call_logs mcl
         JOIN medication_reminders mr ON mcl.reminder_id = mr.id
         JOIN medications m ON mr.medication_id = m.id
         WHERE mcl.patient_id = ?
           AND mcl.call_status IN ('unanswered', 'no-answer', 'failed')
         ORDER BY mcl.id DESC
         LIMIT 20`
      )
      .all(patientId);

    const patientUser = db
      .prepare('SELECT u.preferred_language FROM patients p JOIN users u ON p.user_id = u.id WHERE p.id = ?')
      .get(patientId);

    return res.json({
      schedule,
      medications: schedule,
      active_medications: activeMedications,
      missed_calls: missedCalls,
      patient_call_language: (patientUser && patientUser.preferred_language) || 'en',
    });
  } catch (err) {
    console.error('Get patient medications for caregiver error:', err);
    return res.status(500).json({ error: 'Failed to fetch patient medication schedule' });
  }
});

router.put('/patients/:patientId/call-language', authenticateToken, (req, res) => {
  try {
    const patientId = parseInt(req.params.patientId, 10);
    const caregiver = getOwnCaregiver(req.user.id);
    if (!caregiver) return res.status(403).json({ error: 'Caregiver profile required' });

    const access = hasCaregiverConsent(caregiver.id, patientId);
    if (!access.authorized) return res.status(403).json({ error: 'Not linked to this patient' });
    if (!access.consented) return res.status(403).json({ error: 'Patient consent required' });

    const rawLang = String(req.body.language || req.body.call_language || 'en').trim().toLowerCase().slice(0, 2);
    if (!['en', 'te', 'hi', 'kn'].includes(rawLang)) {
      return res.status(400).json({ error: 'Supported languages: en, te, hi, kn' });
    }

    const patient = db.prepare('SELECT user_id FROM patients WHERE id = ?').get(patientId);
    if (!patient) return res.status(404).json({ error: 'Patient not found' });

    db.prepare('UPDATE users SET preferred_language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(rawLang, patient.user_id);

    return res.json({ message: 'Patient call language updated', call_language: rawLang });
  } catch (err) {
    console.error('Update patient call language error:', err);
    return res.status(500).json({ error: 'Failed to update call language' });
  }
});

router.get('/patients/:patientId/adherence', authenticateToken, (req, res) => {
  try {
    const patientId = parseInt(req.params.patientId, 10);
    const caregiver = getOwnCaregiver(req.user.id);
    if (!caregiver) return res.status(403).json({ error: 'Caregiver profile required' });

    const access = hasCaregiverConsent(caregiver.id, patientId);
    if (!access.authorized) return res.status(403).json({ error: 'Not linked to this patient' });
    if (!access.consented) return res.status(403).json({ error: 'Patient consent required' });

    const adherence = getPatientAdherence(patientId);
    return res.json({ adherence, ...adherence });
  } catch (err) {
    console.error('Get patient adherence error:', err);
    return res.status(500).json({ error: 'Failed to calculate adherence' });
  }
});

router.post('/emergencies/:id/acknowledge', authenticateToken, (req, res) => {
  try {
    const eventId = parseInt(req.params.id, 10);
    const existing = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(eventId);
    if (!existing) return res.status(404).json({ error: 'Emergency event not found' });

    db.prepare(
      `UPDATE emergency_events
       SET status = 'acknowledged', acknowledged_at = CURRENT_TIMESTAMP, acknowledged_by = ?
       WHERE id = ?`
    ).run(req.user.id, eventId);

    const updated = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(eventId);
    return res.json({ message: 'Emergency acknowledged', event: updated });
  } catch (err) {
    console.error('Caregiver acknowledge emergency error:', err);
    return res.status(500).json({ error: 'Failed to acknowledge emergency' });
  }
});

router.post('/emergencies/:id/resolve', authenticateToken, (req, res) => {
  try {
    const eventId = parseInt(req.params.id, 10);
    const existing = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(eventId);
    if (!existing) return res.status(404).json({ error: 'Emergency event not found' });

    const notes = req.body.resolutionNotes || req.body.resolution_notes || null;
    db.prepare(
      `UPDATE emergency_events
       SET status = 'resolved', resolved_at = CURRENT_TIMESTAMP, resolved_by = ?, resolution_notes = ?
       WHERE id = ?`
    ).run(req.user.id, notes ? String(notes).trim() : null, eventId);

    const updated = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(eventId);
    return res.json({ message: 'Emergency resolved', event: updated });
  } catch (err) {
    console.error('Caregiver resolve emergency error:', err);
    return res.status(500).json({ error: 'Failed to resolve emergency' });
  }
});

// ── Parameterized Routes (/:caregiverId/patients, /:patientId/dashboard, etc.) ──

router.get('/:caregiverId/patients', authenticateToken, (req, res) => {
  try {
    const caregiverId = parseInt(req.params.caregiverId, 10);
    if (Number.isNaN(caregiverId) || caregiverId <= 0) {
      return res.status(400).json({ error: 'Invalid caregiver ID' });
    }

    const caregiver = db.prepare('SELECT * FROM caregivers WHERE id = ?').get(caregiverId);
    if (!caregiver) {
      return res.status(404).json({ error: 'Caregiver not found' });
    }

    if (req.user.role !== 'admin' && caregiver.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Access denied: not authorized for this caregiver' });
    }

    const patients = db
      .prepare(
        `SELECT p.*, u.name, u.email, u.phone, u.preferred_language,
                cr.relationship, cr.is_primary, cr.status AS relationship_status,
                con.granted AS consent_granted, con.granted_at
         FROM caregiver_relationships cr
         JOIN patients p ON cr.patient_id = p.id
         JOIN users u ON p.user_id = u.id
         LEFT JOIN consent_records con
           ON con.patient_id = cr.patient_id
          AND con.caregiver_id = cr.caregiver_id
          AND con.granted = 1
          AND con.revoked_at IS NULL
         WHERE cr.caregiver_id = ?
           AND (cr.status = 'active' OR con.id IS NOT NULL)
         GROUP BY p.id
         ORDER BY cr.is_primary DESC, u.name ASC`
      )
      .all(caregiverId);

    return res.json({ patients });
  } catch (err) {
    console.error('Get caregiver patients error:', err);
    return res.status(500).json({ error: 'Failed to fetch caregiver patients' });
  }
});

router.get('/:patientId/dashboard', authenticateToken, (req, res) => {
  try {
    const patientId = parseInt(req.params.patientId, 10);
    if (Number.isNaN(patientId) || patientId <= 0) {
      return res.status(400).json({ error: 'Invalid patient ID' });
    }

    const patient = db
      .prepare(
        `SELECT p.*, u.name, u.email, u.phone, u.preferred_language
         FROM patients p
         JOIN users u ON p.user_id = u.id
         WHERE p.id = ?`
      )
      .get(patientId);

    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    let caregiver = null;
    let relationship = null;

    if (req.user.role !== 'admin') {
      caregiver = db.prepare('SELECT * FROM caregivers WHERE user_id = ?').get(req.user.id);
      if (!caregiver) {
        return res.status(403).json({ error: 'Access denied: caregiver profile required' });
      }

      const access = hasCaregiverConsent(caregiver.id, patientId);
      if (!access.authorized) {
        return res.status(403).json({ error: 'Access denied: no relationship with this patient' });
      }
      if (!access.consented) {
        return res.status(403).json({ error: 'Patient consent required before accessing medical details' });
      }
      relationship = access.relationship;
    }

    const medications = db
      .prepare(
        `SELECT * FROM medications
         WHERE patient_id = ? AND is_active = 1
         ORDER BY created_at DESC, id DESC`
      )
      .all(patientId);

    const todayReminders = db
      .prepare(
        `SELECT r.*, m.medicine_name, m.dose, m.special_instructions
         FROM medication_reminders r
         JOIN medications m ON r.medication_id = m.id
         WHERE r.patient_id = ? AND date(r.scheduled_time) = date('now')
         ORDER BY datetime(r.scheduled_time) ASC`
      )
      .all(patientId);

    const emergencyEvents = db
      .prepare(
        `SELECT * FROM emergency_events
         WHERE patient_id = ?
         ORDER BY datetime(triggered_at) DESC, id DESC
         LIMIT 20`
      )
      .all(patientId);

    const notifications = db
      .prepare(
        `SELECT * FROM notifications
         WHERE user_id = ?
         ORDER BY datetime(created_at) DESC, id DESC
         LIMIT 20`
      )
      .all(req.user.id);

    return res.json({
      patient,
      relationship,
      medications,
      today_reminders: todayReminders,
      adherence: getPatientAdherence(patientId),
      emergency_events: emergencyEvents,
      notifications,
    });
  } catch (err) {
    console.error('Get caregiver dashboard error:', err);
    return res.status(500).json({ error: 'Failed to load patient dashboard' });
  }
});

router.get('/:patientId/alerts', authenticateToken, (req, res) => {
  try {
    const patientId = parseInt(req.params.patientId, 10);
    if (Number.isNaN(patientId) || patientId <= 0) {
      return res.status(400).json({ error: 'Invalid patient ID' });
    }

    const patient = db.prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const caregiver = db
      .prepare('SELECT id, user_id FROM caregivers WHERE user_id = ?')
      .get(req.user.id);

    let alerts = [];
    if (caregiver) {
      const rel = db
        .prepare(
          `SELECT id FROM caregiver_relationships
           WHERE caregiver_id = ? AND patient_id = ? AND status != 'revoked'`
        )
        .get(caregiver.id, patientId);

      if (!rel && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Access denied: not linked to this patient' });
      }

      alerts = db
        .prepare(
          `SELECT * FROM notifications
           WHERE user_id = ? AND is_read = 0
           ORDER BY datetime(created_at) DESC, id DESC`
        )
        .all(caregiver.user_id);
    } else {
      const caregiverUsers = db
        .prepare(
          `SELECT c.user_id
           FROM caregiver_relationships cr
           JOIN caregivers c ON cr.caregiver_id = c.id
           WHERE cr.patient_id = ? AND cr.status != 'revoked'`
        )
        .all(patientId)
        .map((row) => row.user_id);

      if (caregiverUsers.length > 0) {
        const placeholders = caregiverUsers.map(() => '?').join(', ');
        alerts = db
          .prepare(
            `SELECT * FROM notifications
             WHERE user_id IN (${placeholders}) AND is_read = 0
             ORDER BY datetime(created_at) DESC, id DESC`
          )
          .all(...caregiverUsers);
      }
    }

    return res.json({ alerts });
  } catch (err) {
    console.error('Get caregiver alerts error:', err);
    return res.status(500).json({ error: 'Failed to fetch caregiver alerts' });
  }
});

router.post('/:patientId/consent', authenticateToken, (req, res) => {
  try {
    const patientId = parseInt(req.params.patientId, 10);
    if (Number.isNaN(patientId) || patientId <= 0) {
      return res.status(400).json({ error: 'Invalid patient ID' });
    }

    const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(patientId);
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    let caregiverId = req.body.caregiver_id ? parseInt(req.body.caregiver_id, 10) : null;
    if (!caregiverId && req.user.role === 'caregiver') {
      const ownCaregiver = db
        .prepare('SELECT id FROM caregivers WHERE user_id = ?')
        .get(req.user.id);
      if (ownCaregiver) caregiverId = ownCaregiver.id;
    }

    if (!caregiverId || Number.isNaN(caregiverId)) {
      return res.status(400).json({ error: 'Valid caregiver_id is required' });
    }

    const caregiver = db.prepare('SELECT * FROM caregivers WHERE id = ?').get(caregiverId);
    if (!caregiver) {
      return res.status(404).json({ error: 'Caregiver not found' });
    }

    const consentType = req.body.consent_type || 'data_sharing';
    const relationshipLabel = req.body.relationship || 'caregiver';

    const tx = db.transaction(() => {
      const consentRes = db
        .prepare(
          `INSERT INTO consent_records (patient_id, caregiver_id, consent_type, granted, granted_at)
           VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)`
        )
        .run(patientId, caregiverId, consentType);

      const existingRel = db
        .prepare(
          'SELECT * FROM caregiver_relationships WHERE caregiver_id = ? AND patient_id = ?'
        )
        .get(caregiverId, patientId);

      if (existingRel) {
        db.prepare(
          `UPDATE caregiver_relationships
           SET status = 'active'
           WHERE id = ?`
        ).run(existingRel.id);
      } else {
        db.prepare(
          `INSERT INTO caregiver_relationships (caregiver_id, patient_id, relationship, is_primary, status)
           VALUES (?, ?, ?, 1, 'active')`
        ).run(caregiverId, patientId, relationshipLabel);
      }

      const consent = db
        .prepare('SELECT * FROM consent_records WHERE id = ?')
        .get(consentRes.lastInsertRowid);
      const relationship = db
        .prepare(
          'SELECT * FROM caregiver_relationships WHERE caregiver_id = ? AND patient_id = ?'
        )
        .get(caregiverId, patientId);

      return { consent, relationship };
    });

    const { consent, relationship } = tx();

    return res.status(201).json({
      message: 'Caregiver consent recorded and relationship activated',
      consent,
      relationship,
    });
  } catch (err) {
    console.error('Record consent error:', err);
    return res.status(500).json({ error: 'Failed to record caregiver consent' });
  }
});

module.exports = router;
