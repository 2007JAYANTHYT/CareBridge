const { db } = require('../database/db');

/**
 * Create an in-app notification for a user and return the persisted record.
 */
function createNotification({
  userId,
  type,
  title,
  message = null,
  relatedEventType = null,
  relatedEventId = null,
}) {
  if (!userId || !type || !title) {
    throw new Error('userId, type, and title are required to create a notification');
  }

  const result = db
    .prepare(
      `INSERT INTO notifications
       (user_id, type, title, message, related_event_type, related_event_id)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(userId, type, title, message, relatedEventType, relatedEventId);

  return db
    .prepare('SELECT * FROM notifications WHERE id = ?')
    .get(result.lastInsertRowid);
}

/**
 * Look up patient info (name + user_id) from patients.id.
 */
function getPatientInfo(patientId) {
  return db
    .prepare(
      `SELECT p.id AS patient_id, p.user_id, u.name AS patient_name
       FROM patients p
       JOIN users u ON u.id = p.user_id
       WHERE p.id = ?`
    )
    .get(patientId);
}

/**
 * Look up all active/accepted caregivers (including their users.id) linked to a patient.
 */
function getLinkedCaregivers(patientId) {
  return db
    .prepare(
      `SELECT c.id AS caregiver_id, c.user_id, u.name AS caregiver_name, cr.relationship, cr.is_primary, cr.status
       FROM caregiver_relationships cr
       JOIN caregivers c ON c.id = cr.caregiver_id
       JOIN users u ON u.id = c.user_id
       WHERE cr.patient_id = ?
         AND cr.status IN ('active', 'accepted', 'approved')
       ORDER BY cr.is_primary DESC, cr.id ASC`
    )
    .all(patientId);
}

/**
 * Insert an entry into audit_logs.
 */
function writeAuditLog({ userId = null, action, resourceType, resourceId = null, details = null }) {
  db.prepare(
    `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, details)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    userId,
    action,
    resourceType,
    resourceId,
    details ? JSON.stringify(details) : null
  );
}

/**
 * Notify all linked caregivers when a patient misses a medication dose.
 */
function notifyCaregiverMissedMedication({
  patientId,
  medicationName,
  missedCount = 1,
  reminderId = null,
}) {
  const patient = getPatientInfo(patientId);
  const patientName = patient ? patient.patient_name : `Patient #${patientId}`;
  const caregivers = getLinkedCaregivers(patientId);

  const countLabel = missedCount > 1 ? ` (${missedCount} missed doses)` : '';
  const title = `Missed Medication Alert: ${patientName}`;
  const message = `${patientName} missed their scheduled dose of ${medicationName}${countLabel}. Please follow up with the patient.`;

  const notifications = [];

  for (const caregiver of caregivers) {
    const notification = createNotification({
      userId: caregiver.user_id,
      type: 'medication_missed',
      title,
      message,
      relatedEventType: 'medication_reminder',
      relatedEventId: reminderId,
    });
    notifications.push(notification);

    writeAuditLog({
      userId: caregiver.user_id,
      action: 'NOTIFY_CAREGIVER_MISSED_MEDICATION',
      resourceType: 'medication_reminder',
      resourceId: reminderId,
      details: {
        patientId,
        caregiverId: caregiver.caregiver_id,
        medicationName,
        missedCount,
        notificationId: notification.id,
      },
    });
  }

  if (caregivers.length === 0) {
    writeAuditLog({
      userId: patient ? patient.user_id : null,
      action: 'NOTIFY_CAREGIVER_MISSED_MEDICATION_NO_CAREGIVER',
      resourceType: 'medication_reminder',
      resourceId: reminderId,
      details: { patientId, medicationName, missedCount },
    });
  }

  return notifications;
}

/**
 * Notify all linked caregivers immediately when a patient triggers an Emergency SOS.
 */
