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

function toSqliteUtc(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function resolvePatientId(req, explicitId) {
  if (explicitId !== undefined && explicitId !== null) {
    const id = parseInt(explicitId, 10);
    if (!Number.isNaN(id) && id > 0) return id;
  }
  if (req.user && req.user.role === 'patient') {
    const row = db.prepare('SELECT id FROM patients WHERE user_id = ?').get(req.user.id);
    if (row) return row.id;
  }
  return null;
}

/**
 * Parses comma-separated timing strings such as "08:00, 14:00, 20:00",
 * "8:00 AM, 8:00 PM", or "morning, night" into [{ hours, minutes }].
 */
function parseTimingSlots(timingStr) {
  const keywordMap = {
    morning: { hours: 8, minutes: 0 },
    breakfast: { hours: 8, minutes: 0 },
    noon: { hours: 12, minutes: 0 },
    afternoon: { hours: 13, minutes: 0 },
    lunch: { hours: 13, minutes: 0 },
    evening: { hours: 18, minutes: 0 },
    dinner: { hours: 19, minutes: 0 },
    night: { hours: 21, minutes: 0 },
    bedtime: { hours: 22, minutes: 0 },
  };

  const parts = String(timingStr || '')
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const slots = [];

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (keywordMap[lower]) {
      slots.push(keywordMap[lower]);
      continue;
    }

    const match = lower.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
    if (match) {
      let hours = parseInt(match[1], 10);
      const minutes = match[2] ? parseInt(match[2], 10) : 0;
      const meridiem = match[3];

      if (meridiem === 'pm' && hours < 12) hours += 12;
      if (meridiem === 'am' && hours === 12) hours = 0;

      if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
        slots.push({ hours, minutes });
      }
    }
  }

  return slots.length > 0 ? slots : [{ hours: 9, minutes: 0 }];
}

/**
 * Convert a local YYYY-MM-DD date string + (hours, minutes) + client tz_offset_minutes
 * into the exact UTC Date instant (works identically on IST laptop and UTC Render server).
 */
function buildScheduledUtcDate(baseDateStr, dayOffset, hours, minutes, tzOffsetMinutes) {
  const safeOffset = Number.isFinite(Number(tzOffsetMinutes))
    ? Number(tzOffsetMinutes)
    : new Date().getTimezoneOffset();
  const dateParts = String(baseDateStr || '').split('-').map((n) => parseInt(n, 10));
  const localRef = new Date(Date.now() - safeOffset * 60000);
  const year = dateParts.length === 3 && !Number.isNaN(dateParts[0]) ? dateParts[0] : localRef.getUTCFullYear();
  const month = dateParts.length === 3 && !Number.isNaN(dateParts[1]) ? dateParts[1] - 1 : localRef.getUTCMonth();
  const day = dateParts.length === 3 && !Number.isNaN(dateParts[2]) ? dateParts[2] : localRef.getUTCDate();
  const utcWallMs = Date.UTC(year, month, day + dayOffset, hours, minutes, 0);
  return new Date(utcWallMs + safeOffset * 60000);
}

function getLocalDateString(tzOffsetMinutes) {
  const safeOffset = Number.isFinite(Number(tzOffsetMinutes))
    ? Number(tzOffsetMinutes)
    : new Date().getTimezoneOffset();
  return new Date(Date.now() - safeOffset * 60000).toISOString().slice(0, 10);
}

/**
 * Generates medication_reminders rows for a medication based on timing and duration.
 */
