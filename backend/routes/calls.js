const express = require('express');
const jwt = require('jsonwebtoken');
const { db } = require('../database/db');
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

function getCallService() {
  return require('../services/callService');
}

function getReminderService() {
  return require('../services/reminderService');
}

const VALID_MED_CALL_STATUSES = new Set([
  'initiated',
  'ringing',
  'answered',
  'completed',
  'unanswered',
  'failed',
  'busy',
  'no-answer',
]);

function normalizeMedCallStatus(status) {
  if (!status) return 'initiated';
  const s = String(status).toLowerCase();
  if (VALID_MED_CALL_STATUSES.has(s)) return s;
  if (s === 'in-progress') return 'answered';
  if (s === 'queued') return 'initiated';
  if (s === 'canceled' || s === 'cancelled') return 'failed';
  return 'initiated';
}

const DIGIT_RESPONSE_MAP = {
  '1': 'taken',
  '2': 'not_taken',
  '3': 'remind_later',
  '4': 'problem',
};

function resolvePatientIdForRequest(req, explicitId) {
  if (explicitId) {
    const parsed = parseInt(explicitId, 10);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  if (req.user && req.user.role === 'patient') {
    const ownPatient = db.prepare('SELECT id FROM patients WHERE user_id = ?').get(req.user.id);
    if (ownPatient) return ownPatient.id;
  }
  return null;
}

/**
 * GET /api/calls/active
 * GET /api/calls/active/:patientId
 * Return active ringing/initiated in-app calls for the patient (medication + emergency).
 */
async function handleGetActiveCalls(req, res) {
  try {
    const patientId = resolvePatientIdForRequest(req, req.params.patientId);
    if (!patientId) {
      return res.json({ medication_calls: [], emergency_calls: [] });
    }

    const reminderService = getReminderService();
    if (reminderService && typeof reminderService.processDueReminders === 'function') {
      try {
        await reminderService.processDueReminders();
      } catch (_) {
        // Non-fatal background check
      }
    }

    const callService = getCallService();

    const activeMedicationCalls = db
      .prepare(
        `SELECT mcl.*, m.medicine_name, m.dose, m.special_instructions, r.scheduled_time,
                COALESCE(r.call_language, m.call_language, u.preferred_language, 'en') AS effective_call_language,
                u.name AS patient_name, u.preferred_language
         FROM medication_call_logs mcl
         JOIN medication_reminders r ON mcl.reminder_id = r.id
         JOIN medications m ON r.medication_id = m.id
         JOIN patients p ON mcl.patient_id = p.id
         JOIN users u ON p.user_id = u.id
         WHERE mcl.patient_id = ?
           AND m.is_active = 1
           AND r.status != 'cancelled'
           AND mcl.call_status IN ('initiated', 'ringing', 'answered')
           AND mcl.patient_response IS NULL
           AND datetime(mcl.started_at) >= datetime('now', '-10 minutes')
         ORDER BY mcl.id DESC`
      )
      .all(patientId)
      .map((call) => ({
        ...call,
        script_data: callService.getMedicationCallScriptData({
          patientName: call.patient_name,
          medicationName: call.medicine_name,
          dose: call.dose,
          specialInstructions: call.special_instructions,
          language: call.effective_call_language || call.preferred_language || 'en',
        }),
      }));

    const activeEmergencyCalls = db
      .prepare(
        `SELECT ecl.*, ec.name AS contact_name, ec.phone AS contact_phone, ec.relationship,
                ee.status AS event_status, ee.latitude, ee.longitude,
                u.name AS patient_name, u.preferred_language
         FROM emergency_call_logs ecl
         JOIN emergency_events ee ON ecl.emergency_event_id = ee.id
         JOIN patients p ON ee.patient_id = p.id
         JOIN users u ON p.user_id = u.id
         LEFT JOIN emergency_contacts ec ON ecl.contact_id = ec.id
         WHERE ee.patient_id = ?
           AND ee.status IN ('active', 'acknowledged')
           AND ecl.call_status IN ('initiated', 'ringing')
         ORDER BY ecl.id ASC`
      )
      .all(patientId)
      .map((call) => ({
        ...call,
        script_data: callService.getEmergencyCallScriptData({
          patientName: call.patient_name,
          contactName: call.contact_name,
          language: call.preferred_language || 'en',
          latitude: call.latitude,
          longitude: call.longitude,
        }),
      }));

    return res.json({
      medication_calls: activeMedicationCalls,
      emergency_calls: activeEmergencyCalls,
    });
  } catch (err) {
    console.error('Get active calls error:', err);
    return res.status(500).json({ error: 'Failed to fetch active calls' });
  }
}

router.get('/active', authenticateToken, handleGetActiveCalls);
router.get('/active/:patientId', authenticateToken, handleGetActiveCalls);

/**
 * POST /api/calls/medication
 * Initiate a medication reminder voice call (in-app or Twilio) for a reminder or medication.
 */
router.post('/medication', authenticateToken, async (req, res) => {
  try {
    const { reminder_id, medication_id, language } = req.body;
    let reminderId = reminder_id ? parseInt(reminder_id, 10) : null;
    const medicationId = medication_id ? parseInt(medication_id, 10) : null;

    if ((!reminderId || Number.isNaN(reminderId)) && medicationId && !Number.isNaN(medicationId)) {
      const existingReminder = db
        .prepare(
          `SELECT id FROM medication_reminders
           WHERE medication_id = ? AND status IN ('pending', 'calling', 'snoozed')
           ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, datetime(scheduled_time) ASC
           LIMIT 1`
        )
        .get(medicationId);

      if (existingReminder) {
        reminderId = existingReminder.id;
      } else {
        const med = db.prepare('SELECT * FROM medications WHERE id = ?').get(medicationId);
        if (!med) {
          return res.status(404).json({ error: 'Medication not found' });
        }
        const now = new Date();
        const nowStr = now.toISOString().slice(0, 19).replace('T', ' ');
        const winStart = new Date(now.getTime() - 30 * 60000).toISOString().slice(0, 19).replace('T', ' ');
        const winEnd = new Date(now.getTime() + 120 * 60000).toISOString().slice(0, 19).replace('T', ' ');
        const newRem = db
          .prepare(
            `INSERT INTO medication_reminders
             (medication_id, patient_id, scheduled_time, status, retry_count, max_retries, reminder_window_start, reminder_window_end)
             VALUES (?, ?, ?, 'pending', 0, 3, ?, ?)`
          )
          .run(med.id, med.patient_id, nowStr, winStart, winEnd);
        reminderId = newRem.lastInsertRowid;
      }
    }

    if (!reminderId || Number.isNaN(reminderId) || reminderId <= 0) {
      return res.status(400).json({ error: 'Valid reminder_id or medication_id is required' });
    }

    const reminder = db
      .prepare(
        `SELECT r.*, m.medicine_name, m.dose, m.special_instructions,
                COALESCE(r.call_language, m.call_language, u.preferred_language, 'en') AS effective_call_language,
                p.emergency_phone, u.id AS patient_user_id, u.name AS patient_name, u.phone AS patient_phone, u.preferred_language
         FROM medication_reminders r
         JOIN medications m ON r.medication_id = m.id
         JOIN patients p ON r.patient_id = p.id
         JOIN users u ON p.user_id = u.id
         WHERE r.id = ?`
      )
      .get(reminderId);

    if (!reminder) {
      return res.status(404).json({ error: 'Medication reminder not found' });
    }

    // Prevent duplicate active ringing calls for the exact same reminder
    const existingActiveCall = db
      .prepare(
        `SELECT * FROM medication_call_logs
         WHERE reminder_id = ?
           AND call_status IN ('initiated', 'ringing', 'answered')
           AND patient_response IS NULL
           AND datetime(started_at) >= datetime('now', '-2 minutes')
         ORDER BY id DESC LIMIT 1`
      )
      .get(reminder.id);

    const callService = getCallService();
    const effectiveLang = language || reminder.effective_call_language || reminder.preferred_language || 'en';
    const scriptData = callService.getMedicationCallScriptData({
      patientName: reminder.patient_name,
      medicationName: reminder.medicine_name,
      dose: reminder.dose,
      specialInstructions: reminder.special_instructions,
      language: effectiveLang,
    });

    if (existingActiveCall) {
      return res.status(200).json({
        message: 'Active in-app medication call already ringing',
        duplicate_prevented: true,
        call_log: existingActiveCall,
        script_data: scriptData,
        reminder,
      });
    }

    const toPhone = reminder.patient_phone || reminder.emergency_phone || 'in-app-client';

    const callInfo = await callService.initiateMedicationCall({
      reminderId: reminder.id,
      patientId: reminder.patient_id,
      patientName: reminder.patient_name,
      phone: toPhone,
      language: effectiveLang,
      medicineName: reminder.medicine_name,
      dose: reminder.dose,
      specialInstructions: reminder.special_instructions,
    });

    const callSid = (callInfo && (callInfo.callSid || callInfo.sid || callInfo.call_sid)) || null;
    const callStatus = normalizeMedCallStatus(callInfo && (callInfo.status || callInfo.call_status));

    const logRes = db
      .prepare(
        `INSERT INTO medication_call_logs (reminder_id, patient_id, call_sid, call_status)
         VALUES (?, ?, ?, ?)`
      )
      .run(reminder.id, reminder.patient_id, callSid, callStatus);

    db.prepare(
      `UPDATE medication_reminders
       SET status = 'calling', updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(reminder.id);

    if (reminder.patient_user_id) {
      notificationService.createNotification({
        userId: reminder.patient_user_id,
        type: 'medication_call',
        title: `Incoming Voice Call: ${reminder.medicine_name}`,
        message: `MediVox voice reminder is calling for ${reminder.medicine_name} (${reminder.dose}).`,
        relatedEventType: 'medication_reminder',
        relatedEventId: reminder.id,
      });
    }

    const callLog = db
      .prepare('SELECT * FROM medication_call_logs WHERE id = ?')
      .get(logRes.lastInsertRowid);

    return res.status(201).json({
      message: 'Medication reminder call initiated',
      call_log: callLog,
      call_info: callInfo,
      script_data: scriptData,
      reminder,
    });
  } catch (err) {
    console.error('Initiate medication call error:', err);
    return res.status(500).json({ error: err.message || 'Failed to initiate medication call' });
  }
});

/**
 * POST /api/calls/in-app/respond
 * Handle patient answering, declining, or responding via UI/Voice during an In-App AI Call.
 */
router.post('/in-app/respond', authenticateToken, async (req, res) => {
  try {
    const {
      call_log_id,
      call_sid,
      reminder_id,
      status = 'completed',
      response = null,
      duration = null,
      notes = null,
    } = req.body;

    let callLog = null;
    if (call_log_id) {
      callLog = db.prepare('SELECT * FROM medication_call_logs WHERE id = ?').get(call_log_id);
    } else if (call_sid) {
      callLog = db.prepare('SELECT * FROM medication_call_logs WHERE call_sid = ?').get(call_sid);
    } else if (reminder_id) {
      callLog = db
        .prepare('SELECT * FROM medication_call_logs WHERE reminder_id = ? ORDER BY id DESC LIMIT 1')
        .get(reminder_id);
    }

    if (!callLog && !reminder_id) {
      return res.status(404).json({ error: 'Call log or reminder_id is required' });
    }

    const targetReminderId = (callLog && callLog.reminder_id) || parseInt(reminder_id, 10);
    const reminder = db
      .prepare(
        `SELECT mr.*, m.medicine_name, m.dose, u.name AS patient_name, u.preferred_language
         FROM medication_reminders mr
         JOIN medications m ON mr.medication_id = m.id
         JOIN patients p ON mr.patient_id = p.id
         JOIN users u ON p.user_id = u.id
         WHERE mr.id = ?`
      )
      .get(targetReminderId);

    if (!reminder) {
      return res.status(404).json({ error: 'Reminder not found' });
    }

    // Just marking the call as answered in-app (ringing -> answered)
    if (status === 'answered' && !response) {
      if (callLog) {
        db.prepare(
          `UPDATE medication_call_logs
           SET call_status = 'answered'
           WHERE id = ?`
        ).run(callLog.id);
        callLog = db.prepare('SELECT * FROM medication_call_logs WHERE id = ?').get(callLog.id);
      }
      return res.json({
        message: 'In-app call answered',
        call_log: callLog,
      });
    }

    // Patient did not answer / let call ring out -> do NOT claim missed dose!
    if (['unanswered', 'no-answer', 'failed'].includes(String(status).toLowerCase()) && !response) {
      const normalizedStatus = normalizeMedCallStatus(status);
      if (callLog) {
        db.prepare(
          `UPDATE medication_call_logs
           SET call_status = ?,
               response_details = COALESCE(?, 'In-app call went unanswered'),
               ended_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).run(normalizedStatus, notes, callLog.id);
      }

      const unansweredRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM medication_call_logs
           WHERE reminder_id = ? AND call_status IN ('unanswered', 'no-answer')`
        )
        .get(targetReminderId);
      const unansweredCount = unansweredRow ? unansweredRow.cnt : 1;

      const retryCount = Number(reminder.retry_count || 0);
      const maxRetries = Number(reminder.max_retries ?? 3);

      let nextReminder = null;
      if (retryCount < maxRetries) {
        const retryTime = new Date(Date.now() + 10 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
        db.prepare(
          `UPDATE medication_reminders
           SET status = 'pending',
               retry_count = ?,
               scheduled_time = ?,
               next_retry_time = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).run(retryCount + 1, retryTime, retryTime, targetReminderId);
        nextReminder = db.prepare('SELECT * FROM medication_reminders WHERE id = ?').get(targetReminderId);
      } else {
        db.prepare(
          `UPDATE medication_reminders
           SET status = 'missed',
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).run(targetReminderId);
      }

      // Immediately notify linked caregivers when a reminder call is not lifted / unanswered
      notificationService.notifyCaregiverMissedMedication({
        patientId: reminder.patient_id,
        medicationName: `${reminder.medicine_name} (not lifted / missed call #${unansweredCount})`,
        missedCount: unansweredCount,
        reminderId: targetReminderId,
      });

      return res.json({
        message: 'Missed / unanswered call recorded and caregiver notified',
        call_status: normalizedStatus,
        unanswered_count: unansweredCount,
        next_reminder: nextReminder,
      });
    }

    // Valid patient response ('taken', 'not_taken', 'remind_later', 'problem')
    const validResponses = ['taken', 'not_taken', 'remind_later', 'problem'];
    if (!validResponses.includes(response)) {
      return res.status(400).json({ error: `response must be one of: ${validResponses.join(', ')}` });
    }

    if (callLog) {
      db.prepare(
        `UPDATE medication_call_logs
         SET call_status = 'completed',
             patient_response = ?,
             response_details = COALESCE(?, response_details),
             duration = COALESCE(?, duration),
             ended_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(response, notes, duration ? parseInt(duration, 10) : null, callLog.id);
    }

    const reminderService = getReminderService();
    const result = await reminderService.handleReminderResponse(targetReminderId, response);

    const callService = getCallService();
    const scriptData = callService.getMedicationCallScriptData({
      patientName: reminder.patient_name,
      medicationName: reminder.medicine_name,
      dose: reminder.dose,
      language: reminder.preferred_language || 'en',
    });

    const updatedLog = callLog
      ? db.prepare('SELECT * FROM medication_call_logs WHERE id = ?').get(callLog.id)
      : null;

    return res.json({
      message: scriptData.confirmMessages[response] || 'Response recorded',
      confirmation_speech: scriptData.confirmMessages[response] || '',
      bcp47: scriptData.bcp47,
      call_log: updatedLog,
      result,
    });
  } catch (err) {
    console.error('In-app call respond error:', err);
    return res.status(500).json({ error: err.message || 'Failed to record in-app call response' });
  }
});

/**
 * POST /api/calls/in-app/emergency-respond
 * Update an in-app emergency contact call status (answered / unanswered / failed).
 * Immediately notifies linked caregivers if unanswered without any 10-minute delay.
 */
router.post('/in-app/emergency-respond', authenticateToken, (req, res) => {
  try {
    const { call_log_id, emergency_event_id, contact_id, status } = req.body;
    const statusStr = String(status || '').toLowerCase();

    if (!['answered', 'completed', 'unanswered', 'no-answer', 'failed'].includes(statusStr)) {
      return res.status(400).json({ error: 'Valid status (answered, unanswered, failed) is required' });
    }

    let logRow = null;
    if (call_log_id) {
      logRow = db.prepare('SELECT * FROM emergency_call_logs WHERE id = ?').get(call_log_id);
    } else if (emergency_event_id && contact_id) {
      logRow = db
        .prepare(
          'SELECT * FROM emergency_call_logs WHERE emergency_event_id = ? AND contact_id = ? ORDER BY id DESC LIMIT 1'
        )
        .get(emergency_event_id, contact_id);
    }

    if (!logRow) {
      return res.status(404).json({ error: 'Emergency call log not found' });
    }

    const isAnswered = ['answered', 'completed'].includes(statusStr) ? 1 : 0;
    const storedStatus = isAnswered ? 'answered' : statusStr === 'failed' ? 'failed' : 'unanswered';

    db.prepare(
      `UPDATE emergency_call_logs
       SET call_status = ?,
           answered = ?,
           ended_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(storedStatus, isAnswered, logRow.id);

    let caregiverAlerts = [];
    if (!isAnswered) {
      const event = db
        .prepare('SELECT * FROM emergency_events WHERE id = ?')
        .get(logRow.emergency_event_id);
      const contact = logRow.contact_id
        ? db.prepare('SELECT * FROM emergency_contacts WHERE id = ?').get(logRow.contact_id)
        : null;

      if (event) {
        caregiverAlerts = notificationService.notifyEmergencyContactsUnanswered({
          patientId: event.patient_id,
          emergencyEventId: event.id,
          unansweredContacts: [contact || { name: 'Emergency Contact' }],
        });
      }
    }

    const updatedLog = db
      .prepare(
        `SELECT ecl.*, ec.name AS contact_name, ec.phone AS contact_phone, ec.relationship
         FROM emergency_call_logs ecl
         LEFT JOIN emergency_contacts ec ON ecl.contact_id = ec.id
         WHERE ecl.id = ?`
      )
      .get(logRow.id);

    return res.json({
      message: isAnswered
        ? 'Emergency contact call marked as answered'
        : 'Emergency contact call unanswered — caregiver alerted immediately',
      call_log: updatedLog,
      caregiver_alerts_sent: caregiverAlerts.length,
    });
  } catch (err) {
    console.error('Emergency in-app respond error:', err);
    return res.status(500).json({ error: 'Failed to update emergency call status' });
  }
});

