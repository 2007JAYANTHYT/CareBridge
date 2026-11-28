const cron = require('node-cron');
const { db } = require('../database/db');
const callService = require('./callService');
const notificationService = require('./notificationService');

let scheduledTask = null;
let fastPollInterval = null;
let isProcessing = false;

/**
 * Format a Date (or date-like string) into SQLite UTC 'YYYY-MM-DD HH:MM:SS' format
 * so comparisons against SQLite datetime('now') are exact.
 */
function toSqliteUtcString(input) {
  if (!input) return null;
  const date = input instanceof Date ? input : parseUtcDate(input);
  if (!date || Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date value: ${input}`);
  }
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Parse either SQLite 'YYYY-MM-DD HH:MM:SS' (treated as UTC) or ISO-8601 strings into a Date.
 */
function parseUtcDate(value) {
  if (value instanceof Date) return value;
  if (typeof value !== 'string') return new Date(value);
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed.replace(' ', 'T')}Z`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T00:00:00Z`);
  }
  return new Date(trimmed);
}

/**
 * Reset any reminders left in 'calling' state from a previous crashed process back to 'pending'.
 */
function resetStuckCallingReminders() {
  try {
    const result = db
      .prepare(
        `UPDATE medication_reminders
         SET status = 'pending',
             updated_at = CURRENT_TIMESTAMP
         WHERE status = 'calling'`
      )
      .run();

    if (result.changes > 0) {
      console.log(`[ReminderService] Reset ${result.changes} stuck 'calling' reminder(s) to 'pending'`);
    }
    return result.changes;
  } catch (err) {
    console.error('[ReminderService] Failed to reset stuck calling reminders:', err.message);
    return 0;
  }
}

// Recover any orphaned 'calling' reminders when the service module loads.
resetStuckCallingReminders();

/**
 * Insert or update the latest medication_call_logs row for a reminder.
 */
function upsertCallLogResponse(reminderId, patientId, response, details = null) {
  const latestLog = db
    .prepare(
      `SELECT id FROM medication_call_logs
       WHERE reminder_id = ?
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(reminderId);

  if (latestLog) {
    db.prepare(
      `UPDATE medication_call_logs
       SET call_status = 'completed',
           patient_response = ?,
           response_details = COALESCE(?, response_details),
           ended_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(response, details, latestLog.id);
    return latestLog.id;
  }

  const insertResult = db
    .prepare(
      `INSERT INTO medication_call_logs
       (reminder_id, patient_id, call_status, patient_response, response_details, ended_at)
       VALUES (?, ?, 'completed', ?, ?, CURRENT_TIMESTAMP)`
    )
    .run(reminderId, patientId, response, details);
  return insertResult.lastInsertRowid;
}

/**
 * Process due pending reminders and check for missed reminders.
 */
async function processDueReminders() {
  if (isProcessing) {
    return { skipped: true };
  }

  isProcessing = true;
  let callsTriggered = 0;
  let missedProcessed = 0;

  try {
    const dueReminders = db
      .prepare(
        `SELECT
           mr.*,
           m.medicine_name,
           m.dose,
           m.is_active AS medication_active,
           COALESCE(mr.call_language, m.call_language, u.preferred_language, 'en') AS effective_call_language,
           p.emergency_phone,
           u.id AS patient_user_id,
           u.name AS patient_name,
           u.phone AS patient_phone,
           u.preferred_language
         FROM medication_reminders mr
         JOIN medications m ON m.id = mr.medication_id
         JOIN patients p ON p.id = mr.patient_id
         JOIN users u ON u.id = p.user_id
         WHERE mr.status = 'pending'
           AND mr.scheduled_time <= datetime('now')
           AND (mr.reminder_window_end IS NULL OR mr.reminder_window_end >= datetime('now'))
           AND m.is_active = 1
         ORDER BY mr.scheduled_time ASC`
      )
      .all();

    const baseUrl = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

    for (const reminder of dueReminders) {
      // Atomically claim the reminder so concurrent runs cannot process it twice.
      const claimResult = db
        .prepare(
          `UPDATE medication_reminders
           SET status = 'calling',
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'pending'`
        )
        .run(reminder.id);

      if (claimResult.changes !== 1) {
        continue;
      }

      const patientPhone = reminder.patient_phone || reminder.emergency_phone;
      const callbackUrl = `${baseUrl}/api/calls/twiml/medication/${reminder.id}`;

      try {
        const callResult = await callService.initiateMedicationCall({
          patientPhone,
          patientName: reminder.patient_name,
          medicationName: reminder.medicine_name,
          dose: reminder.dose,
          language: reminder.effective_call_language || reminder.preferred_language || 'en',
          reminderId: reminder.id,
          callbackUrl,
        });

        // Create the call log entry if not already created by simulated call completion.
        const existingLog = db
          .prepare('SELECT id FROM medication_call_logs WHERE call_sid = ? LIMIT 1')
          .get(callResult.callSid);

        if (!existingLog) {
          const initialCallStatus =
            callResult && callResult.status === 'ringing' ? 'ringing' : 'initiated';
          db.prepare(
            `INSERT INTO medication_call_logs
             (reminder_id, patient_id, call_sid, call_status)
             VALUES (?, ?, ?, ?)`
          ).run(reminder.id, reminder.patient_id, callResult.callSid, initialCallStatus);
        }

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

        callsTriggered += 1;
      } catch (callErr) {
        console.error(
          `[ReminderService] Failed to initiate call for reminder ${reminder.id}:`,
          callErr.message
        );
        // Revert to pending so it can be retried or marked missed by window expiry.
        db.prepare(
          `UPDATE medication_reminders
           SET status = 'pending',
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'calling'`
        ).run(reminder.id);
      }
    }

    const missed = await checkMissedReminders();
    missedProcessed = missed.length;

    if (callsTriggered > 0 || missedProcessed > 0) {
      console.log(
        `[ReminderService] Cycle complete: ${callsTriggered} call(s) triggered, ${missedProcessed} missed reminder(s) processed`
      );
    }

    return { skipped: false, callsTriggered, missedProcessed };
  } finally {
    isProcessing = false;
  }
}

/**
 * Start the background medication reminder cron job (runs every minute).
 */
function startReminderScheduler() {
  resetStuckCallingReminders();

  if (scheduledTask) {
    return scheduledTask;
  }

  scheduledTask = cron.schedule('* * * * *', async () => {
    try {
      await processDueReminders();
    } catch (err) {
      console.error('[ReminderService] Scheduler tick error:', err.message);
    }
  });

  if (!fastPollInterval) {
    fastPollInterval = setInterval(() => {
      processDueReminders().catch((err) => {
        console.error('[ReminderService] Fast check error:', err.message);
      });
    }, 5000);
    if (typeof fastPollInterval.unref === 'function') {
      fastPollInterval.unref();
    }
  }

  setTimeout(() => {
    processDueReminders().catch(() => {});
  }, 1500);

  console.log('[ReminderService] Medication reminder scheduler started (every 10s + cron)');
  return scheduledTask;
}

/**
 * Stop the background medication reminder cron job gracefully.
 */
function stopReminderScheduler() {
  if (fastPollInterval) {
    clearInterval(fastPollInterval);
    fastPollInterval = null;
  }
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
    console.log('[ReminderService] Medication reminder scheduler stopped');
  }
}

/**
 * Schedule a medication reminder if an identical pending reminder does not already exist.
 */
function scheduleReminder(medicationId, patientId, scheduledTime, windowStart = null, windowEnd = null) {
  const scheduledDate = parseUtcDate(scheduledTime);
  if (!scheduledDate || Number.isNaN(scheduledDate.getTime())) {
    throw new Error(`Invalid scheduledTime: ${scheduledTime}`);
  }

  const formattedScheduled = toSqliteUtcString(scheduledDate);
  const start = windowStart
    ? toSqliteUtcString(windowStart)
    : toSqliteUtcString(new Date(scheduledDate.getTime() - 30 * 60 * 1000));
  const end = windowEnd
    ? toSqliteUtcString(windowEnd)
    : toSqliteUtcString(new Date(scheduledDate.getTime() + 30 * 60 * 1000));

  const existing = db
    .prepare(
      `SELECT * FROM medication_reminders
       WHERE medication_id = ? AND scheduled_time = ? AND status = 'pending'
       LIMIT 1`
    )
    .get(medicationId, formattedScheduled);

  if (existing) {
    return existing;
  }

  const result = db
    .prepare(
      `INSERT INTO medication_reminders
       (medication_id, patient_id, scheduled_time, status, reminder_window_start, reminder_window_end)
       VALUES (?, ?, ?, 'pending', ?, ?)`
    )
    .run(medicationId, patientId, formattedScheduled, start, end);

  return db
    .prepare('SELECT * FROM medication_reminders WHERE id = ?')
    .get(result.lastInsertRowid);
}

/**
 * Handle a patient's DTMF or in-app response to a medication reminder.
 * Supported responses: 'taken', 'not_taken', 'remind_later', 'problem'.
 */
async function handleReminderResponse(reminderId, response) {
  const reminder = db
    .prepare(
      `SELECT mr.*, m.medicine_name, m.dose, p.user_id AS patient_user_id, u.name AS patient_name
       FROM medication_reminders mr
       JOIN medications m ON m.id = mr.medication_id
       JOIN patients p ON p.id = mr.patient_id
       JOIN users u ON u.id = p.user_id
       WHERE mr.id = ?`
    )
    .get(reminderId);

  if (!reminder) {
    throw new Error(`Reminder not found: ${reminderId}`);
  }

  if (response === 'taken') {
    db.prepare(
      `UPDATE medication_reminders
       SET status = 'completed',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(reminderId);

    upsertCallLogResponse(reminderId, reminder.patient_id, 'taken');

    return { status: 'completed', response: 'taken', reminderId };
  }

  if (response === 'not_taken') {
    db.prepare(
      `UPDATE medication_reminders
       SET status = 'completed',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(reminderId);

    upsertCallLogResponse(reminderId, reminder.patient_id, 'not_taken');

    const missedRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM medication_reminders
         WHERE patient_id = ? AND status = 'missed'`
      )
      .get(reminder.patient_id);

    const missedCount = (missedRow ? missedRow.cnt : 0) + 1;

    notificationService.notifyCaregiverMissedMedication({
      patientId: reminder.patient_id,
      medicationName: reminder.medicine_name,
      missedCount,
      reminderId,
    });

    return { status: 'completed', response: 'not_taken', reminderId };
  }

  if (response === 'remind_later') {
    upsertCallLogResponse(reminderId, reminder.patient_id, 'remind_later');

    const retryCount = Number(reminder.retry_count || 0);
    const maxRetries = Number(reminder.max_retries ?? 3);
    const snoozeDate = new Date(Date.now() + 10 * 60 * 1000);
    const snoozeSqlite = toSqliteUtcString(snoozeDate);
    const windowEndDate = reminder.reminder_window_end
      ? parseUtcDate(reminder.reminder_window_end)
      : null;

    const withinRetries = retryCount < maxRetries;
    const withinWindow = !windowEndDate || snoozeDate <= windowEndDate;

    if (withinRetries && withinWindow) {
      const nextRetryCount = retryCount + 1;

      const newReminder = db.transaction(() => {
        db.prepare(
          `UPDATE medication_reminders
           SET status = 'snoozed',
               retry_count = ?,
               next_retry_time = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).run(nextRetryCount, snoozeSqlite, reminderId);

        // Prevent duplicate pending snoozed reminders for the same medication & retry
        const existingPending = db
          .prepare(
            `SELECT * FROM medication_reminders
             WHERE medication_id = ?
               AND status = 'pending'
               AND retry_count = ?
               AND reminder_window_end IS ?
             LIMIT 1`
          )
          .get(reminder.medication_id, nextRetryCount, reminder.reminder_window_end);

        if (existingPending) {
          return existingPending;
        }

        const insertRes = db
          .prepare(
            `INSERT INTO medication_reminders
             (medication_id, patient_id, scheduled_time, status, retry_count, max_retries, reminder_window_start, reminder_window_end)
             VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`
          )
          .run(
            reminder.medication_id,
            reminder.patient_id,
            snoozeSqlite,
            nextRetryCount,
            maxRetries,
            reminder.reminder_window_start,
            reminder.reminder_window_end
          );

        return db
          .prepare('SELECT * FROM medication_reminders WHERE id = ?')
          .get(insertRes.lastInsertRowid);
      })();

      return {
        status: 'snoozed',
        response: 'remind_later',
        reminderId,
        nextReminder: newReminder,
      };
    }

    // Retries exhausted or past allowed window -> mark completed and notify caregiver
    db.prepare(
      `UPDATE medication_reminders
       SET status = 'completed',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(reminderId);

    const missedRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM medication_reminders
         WHERE patient_id = ? AND status = 'missed'`
      )
      .get(reminder.patient_id);

    notificationService.notifyCaregiverMissedMedication({
      patientId: reminder.patient_id,
      medicationName: reminder.medicine_name,
      missedCount: (missedRow ? missedRow.cnt : 0) + 1,
      reminderId,
    });

    return {
      status: 'completed',
      response: 'remind_later',
      snoozed: false,
      reminderId,
    };
  }

  if (response === 'problem') {
    db.prepare(
      `UPDATE medication_reminders
       SET status = 'completed',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(reminderId);

    upsertCallLogResponse(
      reminderId,
      reminder.patient_id,
      'problem',
      'Patient reported a problem via medication reminder'
    );

    const caregivers = db
      .prepare(
        `SELECT c.id AS caregiver_id, c.user_id
         FROM caregiver_relationships cr
         JOIN caregivers c ON c.id = cr.caregiver_id
         WHERE cr.patient_id = ?
           AND cr.status IN ('active', 'accepted', 'approved')`
      )
      .all(reminder.patient_id);

    for (const caregiver of caregivers) {
      notificationService.createNotification({
        userId: caregiver.user_id,
        type: 'medication_problem',
        title: `URGENT: Medication Problem Reported by ${reminder.patient_name}`,
        message: `${reminder.patient_name} reported a problem while taking ${reminder.medicine_name} (${reminder.dose}). Please check on them immediately.`,
        relatedEventType: 'medication_reminder',
        relatedEventId: reminderId,
      });

      db.prepare(
        `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, details)
         VALUES (?, 'MEDICATION_PROBLEM_REPORTED', 'medication_reminder', ?, ?)`
      ).run(
        caregiver.user_id,
        reminderId,
        JSON.stringify({
          patientId: reminder.patient_id,
          medicationName: reminder.medicine_name,
        })
      );
    }

    return { status: 'completed', response: 'problem', reminderId };
  }

  throw new Error(`Unsupported reminder response: ${response}`);
}

/**
 * Find pending reminders whose reminder window has expired, mark them 'missed',
 * and notify linked caregivers.
 */
async function checkMissedReminders() {
  const expired = db
    .prepare(
      `SELECT mr.*, m.medicine_name
       FROM medication_reminders mr
       JOIN medications m ON m.id = mr.medication_id
       WHERE mr.status = 'pending'
         AND mr.reminder_window_end IS NOT NULL
         AND mr.reminder_window_end < datetime('now')`
    )
    .all();

  const processed = [];

  for (const reminder of expired) {
    const updateRes = db
      .prepare(
        `UPDATE medication_reminders
         SET status = 'missed',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'pending'`
      )
      .run(reminder.id);

    if (updateRes.changes !== 1) {
      continue;
    }

    const missedCountRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM medication_reminders
         WHERE patient_id = ? AND status = 'missed'`
      )
      .get(reminder.patient_id);

    notificationService.notifyCaregiverMissedMedication({
      patientId: reminder.patient_id,
      medicationName: reminder.medicine_name,
      missedCount: missedCountRow ? missedCountRow.cnt : 1,
      reminderId: reminder.id,
    });

    processed.push(reminder);
  }

  return processed;
}

/**
 * Create scheduled reminders for a medication across its date range and daily timings.
 * Skips past times and prevents duplicate reminders.
 */
function createRemindersForMedication(medication, tzOffsetMinutes = new Date().getTimezoneOffset()) {
  if (!medication || !medication.id || !medication.patient_id) {
    throw new Error('Medication object with id and patient_id is required');
  }

  const timingStr = String(medication.timing || '08:00 AM');
  const keywordMap = {
    morning: '08:00 AM',
    breakfast: '08:00 AM',
    noon: '12:00 PM',
    afternoon: '01:00 PM',
    lunch: '01:00 PM',
    evening: '06:00 PM',
    dinner: '07:00 PM',
    night: '09:00 PM',
    bedtime: '10:00 PM',
  };
  const timings = timingStr
    .split(/[,;]+/)
    .map((t) => {
      const clean = t.trim();
      const kw = keywordMap[clean.toLowerCase()];
      return kw || clean;
    })
    .map((t) => {
      const m = t.toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/);
      if (!m) return null;
      let hour = parseInt(m[1], 10);
      const minute = m[2] ? parseInt(m[2], 10) : 0;
      const mer = m[3] || '';
      if (mer.startsWith('p') && hour < 12) hour += 12;
      if (mer.startsWith('a') && hour === 12) hour = 0;
      if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
      return { hour, minute };
    })
    .filter(Boolean);

  if (timings.length === 0) {
    return [];
  }

  const safeOffset = Number.isFinite(Number(tzOffsetMinutes))
    ? Number(tzOffsetMinutes)
    : new Date().getTimezoneOffset();
  const now = new Date();
  const localNow = new Date(now.getTime() - safeOffset * 60000);
  const startDay = medication.start_date
    ? parseUtcDate(medication.start_date)
    : new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate()));

  let endDay;
  if (medication.end_date) {
    endDay = parseUtcDate(medication.end_date);
  } else {
    const durationDays = Math.max(1, parseInt(medication.duration_days, 10) || 7);
    endDay = new Date(startDay.getTime() + (durationDays - 1) * 24 * 60 * 60 * 1000);
  }

  const created = [];
  const startUtcMs = Date.UTC(
    startDay.getUTCFullYear(),
    startDay.getUTCMonth(),
    startDay.getUTCDate()
  );
  const endUtcMs = Date.UTC(
    endDay.getUTCFullYear(),
    endDay.getUTCMonth(),
    endDay.getUTCDate()
  );

  const oneDayMs = 24 * 60 * 60 * 1000;

  for (let dayMs = startUtcMs; dayMs <= endUtcMs; dayMs += oneDayMs) {
    const dayDate = new Date(dayMs);
    const year = dayDate.getUTCFullYear();
    const month = dayDate.getUTCMonth();
    const date = dayDate.getUTCDate();

    for (const slot of timings) {
      const { hour, minute } = slot;

      const scheduledDate = new Date(Date.UTC(year, month, date, hour, minute, 0) + safeOffset * 60000);
      if (scheduledDate.getTime() + 2 * 60 * 60 * 1000 < now.getTime()) {
        continue;
      }

      const formattedScheduled = toSqliteUtcString(scheduledDate);
      const duplicate = db
        .prepare(
          `SELECT * FROM medication_reminders
           WHERE medication_id = ? AND scheduled_time = ? AND status IN ('pending', 'calling', 'completed', 'snoozed')
           LIMIT 1`
        )
        .get(medication.id, formattedScheduled);

      if (duplicate) {
        created.push(duplicate);
        continue;
      }

      const windowStart = new Date(scheduledDate.getTime() - 30 * 60 * 1000);
      const windowEnd = new Date(scheduledDate.getTime() + 120 * 60 * 1000);
      const reminder = scheduleReminder(
        medication.id,
        medication.patient_id,
        scheduledDate,
        windowStart,
        windowEnd
      );
      created.push(reminder);
    }
  }

  return created;
}

module.exports = {
  startReminderScheduler,
  stopReminderScheduler,
  scheduleReminder,
  handleReminderResponse,
  checkMissedReminders,
  createRemindersForMedication,
  processDueReminders,
};