function createRemindersForMedication(medication, tzOffsetMinutes = new Date().getTimezoneOffset()) {
  const slots = parseTimingSlots(medication.timing);
  const rawDays = parseInt(medication.duration_days, 10);
  const days = !Number.isNaN(rawDays) && rawDays > 0 ? Math.min(rawDays, 365) : 1;

  const baseDateStr = medication.start_date || getLocalDateString(tzOffsetMinutes);
  const callLang = String(medication.call_language || 'en').trim().toLowerCase().slice(0, 2) || 'en';
  const insertStmt = db.prepare(
    `INSERT INTO medication_reminders
       (medication_id, patient_id, scheduled_time, status, retry_count, max_retries, reminder_window_start, reminder_window_end, call_language)
     VALUES (?, ?, ?, 'pending', 0, 3, ?, ?, ?)`
  );

  const created = [];

  for (let dayOffset = 0; dayOffset < days; dayOffset++) {
    for (const slot of slots) {
      const scheduled = buildScheduledUtcDate(baseDateStr, dayOffset, slot.hours, slot.minutes, tzOffsetMinutes);
      const windowStart = new Date(scheduled.getTime() - 30 * 60 * 1000);
      const windowEnd = new Date(scheduled.getTime() + 120 * 60 * 1000);

      const info = insertStmt.run(
        medication.id,
        medication.patient_id,
        toSqliteUtc(scheduled),
        toSqliteUtc(windowStart),
        toSqliteUtc(windowEnd),
        callLang
      );

      created.push({
        id: info.lastInsertRowid,
        medication_id: medication.id,
        patient_id: medication.patient_id,
        scheduled_time: toSqliteUtc(scheduled),
        status: 'pending',
        call_language: callLang,
        reminder_window_start: toSqliteUtc(windowStart),
        reminder_window_end: toSqliteUtc(windowEnd),
      });
    }
  }

  return created;
}

function handleGetReminders(req, res) {
  try {
    const patientId = resolvePatientId(req, req.params.patientId);
    if (!patientId) {
      return res.status(400).json({ error: 'Invalid patient ID' });
    }

    const patient = db.prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const reminders = db
      .prepare(
        `SELECT r.*, m.medicine_name, m.dose, m.timing, m.special_instructions
         FROM medication_reminders r
         JOIN medications m ON r.medication_id = m.id
         WHERE r.patient_id = ?
           AND m.is_active = 1
           AND r.status = 'pending'
           AND datetime(r.scheduled_time) >= datetime('now', '-2 hours')
         ORDER BY datetime(r.scheduled_time) ASC
         LIMIT 25`
      )
      .all(patientId);

    return res.json({ reminders });
  } catch (err) {
    console.error('Get upcoming reminders error:', err);
    return res.status(500).json({ error: 'Failed to fetch upcoming reminders' });
  }
}

function handleGetTodaySchedule(req, res) {
  try {
    const patientId = resolvePatientId(req, req.params.patientId);
    if (!patientId) {
      return res.status(400).json({ error: 'Invalid patient ID' });
    }

    const patient = db.prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const tzOffset = Number.isFinite(Number(req.query.tz_offset_minutes))
      ? Number(req.query.tz_offset_minutes)
      : new Date().getTimezoneOffset();
    const targetDate = req.query.date || getLocalDateString(tzOffset);
    const dayStartUtc = toSqliteUtc(buildScheduledUtcDate(targetDate, 0, 0, 0, tzOffset));
    const dayEndUtc = toSqliteUtc(buildScheduledUtcDate(targetDate, 1, 0, 0, tzOffset));

    const schedule = db
      .prepare(
        `SELECT r.*, m.medicine_name, m.dose, m.timing, m.frequency, m.duration_days, m.special_instructions
         FROM medication_reminders r
         JOIN medications m ON r.medication_id = m.id
         WHERE r.patient_id = ?
           AND m.is_active = 1
           AND r.status != 'cancelled'
           AND datetime(r.scheduled_time) >= datetime(?)
           AND datetime(r.scheduled_time) < datetime(?)
         ORDER BY datetime(r.scheduled_time) ASC`
      )
      .all(patientId, dayStartUtc, dayEndUtc);

    const summary = {
      date: targetDate,
      total: schedule.length,
      completed: schedule.filter((s) => s.status === 'completed').length,
      pending: schedule.filter((s) => ['pending', 'calling'].includes(s.status)).length,
      snoozed: schedule.filter((s) => s.status === 'snoozed').length,
      missed: schedule.filter((s) => s.status === 'missed').length,
    };

    return res.json({ summary, schedule, medications: schedule });
  } catch (err) {
    console.error('Get today schedule error:', err);
    return res.status(500).json({ error: "Failed to fetch today's medication schedule" });
  }
}