/**
 * POST /api/calls/emergency
 * Initiate emergency calls to all emergency contacts for an emergency event.
 */
router.post('/emergency', authenticateToken, async (req, res) => {
  try {
    const { emergency_event_id } = req.body;
    const eventId = parseInt(emergency_event_id, 10);
    if (Number.isNaN(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Valid emergency_event_id is required' });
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

    const contacts = db
      .prepare(
        `SELECT * FROM emergency_contacts
         WHERE patient_id = ?
         ORDER BY priority ASC, id ASC`
      )
      .all(event.patient_id);

    if (contacts.length === 0) {
      // No emergency contacts configured: immediately alert caregiver!
      notificationService.notifyEmergencyContactsUnanswered({
        patientId: event.patient_id,
        emergencyEventId: event.id,
        unansweredContacts: [{ name: 'No emergency contacts registered' }],
      });
      return res.json({
        message: 'No emergency contacts registered; caregiver alerted immediately',
        emergency_event_id: event.id,
        calls: [],
      });
    }

    const callService = getCallService();
    const results = [];

    for (const contact of contacts) {
      let callInfo;
      try {
        callInfo = await callService.initiateEmergencyCall({
          emergencyEventId: event.id,
          contact,
          contactId: contact.id,
          contactName: contact.name,
          contactPhone: contact.phone,
          patientName: event.patient_name,
          latitude: event.latitude,
          longitude: event.longitude,
          language: event.preferred_language || 'en',
        });
      } catch (callErr) {
        callInfo = { status: 'failed', error: callErr.message };
      }

      const callSid = (callInfo && (callInfo.callSid || callInfo.sid || callInfo.call_sid)) || null;
      const callStatus = (callInfo && (callInfo.status || callInfo.call_status)) || 'initiated';

      const existingLog = db
        .prepare(
          `SELECT id FROM emergency_call_logs
           WHERE emergency_event_id = ? AND contact_id = ?
           ORDER BY id DESC LIMIT 1`
        )
        .get(event.id, contact.id);

      let logId;
      if (existingLog) {
        db.prepare(
          `UPDATE emergency_call_logs
           SET call_sid = COALESCE(?, call_sid), call_status = ?
           WHERE id = ?`
        ).run(callSid, callStatus, existingLog.id);
        logId = existingLog.id;
      } else {
        const insertRes = db
          .prepare(
            `INSERT INTO emergency_call_logs (emergency_event_id, contact_id, call_sid, call_status, answered)
             VALUES (?, ?, ?, ?, 0)`
          )
          .run(event.id, contact.id, callSid, callStatus);
        logId = insertRes.lastInsertRowid;
      }

      const logRow = db.prepare('SELECT * FROM emergency_call_logs WHERE id = ?').get(logId);
      results.push({
        contact,
        call_log: logRow,
        call_info: callInfo,
      });
    }

    return res.json({
      message: 'Emergency calls initiated',
      emergency_event_id: event.id,
      calls: results,
    });
  } catch (err) {
    console.error('Initiate emergency calls error:', err);
    return res.status(500).json({ error: err.message || 'Failed to initiate emergency calls' });
  }
});

/**
 * POST /api/calls/webhook
 * Handle Twilio voice call webhook callbacks and DTMF Digits.
 */
router.post('/webhook', async (req, res) => {
  try {
    const CallSid = req.body.CallSid || req.query.CallSid;
    const CallStatus = req.body.CallStatus || req.query.CallStatus;
    const Digits = req.body.Digits || req.query.Digits;

    let medCallLog = null;
    if (CallSid) {
      medCallLog = db
        .prepare('SELECT * FROM medication_call_logs WHERE call_sid = ?')
        .get(CallSid);
    }

    if (medCallLog) {
      const normalizedStatus = CallStatus ? normalizeMedCallStatus(CallStatus) : medCallLog.call_status;
      const mappedResponse = Digits ? DIGIT_RESPONSE_MAP[String(Digits).trim()] || null : null;

      db.prepare(
        `UPDATE medication_call_logs
         SET call_status = ?,
             patient_response = COALESCE(?, patient_response),
             ended_at = CASE WHEN ? IN ('completed','failed','busy','no-answer','unanswered') THEN CURRENT_TIMESTAMP ELSE ended_at END
         WHERE id = ?`
      ).run(normalizedStatus, mappedResponse, normalizedStatus, medCallLog.id);

      if (mappedResponse) {
        try {
          const reminderService = getReminderService();
          if (reminderService && typeof reminderService.handleReminderResponse === 'function') {
            await reminderService.handleReminderResponse(medCallLog.reminder_id, mappedResponse, Digits);
          }
        } catch (svcErr) {
          console.error('reminderService.handleReminderResponse error:', svcErr);
        }
      }
    } else if (CallSid) {
      const emergLog = db
        .prepare('SELECT * FROM emergency_call_logs WHERE call_sid = ?')
        .get(CallSid);
      if (emergLog && CallStatus) {
        const statusLower = String(CallStatus).toLowerCase();
        const answered = ['in-progress', 'answered', 'completed'].includes(statusLower) ? 1 : emergLog.answered;
        db.prepare(
          `UPDATE emergency_call_logs
           SET call_status = ?, answered = ?
           WHERE id = ?`
        ).run(statusLower, answered, emergLog.id);

        if (['no-answer', 'unanswered', 'busy', 'failed'].includes(statusLower)) {
          const event = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(emergLog.emergency_event_id);
          const contact = emergLog.contact_id
            ? db.prepare('SELECT * FROM emergency_contacts WHERE id = ?').get(emergLog.contact_id)
            : null;
          if (event) {
            notificationService.notifyEmergencyContactsUnanswered({
              patientId: event.patient_id,
              emergencyEventId: event.id,
              unansweredContacts: [contact || { name: 'Emergency Contact' }],
            });
          }
        }
      }
    }

    let twimlMessage = 'Thank you for using MediVox. Goodbye.';
    if (Digits) {
      const digit = String(Digits).trim();
      if (digit === '1') {
        twimlMessage = 'Thank you. We have recorded that you took your medication. Stay healthy!';
      } else if (digit === '2') {
        twimlMessage = 'Thank you for letting us know. We will notify your caregiver to check in with you.';
      } else if (digit === '3') {
        twimlMessage = 'Got it. We will remind you again in 10 minutes.';
      } else if (digit === '4') {
        twimlMessage = 'We have noted that you are having a problem and are alerting your caregiver immediately.';
      } else {
        twimlMessage = 'Invalid input received. Please contact your caregiver if you need assistance.';
      }
    }

    const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice">${twimlMessage}</Say>
</Response>`;

    res.set('Content-Type', 'text/xml');
    return res.status(200).send(twiml);
  } catch (err) {
    console.error('Webhook error:', err);
    res.set('Content-Type', 'text/xml');
    return res.status(200).send(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Say>An error occurred. Goodbye.</Say></Response>'
    );
  }
});

/**
 * POST /api/calls/webhook/status
 * Handle Twilio call status callback updates by CallSid.
 */
router.post('/webhook/status', (req, res) => {
  try {
    const CallSid = req.body.CallSid || req.query.CallSid;
    const CallStatus = req.body.CallStatus || req.query.CallStatus;
    const CallDuration = req.body.CallDuration || req.query.CallDuration;

    if (!CallSid) {
      return res.status(400).json({ error: 'CallSid is required' });
    }

    let updatedType = null;

    const medLog = db
      .prepare('SELECT * FROM medication_call_logs WHERE call_sid = ?')
      .get(CallSid);

    if (medLog) {
      const normalized = normalizeMedCallStatus(CallStatus);
      const duration = CallDuration !== undefined ? parseInt(CallDuration, 10) || null : medLog.duration;
      const isTerminal = ['completed', 'failed', 'busy', 'no-answer', 'unanswered'].includes(normalized);

      db.prepare(
        `UPDATE medication_call_logs
         SET call_status = ?,
             duration = ?,
             ended_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE ended_at END
         WHERE id = ?`
      ).run(normalized, duration, isTerminal ? 1 : 0, medLog.id);
      updatedType = 'medication';
    } else {
      const emergLog = db
        .prepare('SELECT * FROM emergency_call_logs WHERE call_sid = ?')
        .get(CallSid);

      if (emergLog) {
        const statusStr = CallStatus ? String(CallStatus).toLowerCase() : emergLog.call_status;
        const answered = ['in-progress', 'answered', 'completed'].includes(statusStr) ? 1 : emergLog.answered;
        const isTerminal = ['completed', 'failed', 'busy', 'no-answer', 'canceled', 'unanswered'].includes(statusStr);

        db.prepare(
          `UPDATE emergency_call_logs
           SET call_status = ?,
               answered = ?,
               ended_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE ended_at END
           WHERE id = ?`
        ).run(statusStr, answered, isTerminal ? 1 : 0, emergLog.id);

        if (['no-answer', 'unanswered', 'busy', 'failed'].includes(statusStr)) {
          const event = db.prepare('SELECT * FROM emergency_events WHERE id = ?').get(emergLog.emergency_event_id);
          const contact = emergLog.contact_id
            ? db.prepare('SELECT * FROM emergency_contacts WHERE id = ?').get(emergLog.contact_id)
            : null;
          if (event) {
            notificationService.notifyEmergencyContactsUnanswered({
              patientId: event.patient_id,
              emergencyEventId: event.id,
              unansweredContacts: [contact || { name: 'Emergency Contact' }],
            });
          }
        }
        updatedType = 'emergency';
      }
    }

    return res.json({
      ok: true,
      call_sid: CallSid,
      updated: updatedType,
    });
  } catch (err) {
    console.error('Webhook status error:', err);
    return res.status(500).json({ error: 'Failed to update call status' });
  }
});

/**
 * GET /api/calls
 * GET /api/calls/:patientId
 * Get call history (both medication and emergency calls) for a patient.
 */
function handleGetCallHistory(req, res) {
  try {
    const patientId = resolvePatientIdForRequest(req, req.params.patientId);
    if (!patientId) {
      return res.status(400).json({ error: 'Valid patient ID is required' });
    }

    const patient = db.prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const medicationCalls = db
      .prepare(
        `SELECT mcl.*, m.medicine_name, m.dose, r.scheduled_time, 'medication' AS call_type
         FROM medication_call_logs mcl
         JOIN medication_reminders r ON mcl.reminder_id = r.id
         JOIN medications m ON r.medication_id = m.id
         WHERE mcl.patient_id = ?
         ORDER BY datetime(mcl.started_at) DESC, mcl.id DESC`
      )
      .all(patientId);

    const emergencyCalls = db
      .prepare(
        `SELECT ecl.*, ec.name AS contact_name, ec.phone AS contact_phone, ec.relationship,
                ee.status AS event_status, ee.triggered_at, 'emergency' AS call_type
         FROM emergency_call_logs ecl
         JOIN emergency_events ee ON ecl.emergency_event_id = ee.id
         LEFT JOIN emergency_contacts ec ON ecl.contact_id = ec.id
         WHERE ee.patient_id = ?
         ORDER BY datetime(ecl.started_at) DESC, ecl.id DESC`
      )
      .all(patientId);

    const allCalls = [...medicationCalls, ...emergencyCalls].sort((a, b) => {
      const timeA = new Date(a.started_at || 0).getTime();
      const timeB = new Date(b.started_at || 0).getTime();
      return timeB - timeA;
    });

    return res.json({
      medication_calls: medicationCalls,
      emergency_calls: emergencyCalls,
      all_calls: allCalls,
    });
  } catch (err) {
    console.error('Get call history error:', err);
    return res.status(500).json({ error: 'Failed to fetch call history' });
  }
}

router.get('/', authenticateToken, handleGetCallHistory);
router.get('/:patientId', authenticateToken, handleGetCallHistory);

module.exports = router;
