const express = require('express');
const jwt = require('jsonwebtoken');
const { db } = require('../database/db');
const callService = require('../services/callService');
const notificationService = require('../services/notificationService');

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

/**
 * POST /api/emergency/sos
 * Trigger an emergency SOS event, initiate calls to registered emergency contacts,
 * and notify linked caregivers immediately.
 */
router.post('/sos', authenticateToken, async (req, res) => {
  try {
    let { patient_id, latitude = null, longitude = null, location_accuracy = null, accuracy = null } = req.body;
    const resolvedAccuracy = location_accuracy !== null ? location_accuracy : accuracy;

    if (!patient_id && req.user.role === 'patient') {
      const ownPatient = db
        .prepare('SELECT id FROM patients WHERE user_id = ?')
        .get(req.user.id);
      if (ownPatient) patient_id = ownPatient.id;
    }

    if (!patient_id) {
      return res.status(400).json({ error: 'patient_id is required' });
    }

    const patient = db
      .prepare(
        `SELECT p.*, u.name AS patient_name, u.phone AS patient_phone, u.preferred_language
         FROM patients p
         JOIN users u ON p.user_id = u.id
         WHERE p.id = ?`
      )
      .get(patient_id);

    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const tx = db.transaction(() => {
      const eventResult = db
        .prepare(
          `INSERT INTO emergency_events (patient_id, status, latitude, longitude, location_accuracy)
           VALUES (?, 'active', ?, ?, ?)`
        )
        .run(
          patient.id,
          latitude !== null && latitude !== undefined ? Number(latitude) : null,
          longitude !== null && longitude !== undefined ? Number(longitude) : null,
          resolvedAccuracy !== null && resolvedAccuracy !== undefined ? Number(resolvedAccuracy) : null
        );

      const eventId = eventResult.lastInsertRowid;

      const contacts = db
        .prepare(
          `SELECT * FROM emergency_contacts
           WHERE patient_id = ?
           ORDER BY priority ASC, id ASC`
        )
        .all(patient.id);

      const insertCallLog = db.prepare(
        `INSERT INTO emergency_call_logs (emergency_event_id, contact_id, call_status, answered)
         VALUES (?, ?, 'initiated', 0)`
      );

      const callLogs = contacts.map((contact) => {
        const logRes = insertCallLog.run(eventId, contact.id);
        return db.prepare('SELECT * FROM emergency_call_logs WHERE id = ?').get(logRes.lastInsertRowid);
      });

      const event = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(eventId);
      return { event, contacts, callLogs };
    });

    const { event, contacts, callLogs } = tx();

    // Immediately notify linked caregivers of the SOS event
    const sentNotifications = notificationService.notifyCaregiverEmergency({
      patientId: patient.id,
      emergencyEventId: event.id,
      latitude: event.latitude,
      longitude: event.longitude,
    });

    // Initiate calls (in-app or Twilio) to both emergency contacts
    const updatedCallLogs = [];
    for (let i = 0; i < contacts.length; i++) {
      const contact = contacts[i];
      const logRow = callLogs[i];
      try {
        const callInfo = await callService.initiateEmergencyCall({
          emergencyEventId: event.id,
          contact,
          contactId: contact.id,
          contactName: contact.name,
          contactPhone: contact.phone,
          patientName: patient.patient_name,
          latitude: event.latitude,
          longitude: event.longitude,
          language: patient.preferred_language || 'en',
        });

        db.prepare(
          `UPDATE emergency_call_logs
           SET call_sid = ?, call_status = ?
           WHERE id = ?`
        ).run(callInfo.callSid || null, callInfo.status || 'ringing', logRow.id);

        const refreshed = db
          .prepare(
            `SELECT ecl.*, ec.name AS contact_name, ec.phone AS contact_phone, ec.relationship
             FROM emergency_call_logs ecl
             LEFT JOIN emergency_contacts ec ON ecl.contact_id = ec.id
             WHERE ecl.id = ?`
          )
          .get(logRow.id);
        updatedCallLogs.push({ ...refreshed, script_data: callInfo.scriptData });
      } catch (callErr) {
        db.prepare(
          `UPDATE emergency_call_logs SET call_status = 'failed', ended_at = CURRENT_TIMESTAMP WHERE id = ?`
        ).run(logRow.id);
        notificationService.notifyEmergencyContactsUnanswered({
          patientId: patient.id,
          emergencyEventId: event.id,
          unansweredContacts: [contact],
        });
        updatedCallLogs.push({ ...logRow, call_status: 'failed' });
      }
    }

    if (contacts.length === 0) {
      notificationService.notifyEmergencyContactsUnanswered({
        patientId: patient.id,
        emergencyEventId: event.id,
        unansweredContacts: [{ name: 'No emergency contacts registered' }],
      });
    }

    return res.status(201).json({
      message: 'Emergency SOS triggered successfully',
      event: {
        ...event,
        caregiverNotified: sentNotifications.length > 0,
        callStatus: contacts.length > 0 ? 'ringing' : 'unanswered',
      },
      contacts,
      call_logs: updatedCallLogs,
      notifications_sent: sentNotifications.length,
    });
  } catch (err) {
    console.error('Emergency SOS error:', err);
    return res.status(500).json({ error: 'Failed to trigger emergency SOS' });
  }
});

/**
 * GET /api/emergency/event/:id
 * GET /api/emergency/:id/status
 * Get specific emergency event with call logs and contact details.
 */