function handleGetPatientHistory(req, res) {
  try {
    const patientId = resolvePatientId(req, req.params.patientId);
    if (!patientId) {
      return res.status(400).json({ error: 'Invalid patient ID' });
    }

    const rows = db
      .prepare(
        `SELECT r.id AS reminder_id, r.medication_id, r.scheduled_time, r.status, r.retry_count,
                m.medicine_name, m.dose,
                c.call_status, c.patient_response, c.response_details, c.started_at, c.ended_at
         FROM medication_reminders r
         JOIN medications m ON r.medication_id = m.id
         LEFT JOIN medication_call_logs c
           ON c.id = (
             SELECT id FROM medication_call_logs
             WHERE reminder_id = r.id
             ORDER BY id DESC LIMIT 1
           )
         WHERE r.patient_id = ?
           AND (r.status != 'pending' OR c.id IS NOT NULL)
         ORDER BY COALESCE(datetime(c.ended_at), datetime(r.updated_at), datetime(r.scheduled_time)) DESC
         LIMIT 50`
      )
      .all(patientId);

    return res.json({ history: rows, logs: rows });
  } catch (err) {
    console.error('Get patient medication history error:', err);
    return res.status(500).json({ error: 'Failed to fetch medication history' });
  }
}

// Self-scoped routes (must come before /:patientId)
router.get('/reminders', authenticateToken, handleGetReminders);
router.get('/today', authenticateToken, handleGetTodaySchedule);
router.get('/history', authenticateToken, handleGetPatientHistory);