function notifyCaregiverEmergency({
  patientId,
  emergencyEventId,
  latitude = null,
  longitude = null,
}) {
  const patient = getPatientInfo(patientId);
  const patientName = patient ? patient.patient_name : `Patient #${patientId}`;
  const caregivers = getLinkedCaregivers(patientId);

  const hasCoords =
    latitude !== null &&
    latitude !== undefined &&
    longitude !== null &&
    longitude !== undefined &&
    !Number.isNaN(Number(latitude)) &&
    !Number.isNaN(Number(longitude));

  const locationText = hasCoords
    ? ` Last known location: ${Number(latitude).toFixed(6)}, ${Number(longitude).toFixed(6)}.`
    : ' Location coordinates unavailable.';

  const title = `URGENT: Emergency SOS from ${patientName}`;
  const message = `${patientName} triggered an Emergency SOS alert and requires immediate attention.${locationText}`;

  const notifications = [];

  for (const caregiver of caregivers) {
    const notification = createNotification({
      userId: caregiver.user_id,
      type: 'emergency_sos',
      title,
      message,
      relatedEventType: 'emergency_event',
      relatedEventId: emergencyEventId,
    });
    notifications.push(notification);

    writeAuditLog({
      userId: caregiver.user_id,
      action: 'NOTIFY_CAREGIVER_EMERGENCY_SOS',
      resourceType: 'emergency_event',
      resourceId: emergencyEventId,
      details: {
        patientId,
        caregiverId: caregiver.caregiver_id,
        latitude,
        longitude,
        notificationId: notification.id,
      },
    });
  }

  if (caregivers.length === 0) {
    writeAuditLog({
      userId: patient ? patient.user_id : null,
      action: 'NOTIFY_CAREGIVER_EMERGENCY_SOS_NO_CAREGIVER',
      resourceType: 'emergency_event',
      resourceId: emergencyEventId,
      details: { patientId, latitude, longitude },
    });
  }

  return notifications;
}

/**
 * Immediately notify linked caregivers when emergency contacts do not answer SOS calls.
 */
function notifyEmergencyContactsUnanswered({
  patientId,
  emergencyEventId,
  unansweredContacts = [],
}) {
  const patient = getPatientInfo(patientId);
  const patientName = patient ? patient.patient_name : `Patient #${patientId}`;
  const caregivers = getLinkedCaregivers(patientId);

  const contactList = Array.isArray(unansweredContacts)
    ? unansweredContacts
        .map((c) => (typeof c === 'string' ? c : c.name || c.phone || 'Unknown contact'))
        .filter(Boolean)
    : [];

  const contactsSummary =
    contactList.length > 0 ? contactList.join(', ') : 'All contacted emergency numbers';

  const title = `URGENT: Emergency Contacts Unanswered for ${patientName}`;
  const message = `Emergency SOS escalation alert: ${contactsSummary} did not answer for ${patientName}. Immediate caregiver intervention required.`;

  const notifications = [];

  for (const caregiver of caregivers) {
    const notification = createNotification({
      userId: caregiver.user_id,
      type: 'emergency_unanswered',
      title,
      message,
      relatedEventType: 'emergency_event',
      relatedEventId: emergencyEventId,
    });
    notifications.push(notification);

    writeAuditLog({
      userId: caregiver.user_id,
      action: 'NOTIFY_EMERGENCY_CONTACTS_UNANSWERED',
      resourceType: 'emergency_event',
      resourceId: emergencyEventId,
      details: {
        patientId,
        caregiverId: caregiver.caregiver_id,
        unansweredContacts: contactList,
        notificationId: notification.id,
      },
    });
  }

  if (caregivers.length === 0) {
    writeAuditLog({
      userId: patient ? patient.user_id : null,
      action: 'NOTIFY_EMERGENCY_CONTACTS_UNANSWERED_NO_CAREGIVER',
      resourceType: 'emergency_event',
      resourceId: emergencyEventId,
      details: { patientId, unansweredContacts: contactList },
    });
  }

  return notifications;
}

/**
 * Retrieve all unread notifications for a user, newest first.
 */
function getUnreadNotifications(userId) {
  return db
    .prepare(
      `SELECT *
       FROM notifications
       WHERE user_id = ? AND is_read = 0
       ORDER BY created_at DESC, id DESC`
    )
    .all(userId);
}

/**
 * Mark a specific notification as read for the owning user.
 */
function markNotificationRead(notificationId, userId) {
  const result = db
    .prepare(
      `UPDATE notifications
       SET is_read = 1
       WHERE id = ? AND user_id = ?`
    )
    .run(notificationId, userId);

  return {
    success: result.changes > 0,
    changes: result.changes,
  };
}

module.exports = {
  createNotification,
  notifyCaregiverMissedMedication,
  notifyCaregiverEmergency,
  notifyEmergencyContactsUnanswered,
  getUnreadNotifications,
  markNotificationRead,
};