function handleGetEventDetails(req, res) {
  try {
    const eventId = parseInt(req.params.id, 10);
    if (Number.isNaN(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Invalid emergency event ID' });
    }

    const event = db
      .prepare(
        `SELECT e.*, u.name AS patient_name, u.phone AS patient_phone, u.preferred_language
         FROM emergency_events e
         JOIN patients p ON e.patient_id = p.id
         JOIN users u ON p.user_id = u.id
         WHERE e.id = ?`
      )
      .get(eventId);

    if (!event) {
      return res.status(404).json({ error: 'Emergency event not found' });
    }

    const callLogs = db
      .prepare(
        `SELECT ecl.*, ec.name AS contact_name, ec.phone AS contact_phone, ec.relationship, ec.priority
         FROM emergency_call_logs ecl
         LEFT JOIN emergency_contacts ec ON ecl.contact_id = ec.id
         WHERE ecl.emergency_event_id = ?
         ORDER BY ec.priority ASC, ecl.id ASC`
      )
      .all(eventId)
      .map((log) => ({
        ...log,
        script_data: callService.getEmergencyCallScriptData({
          patientName: event.patient_name,
          contactName: log.contact_name,
          language: event.preferred_language || 'en',
          latitude: event.latitude,
          longitude: event.longitude,
        }),
      }));

    const anyAnswered = callLogs.some((c) => c.answered === 1);
    const anyRinging = callLogs.some((c) => ['initiated', 'ringing'].includes(c.call_status));
    const aggregateCallStatus = anyAnswered ? 'answered' : anyRinging ? 'initiated' : callLogs.length ? 'unanswered' : 'unanswered';

    return res.json({
      event: {
        ...event,
        callStatus: aggregateCallStatus,
        call_logs: callLogs,
      },
      call_logs: callLogs,
    });
  } catch (err) {
    console.error('Get emergency event error:', err);
    return res.status(500).json({ error: 'Failed to fetch emergency event' });
  }
}

router.get('/event/:id', authenticateToken, handleGetEventDetails);
router.get('/:id/status', authenticateToken, handleGetEventDetails);

/**
 * GET /api/emergency
 * GET /api/emergency/:patientId
 * Get emergency events for a patient (most recent first).
 */
function handleGetPatientEmergencies(req, res) {
  try {
    let patientId = req.params.patientId ? parseInt(req.params.patientId, 10) : null;
    if (!patientId && req.user.role === 'patient') {
      const own = db.prepare('SELECT id FROM patients WHERE user_id = ?').get(req.user.id);
      if (own) patientId = own.id;
    }

    if (!patientId || Number.isNaN(patientId) || patientId <= 0) {
      return res.status(400).json({ error: 'Invalid patient ID' });
    }

    const patient = db.prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const events = db
      .prepare(
        `SELECT * FROM emergency_events
         WHERE patient_id = ?
         ORDER BY datetime(triggered_at) DESC, id DESC`
      )
      .all(patientId)
      .map((ev) => ({
        ...ev,
        call_logs: db
          .prepare(
            `SELECT ecl.*, ec.name AS contact_name, ec.phone AS contact_phone
             FROM emergency_call_logs ecl
             LEFT JOIN emergency_contacts ec ON ecl.contact_id = ec.id
             WHERE ecl.emergency_event_id = ?`
          )
          .all(ev.id),
      }));

    return res.json({ events });
  } catch (err) {
    console.error('Get patient emergency events error:', err);
    return res.status(500).json({ error: 'Failed to fetch emergency events' });
  }
}

router.get('/', authenticateToken, handleGetPatientEmergencies);
router.get('/:patientId', authenticateToken, handleGetPatientEmergencies);

/**
 * POST /api/emergency/:id/acknowledge
 */
router.post('/:id/acknowledge', authenticateToken, (req, res) => {
  try {
    const eventId = parseInt(req.params.id, 10);
    if (Number.isNaN(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Invalid emergency event ID' });
    }

    const existing = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(eventId);
    if (!existing) {
      return res.status(404).json({ error: 'Emergency event not found' });
    }

    if (existing.status === 'resolved' || existing.status === 'cancelled') {
      return res.status(400).json({ error: `Cannot acknowledge an event that is already ${existing.status}` });
    }

    db.prepare(
      `UPDATE emergency_events
       SET status = 'acknowledged',
           acknowledged_at = CURRENT_TIMESTAMP,
           acknowledged_by = ?
       WHERE id = ?`
    ).run(req.user.id, eventId);

    const updated = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(eventId);

    return res.json({
      message: 'Emergency event acknowledged',
      event: updated,
    });
  } catch (err) {
    console.error('Acknowledge emergency error:', err);
    return res.status(500).json({ error: 'Failed to acknowledge emergency event' });
  }
});

/**
 * POST /api/emergency/:id/resolve
 */
router.post('/:id/resolve', authenticateToken, (req, res) => {
  try {
    const eventId = parseInt(req.params.id, 10);
    if (Number.isNaN(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Invalid emergency event ID' });
    }

    const existing = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(eventId);
    if (!existing) {
      return res.status(404).json({ error: 'Emergency event not found' });
    }

    const notes = req.body.resolution_notes || req.body.resolutionNotes || null;

    db.prepare(
      `UPDATE emergency_events
       SET status = 'resolved',
           resolved_at = CURRENT_TIMESTAMP,
           resolved_by = ?,
           resolution_notes = ?
       WHERE id = ?`
    ).run(req.user.id, notes ? String(notes).trim() : null, eventId);

    const updated = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(eventId);

    return res.json({
      message: 'Emergency event resolved',
      event: updated,
    });
  } catch (err) {
    console.error('Resolve emergency error:', err);
    return res.status(500).json({ error: 'Failed to resolve emergency event' });
  }
});

module.exports = router;