router.get('/:patientId/reminders', authenticateToken, handleGetReminders);
router.get('/:patientId/today', authenticateToken, handleGetTodaySchedule);
router.get('/:patientId/history', authenticateToken, (req, res) => {
  // Could be patientId OR medicationId depending on caller; check if :patientId matches a medication when caller wants single med history
  const id = parseInt(req.params.patientId, 10);
  if (Number.isNaN(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid ID' });
  }

  const med = db.prepare('SELECT * FROM medications WHERE id = ?').get(id);
  const patient = db.prepare('SELECT id FROM patients WHERE id = ?').get(id);

  // If authenticated as a patient whose own patient.id matches `id` and caller passed patientId, return full patient history unless ?scope=medication
  if (patient && req.query.scope !== 'medication' && (!med || (req.user.role === 'patient' && patient.id === resolvePatientId(req)))) {
    return handleGetPatientHistory(req, res);
  }

  if (med) {
    const reminders = db
      .prepare('SELECT * FROM medication_reminders WHERE medication_id = ? ORDER BY datetime(scheduled_time) DESC')
      .all(id);
    const callLogs = db
      .prepare(
        `SELECT c.*, r.scheduled_time, r.status AS reminder_status
         FROM medication_call_logs c
         JOIN medication_reminders r ON c.reminder_id = r.id
         WHERE r.medication_id = ?
         ORDER BY datetime(c.started_at) DESC, c.id DESC`
      )
      .all(id);
    return res.json({ medication: med, reminders, call_logs: callLogs, history: callLogs });
  }

  return handleGetPatientHistory(req, res);
});

/**
 * GET /api/medications/:patientId
 * Get all active medications for a patient (is_active = 1).
 */
router.get('/:patientId', authenticateToken, (req, res) => {
  try {
    const patientId = parseInt(req.params.patientId, 10);
    if (Number.isNaN(patientId) || patientId <= 0) {
      return res.status(400).json({ error: 'Invalid patient ID' });
    }

    const patient = db.prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const medications = db
      .prepare(
        `SELECT * FROM medications
         WHERE patient_id = ? AND is_active = 1
         ORDER BY created_at DESC, id DESC`
      )
      .all(patientId);

    return res.json({ medications });
  } catch (err) {
    console.error('Get active medications error:', err);
    return res.status(500).json({ error: 'Failed to fetch medications' });
  }
});

/**
 * POST /api/medications
 * Create a new medication and generate scheduled reminders based on timing and duration.
 */
router.post('/', authenticateToken, (req, res) => {
  try {
    const {
      medicine_name,
      dose,
      timing,
      frequency = null,
      duration_days = 7,
      start_date = null,
      tz_offset_minutes = null,
      patient_id,
      recovery_plan_id = null,
      special_instructions = null,
      call_language = null,
    } = req.body;

    const resolvedPatientId = resolvePatientId(req, patient_id);

    if (!medicine_name || !String(medicine_name).trim()) {
      return res.status(400).json({ error: 'medicine_name is required' });
    }
    if (!dose || !String(dose).trim()) {
      return res.status(400).json({ error: 'dose is required' });
    }
    if (!timing || !String(timing).trim()) {
      return res.status(400).json({ error: 'timing is required' });
    }
    if (!resolvedPatientId) {
      return res.status(400).json({ error: 'patient_id is required' });
    }

    const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(resolvedPatientId);
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    // If a Guardian/Caregiver is adding tablets, verify active consent link
    if (req.user.role === 'caregiver') {
      const caregiver = db.prepare('SELECT id FROM caregivers WHERE user_id = ?').get(req.user.id);
      const rel = caregiver
        ? db.prepare(
            `SELECT cr.status,
                    (SELECT granted FROM consent_records con
                     WHERE con.patient_id = cr.patient_id AND con.caregiver_id = cr.caregiver_id AND con.revoked_at IS NULL
                     ORDER BY con.id DESC LIMIT 1) AS granted
             FROM caregiver_relationships cr
             WHERE cr.caregiver_id = ? AND cr.patient_id = ? AND cr.status != 'revoked'`
          ).get(caregiver.id, patient.id)
        : null;
      const hasConsent = rel && (rel.status === 'active' || rel.granted === 1);
      if (!hasConsent) {
        return res.status(403).json({ error: 'Patient consent or connection code required before adding tablets' });
      }
    }

    if (recovery_plan_id !== null && recovery_plan_id !== undefined) {
      const plan = db.prepare('SELECT id FROM recovery_plans WHERE id = ?').get(recovery_plan_id);
      if (!plan) {
        return res.status(404).json({ error: 'Recovery plan not found' });
      }
    }

    const resolvedTzOffset = Number.isFinite(Number(tz_offset_minutes))
      ? Number(tz_offset_minutes)
      : new Date().getTimezoneOffset();
    const resolvedStartDate = start_date || getLocalDateString(resolvedTzOffset);
    const parsedDays = parseInt(duration_days, 10);
    const resolvedDays = !Number.isNaN(parsedDays) && parsedDays > 0 ? parsedDays : 1;

    let endDate = null;
    const startObj = new Date(`${resolvedStartDate}T00:00:00Z`);
    if (!Number.isNaN(startObj.getTime())) {
      const endObj = new Date(startObj.getTime() + (resolvedDays - 1) * 86400000);
      endDate = endObj.toISOString().slice(0, 10);
    }

    const patientLangRow = db
      .prepare('SELECT u.preferred_language FROM patients p JOIN users u ON p.user_id = u.id WHERE p.id = ?')
      .get(patient.id);
    const resolvedCallLanguage = ['en', 'te', 'hi', 'kn'].includes(String(call_language || '').trim().toLowerCase().slice(0, 2))
      ? String(call_language).trim().toLowerCase().slice(0, 2)
      : (patientLangRow && patientLangRow.preferred_language) || 'en';

    const tx = db.transaction(() => {
      const insertMed = db
        .prepare(
          `INSERT INTO medications
             (recovery_plan_id, patient_id, medicine_name, dose, timing, frequency, duration_days, start_date, end_date, special_instructions, call_language, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(
          recovery_plan_id || null,
          patient.id,
          String(medicine_name).trim(),
          String(dose).trim(),
          String(timing).trim(),
          frequency ? String(frequency).trim() : null,
          resolvedDays,
          resolvedStartDate,
          endDate,
          special_instructions ? String(special_instructions).trim() : null,
          resolvedCallLanguage
        );

      const medication = db
        .prepare('SELECT * FROM medications WHERE id = ?')
        .get(insertMed.lastInsertRowid);

      const reminders = createRemindersForMedication(medication, resolvedTzOffset);
      return { medication, reminders };
    });

    const { medication, reminders } = tx();

    if (req.user.role === 'caregiver' && patient.user_id) {
      const cgUser = db.prepare('SELECT name FROM users WHERE id = ?').get(req.user.id);
      const addedBy = (cgUser && cgUser.name) || 'Your guardian';
      db.prepare(
        `INSERT INTO notifications (user_id, type, title, message, related_event_type, related_event_id)
         VALUES (?, 'medication_added', ?, ?, 'medication', ?)`
      ).run(
        patient.user_id,
        'New Tablet Added by Guardian',
        `${addedBy} added ${medication.medicine_name} (${medication.dose}) at ${medication.timing}.`,
        medication.id
      );
    }

    return res.status(201).json({
      message: 'Medication and reminders created successfully',
      medication,
      reminders_created: reminders.length,
      reminders,
    });
  } catch (err) {
    console.error('Create medication error:', err);
    return res.status(500).json({ error: 'Failed to create medication' });
  }
});

/**
 * Helper to resolve reminder & medication from `:id` (either reminderId or medicationId).
 */
function resolveTargetReminder(idParam, preferredStatuses = ['pending', 'calling', 'snoozed']) {
  const id = parseInt(idParam, 10);
  if (Number.isNaN(id) || id <= 0) return { error: 'Invalid ID', status: 400 };

  const asReminder = db.prepare('SELECT * FROM medication_reminders WHERE id = ?').get(id);
  const asMedication = db.prepare('SELECT * FROM medications WHERE id = ?').get(id);

  if (asReminder && preferredStatuses.includes(asReminder.status)) {
    const med = db.prepare('SELECT * FROM medications WHERE id = ?').get(asReminder.medication_id);
    return { reminder: asReminder, medication: med };
  }

  if (asMedication) {
    const placeholders = preferredStatuses.map(() => '?').join(', ');
    const rem = db
      .prepare(
        `SELECT * FROM medication_reminders
         WHERE medication_id = ? AND status IN (${placeholders})
         ORDER BY CASE WHEN datetime(scheduled_time) <= datetime('now') THEN 0 ELSE 1 END,
                  datetime(scheduled_time) ASC
         LIMIT 1`
      )
      .get(asMedication.id, ...preferredStatuses);
    if (rem) return { reminder: rem, medication: asMedication };
  }

  if (asReminder) {
    const med = db.prepare('SELECT * FROM medications WHERE id = ?').get(asReminder.medication_id);
    return { reminder: asReminder, medication: med };
  }

  if (!asMedication) {
    return { error: 'Medication or reminder not found', status: 404 };
  }

  return { error: 'No active reminder found for this medication', status: 404 };
}

/**
 * POST /api/medications/:id/confirm
 * Patient confirms taking medication (patient-reported).
 */
router.post('/:id/confirm', authenticateToken, (req, res) => {
  try {
    const resolved = resolveTargetReminder(req.params.id, ['pending', 'calling', 'snoozed']);
    if (resolved.error) {
      return res.status(resolved.status).json({ error: resolved.error });
    }

    const { reminder, medication } = resolved;
    const details = req.body && req.body.notes ? String(req.body.notes) : 'Confirmed by patient via app';

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE medication_reminders
         SET status = 'completed', updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(reminder.id);

      const logResult = db
        .prepare(
          `INSERT INTO medication_call_logs
             (reminder_id, patient_id, call_status, patient_response, response_details, ended_at)
           VALUES (?, ?, 'completed', 'taken', ?, CURRENT_TIMESTAMP)`
        )
        .run(reminder.id, medication.patient_id, details);

      const updatedReminder = db
        .prepare('SELECT * FROM medication_reminders WHERE id = ?')
        .get(reminder.id);
      const callLog = db
        .prepare('SELECT * FROM medication_call_logs WHERE id = ?')
        .get(logResult.lastInsertRowid);

      return { updatedReminder, callLog };
    });

    const { updatedReminder, callLog } = tx();

    return res.json({
      message: 'Medication intake confirmed (patient-reported)',
      medication,
      reminder: updatedReminder,
      call_log: callLog,
    });
  } catch (err) {
    console.error('Confirm medication error:', err);
    return res.status(500).json({ error: 'Failed to confirm medication' });
  }
});

/**
 * POST /api/medications/:id/remind-later
 * Patient requests a 10-minute snooze reminder within the approved window.
 */
router.post('/:id/remind-later', authenticateToken, (req, res) => {
  try {
    const resolved = resolveTargetReminder(req.params.id, ['pending', 'calling']);
    if (resolved.error) {
      return res.status(resolved.status).json({ error: resolved.error });
    }

    const { reminder, medication } = resolved;

    const existingQueuedSnooze = db
      .prepare(
        `SELECT * FROM medication_reminders
         WHERE medication_id = ?
           AND status = 'pending'
           AND retry_count > 0
           AND datetime(scheduled_time) > datetime('now')
           AND datetime(scheduled_time) <= datetime('now', '+15 minutes')
         LIMIT 1`
      )
      .get(medication.id);

    if (existingQueuedSnooze) {
      return res.status(409).json({
        error: 'A 10-minute reminder is already scheduled for this medication',
        existing_reminder: existingQueuedSnooze,
      });
    }

    const now = new Date();
    if (reminder.reminder_window_end) {
      const windowEnd = new Date(reminder.reminder_window_end.replace(' ', 'T') + 'Z');
      if (!Number.isNaN(windowEnd.getTime()) && now > windowEnd) {
        return res.status(400).json({ error: 'Reminder window has expired for this dose' });
      }
    }

    if (reminder.retry_count >= reminder.max_retries) {
      return res.status(400).json({ error: 'Maximum snooze retries reached for this reminder' });
    }

    const newScheduledDate = new Date(now.getTime() + 10 * 60 * 1000);
    const newScheduledStr = toSqliteUtc(newScheduledDate);
    const nextRetryCount = reminder.retry_count + 1;

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE medication_reminders
         SET status = 'snoozed',
             retry_count = ?,
             next_retry_time = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(nextRetryCount, newScheduledStr, reminder.id);

      const newReminderRes = db
        .prepare(
          `INSERT INTO medication_reminders
             (medication_id, patient_id, scheduled_time, status, retry_count, max_retries, reminder_window_start, reminder_window_end)
           VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`
        )
        .run(
          medication.id,
          medication.patient_id,
          newScheduledStr,
          nextRetryCount,
          reminder.max_retries,
          reminder.reminder_window_start,
          reminder.reminder_window_end
        );

      const updatedOriginal = db
        .prepare('SELECT * FROM medication_reminders WHERE id = ?')
        .get(reminder.id);
      const newReminder = db
        .prepare('SELECT * FROM medication_reminders WHERE id = ?')
        .get(newReminderRes.lastInsertRowid);

      return { updatedOriginal, newReminder };
    });

    const { updatedOriginal, newReminder } = tx();

    return res.status(201).json({
      message: 'Reminder snoozed for 10 minutes',
      snoozed_reminder: updatedOriginal,
      new_reminder: newReminder,
    });
  } catch (err) {
    console.error('Remind later error:', err);
    return res.status(500).json({ error: 'Failed to snooze medication reminder' });
  }
});

/**
 * POST /api/medications/:id/problem
 * Patient reports a problem taking medication; immediately alerts linked caregivers.
 */
router.post('/:id/problem', authenticateToken, (req, res) => {
  try {
    const resolved = resolveTargetReminder(req.params.id, ['pending', 'calling', 'snoozed', 'completed', 'missed']);
    if (resolved.error) {
      return res.status(resolved.status).json({ error: resolved.error });
    }

    const { reminder, medication } = resolved;
    const notes = req.body && req.body.notes ? String(req.body.notes).trim() : 'Patient reported an issue taking medication';

    db.prepare(
      `INSERT INTO medication_call_logs
         (reminder_id, patient_id, call_status, patient_response, response_details, ended_at)
       VALUES (?, ?, 'completed', 'problem', ?, CURRENT_TIMESTAMP)`
    ).run(reminder.id, medication.patient_id, notes);

    const patientInfo = db
      .prepare(
        `SELECT u.name AS patient_name FROM patients p JOIN users u ON p.user_id = u.id WHERE p.id = ?`
      )
      .get(medication.patient_id);

    const caregivers = db
      .prepare(
        `SELECT c.user_id
         FROM caregiver_relationships cr
         JOIN caregivers c ON cr.caregiver_id = c.id
         WHERE cr.patient_id = ? AND cr.status IN ('active', 'accepted', 'approved')`
      )
      .all(medication.patient_id);

    for (const cg of caregivers) {
      notificationService.createNotification({
        userId: cg.user_id,
        type: 'medication_problem',
        title: `URGENT: Medication Problem Reported by ${patientInfo ? patientInfo.patient_name : 'Patient'}`,
        message: `${medication.medicine_name} (${medication.dose}): ${notes}`,
        relatedEventType: 'medication_reminder',
        relatedEventId: reminder.id,
      });
    }

    return res.json({
      message: 'Medication issue reported and caregiver notified',
      medication,
      reminder,
    });
  } catch (err) {
    console.error('Report medication problem error:', err);
    return res.status(500).json({ error: 'Failed to report medication problem' });
  }
});

/**
 * PATCH /api/medications/:id/call-language
 * Update the AI call language for a scheduled medicine & its future pending reminders.
 */
router.patch('/:id/call-language', authenticateToken, (req, res) => {
  try {
    const medId = parseInt(req.params.id, 10);
    const med = db.prepare('SELECT * FROM medications WHERE id = ?').get(medId);
    if (!med) return res.status(404).json({ error: 'Medication not found' });

    if (req.user.role === 'caregiver') {
      const cg = db.prepare('SELECT id FROM caregivers WHERE user_id = ?').get(req.user.id);
      const rel = cg
        ? db.prepare("SELECT status FROM caregiver_relationships WHERE caregiver_id = ? AND patient_id = ? AND status = 'active'").get(cg.id, med.patient_id)
        : null;
      if (!rel) return res.status(403).json({ error: 'Active patient consent required' });
    }

    const lang = String(req.body.call_language || req.body.language || 'en').trim().toLowerCase().slice(0, 2);
    if (!['en', 'te', 'hi', 'kn'].includes(lang)) {
      return res.status(400).json({ error: 'Supported call languages: en, te, hi, kn' });
    }

    db.prepare('UPDATE medications SET call_language = ? WHERE id = ?').run(lang, medId);
    db.prepare("UPDATE medication_reminders SET call_language = ?, updated_at = CURRENT_TIMESTAMP WHERE medication_id = ? AND status IN ('pending', 'snoozed')").run(lang, medId);

    const updated = db.prepare('SELECT * FROM medications WHERE id = ?').get(medId);
    return res.json({ message: 'Medicine call language updated', medication: updated });
  } catch (err) {
    console.error('Update medicine call language error:', err);
    return res.status(500).json({ error: 'Failed to update call language' });
  }
});

/**
 * DELETE /api/medications/clear-all
 * Clear all active medicines and cancel pending/snoozed reminders for the target patient
 * (or all active consented patients for a Guardian when scope=all_patients).
 */
router.delete('/clear-all', authenticateToken, (req, res) => {
  try {
    const scopeAll = (req.query.scope || (req.body && req.body.scope)) === 'all_patients';
    const rawPatientId = req.query.patient_id || (req.body && req.body.patient_id);

    const clearForPatients = (ids) => {
      let medsCleared = 0;
      let remindersCancelled = 0;
      const tx = db.transaction(() => {
        for (const pid of ids) {
          const mRes = db
            .prepare('UPDATE medications SET is_active = 0 WHERE patient_id = ? AND is_active = 1')
            .run(pid);
          const rRes = db
            .prepare("UPDATE medication_reminders SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE patient_id = ? AND status != 'cancelled'")
            .run(pid);
          medsCleared += Number(mRes.changes || 0);
          remindersCancelled += Number(rRes.changes || 0);
        }
      });
      tx();
      return { medsCleared, remindersCancelled };
    };

    if (req.user.role === 'caregiver') {
      const cg = db.prepare('SELECT id FROM caregivers WHERE user_id = ?').get(req.user.id);
      if (!cg) return res.status(403).json({ error: 'Caregiver profile required' });

      let targetPatientIds = [];
      if (scopeAll && !rawPatientId) {
        const rows = db
          .prepare("SELECT patient_id FROM caregiver_relationships WHERE caregiver_id = ? AND status = 'active'")
          .all(cg.id);
        targetPatientIds = rows.map((r) => r.patient_id);
      } else {
        const patientId = parseInt(rawPatientId, 10);
        if (!patientId || Number.isNaN(patientId)) {
          return res.status(400).json({ error: 'Valid patient_id is required' });
        }
        const rel = db
          .prepare("SELECT status FROM caregiver_relationships WHERE caregiver_id = ? AND patient_id = ? AND status = 'active'")
          .get(cg.id, patientId);
        if (!rel) return res.status(403).json({ error: 'Active patient consent required' });
        targetPatientIds = [patientId];
      }

      const { medsCleared, remindersCancelled } = clearForPatients(targetPatientIds);
      return res.json({
        message: 'All scheduled medicines cleared',
        cleared_medications: medsCleared,
        cancelled_reminders: remindersCancelled,
      });
    }

    const patientId = resolvePatientId(req, rawPatientId);
    if (!patientId) return res.status(400).json({ error: 'Patient profile not found' });
    const ownPatientId = resolvePatientId({ user: req.user }, null);
    if (ownPatientId && patientId !== ownPatientId) {
      return res.status(403).json({ error: 'Cannot clear another patient schedule' });
    }

    const { medsCleared, remindersCancelled } = clearForPatients([patientId]);
    return res.json({
      message: 'All scheduled medicines cleared',
      cleared_medications: medsCleared,
      cancelled_reminders: remindersCancelled,
    });
  } catch (err) {
    console.error('Clear all medications error:', err);
    return res.status(500).json({ error: 'Failed to clear all medicines' });
  }
});

/**
 * DELETE /api/medications/:id
 * Stop/remove a medicine from the patient's active schedule and cancel pending reminders.
 */
router.delete('/:id', authenticateToken, (req, res) => {
  try {
    const medId = parseInt(req.params.id, 10);
    const med = db.prepare('SELECT * FROM medications WHERE id = ?').get(medId);
    if (!med) return res.status(404).json({ error: 'Medication not found' });

    if (req.user.role === 'caregiver') {
      const cg = db.prepare('SELECT id FROM caregivers WHERE user_id = ?').get(req.user.id);
      const rel = cg
        ? db.prepare("SELECT status FROM caregiver_relationships WHERE caregiver_id = ? AND patient_id = ? AND status = 'active'").get(cg.id, med.patient_id)
        : null;
      if (!rel) return res.status(403).json({ error: 'Active patient consent required' });
    }

    db.prepare('UPDATE medications SET is_active = 0 WHERE id = ?').run(medId);
    db.prepare("UPDATE medication_reminders SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE medication_id = ? AND status != 'cancelled'").run(medId);

    return res.json({ message: 'Medicine removed from schedule' });
  } catch (err) {
    console.error('Delete medication schedule error:', err);
    return res.status(500).json({ error: 'Failed to remove medicine' });
  }
});

router.createRemindersForMedication = createRemindersForMedication;

module.exports = router;
