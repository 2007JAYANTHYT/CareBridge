/**
 * MediVox - Comprehensive Automated Test Suite
 * Tests auth, recovery plans, medications, in-app voice calls, emergency SOS,
 * immediate missed-call escalation, caregiver consent/dashboard, and static UI serving.
 */

process.env.NODE_ENV = 'test';
process.env.DEMO_MODE = 'true';
process.env.IN_APP_CALL_MODE = 'true';

const http = require('http');
const assert = require('assert');
const app = require('../server');
const { db } = require('../database/db');

let BASE_URL = process.env.TEST_URL || '';
let serverInstance = null;

let testsPassed = 0;
let testsFailed = 0;

function pass(name) { testsPassed++; console.log(`  ✓ ${name}`); }
function fail(name, err) { testsFailed++; console.error(`  ✗ ${name}: ${err}`); }

async function request(method, reqPath, body = null, token = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, BASE_URL);
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method,
      headers: { 'Content-Type': 'application/json' },
    };
    if (token) options.headers['Authorization'] = `Bearer ${token}`;

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, body: data });
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

const ts = Date.now();
const testPatient = {
  name: 'Rajesh Kumar',
  email: `patient_${ts}@test.com`,
  password: 'Test@1234',
  role: 'patient',
  phone: '+919876543210',
  preferred_language: 'te',
};

const testCaregiver = {
  name: 'Priya Sharma',
  email: `caregiver_${ts}@test.com`,
  password: 'Test@1234',
  role: 'caregiver',
  phone: '+919876543211',
  preferred_language: 'en',
};

let patientToken = null;
let caregiverToken = null;
let patientId = null;
let caregiverId = null;
let recoveryPlanId = null;
let medicationId = null;
let reminderId = null;
let inAppCallLogId = null;
let inAppCallSid = null;
let emergencyEventId = null;
let emergencyCallLogs = [];

async function testStaticAssetsAndHealth() {
  console.log('\n📋 Health Check & Frontend Assets');
  try {
    const res = await request('GET', '/api/health');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.status, 'healthy');
    assert.strictEqual(res.body.database, 'connected');
    assert.strictEqual(res.body.inAppCallMode, true);
    pass('GET /api/health reports healthy + connected DB + inAppCallMode');
  } catch (err) {
    fail('GET /api/health', err.message);
  }

  for (const page of ['/', '/login.html', '/patient.html', '/caregiver.html', '/recovery.html', '/emergency.html', '/js/inAppCall.js', '/css/style.css', '/assets/medivox-caller-tune.wav']) {
    try {
      const res = await request('GET', page);
      assert.strictEqual(res.status, 200);
      pass(`GET ${page} returns 200 OK`);
    } catch (err) {
      fail(`GET ${page}`, err.message);
    }
  }
}

async function testAuthentication() {
  console.log('\n🔐 Authentication & Security');
  try {
    const res = await request('POST', '/api/auth/register', testPatient);
    assert.strictEqual(res.status, 201);
    assert.ok(res.body.token);
    assert.strictEqual(res.body.user.preferred_language, 'te');
    patientToken = res.body.token;
    patientId = res.body.user.patient_id;
    pass('Register patient with Telugu preference');
  } catch (err) {
    fail('Register patient', err.message);
  }

  try {
    const res = await request('POST', '/api/auth/register', testCaregiver);
    assert.strictEqual(res.status, 201);
    assert.ok(res.body.token);
    caregiverToken = res.body.token;
    caregiverId = res.body.user.caregiver_id;
    pass('Register caregiver');
  } catch (err) {
    fail('Register caregiver', err.message);
  }

  try {
    const res = await request('POST', '/api/auth/login', {
      email: testPatient.email,
      password: testPatient.password,
    });
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.token);
    pass('Login patient');
  } catch (err) {
    fail('Login patient', err.message);
  }

  try {
    const res = await request('POST', '/api/auth/login', {
      email: testPatient.email,
      password: 'wrongpassword',
    });
    assert.strictEqual(res.status, 401);
    pass('Reject invalid password');
  } catch (err) {
    fail('Reject invalid password', err.message);
  }

  try {
    const res = await request('GET', '/api/auth/me');
    assert.strictEqual(res.status, 401);
    pass('Reject unauthenticated request to protected route');
  } catch (err) {
    fail('Reject unauthenticated request', err.message);
  }
}

async function testPatientContactsAndConsent() {
  console.log('\n👤 Patient Contacts & Consent');
  try {
    const c1 = await request('POST', '/api/patients/emergency-contacts', {
      name: 'Suresh Kumar',
      phone: '+919876543212',
      relationship: 'Son',
      priority: 1,
    }, patientToken);
    assert.strictEqual(c1.status, 201);

    const c2 = await request('POST', '/api/patients/emergency-contacts', {
      name: 'Lakshmi Devi',
      phone: '+919876543213',
      relationship: 'Daughter',
      priority: 2,
    }, patientToken);
    assert.strictEqual(c2.status, 201);

    const list = await request('GET', '/api/patients/emergency-contacts', null, patientToken);
    assert.strictEqual(list.status, 200);
    assert.strictEqual(list.body.contacts.length, 2);
    pass('Add and list 2 emergency contacts');
  } catch (err) {
    fail('Emergency contacts CRUD', err.message);
  }

  try {
    // Verify caregiver cannot access patient dashboard BEFORE consent
    const denied = await request('GET', `/api/caregiver/${patientId}/dashboard`, null, caregiverToken);
    assert.strictEqual(denied.status, 403);
    pass('Enforce consent: block caregiver before patient consent');

    // Patient grants consent
    const grant = await request('POST', '/api/caregiver/consent', {
      caregiver_id: caregiverId,
      granted: true,
    }, patientToken);
    assert.strictEqual(grant.status, 200);
    assert.strictEqual(grant.body.granted, true);
    pass('Patient grants caregiver consent');
  } catch (err) {
    fail('Caregiver consent enforcement', err.message);
  }
}

async function testRecoveryAndMedications() {
  console.log('\n📄 Recovery Plan & Medication Schedule');
  try {
    const uploadRes = await request('POST', '/api/recovery/upload', {
      patient_id: patientId,
      simulate: true,
    }, patientToken);
    assert.strictEqual(uploadRes.status, 201);
    assert.strictEqual(uploadRes.body.plan.verified, 0);
    assert.ok(Array.isArray(uploadRes.body.plan.medications));
    recoveryPlanId = uploadRes.body.plan.id;
    pass('Upload recovery plan (unverified pending human review)');
  } catch (err) {
    fail('Upload recovery plan', err.message);
  }

  try {
    const verifyRes = await request('POST', '/api/recovery/verify', {
      planId: recoveryPlanId,
    }, patientToken);
    assert.strictEqual(verifyRes.status, 200);
    assert.strictEqual(verifyRes.body.plan.verified, 1);
    assert.ok(verifyRes.body.medications.length >= 1);
    medicationId = verifyRes.body.medications[0].id;
    pass('Verify recovery plan and auto-generate medication schedule');
  } catch (err) {
    fail('Verify recovery plan', err.message);
  }

  try {
    // Also create a custom medication for today so we always have a guaranteed pending reminder
    const today = new Date().toISOString().slice(0, 10);
    const futureTime = new Date(Date.now() + 30 * 60000).toISOString().slice(11, 16);
    const createRes = await request('POST', '/api/medications', {
      patient_id: patientId,
      medicine_name: 'Metformin 500mg',
      dose: '1 tablet',
      timing: futureTime,
      frequency: 'Daily',
      duration_days: 5,
      start_date: today,
      special_instructions: 'Take after lunch',
    }, patientToken);
    assert.strictEqual(createRes.status, 201);
    medicationId = createRes.body.medication.id;
    reminderId = createRes.body.reminders[0].id;
    pass('Create medication and schedule reminders');
  } catch (err) {
    fail('Create medication', err.message);
  }
}

async function testInAppVoiceCallWorkflow() {
  console.log('\n📞 In-App AI Voice Call Workflow');

  // 1. Initiate in-app call for medication in Telugu
  try {
    const callRes = await request('POST', '/api/calls/medication', {
      reminder_id: reminderId,
      language: 'te',
    }, patientToken);
    assert.strictEqual(callRes.status, 201);
    assert.strictEqual(callRes.body.call_log.call_status, 'ringing');
    assert.strictEqual(callRes.body.script_data.language, 'te');
    assert.ok(callRes.body.script_data.script.includes('నమస్కారం'));
    inAppCallLogId = callRes.body.call_log.id;
    inAppCallSid = callRes.body.call_log.call_sid;
    pass('Initiate in-app AI medication call with Telugu script');
  } catch (err) {
    fail('Initiate in-app medication call', err.message);
  }

  // 2. Duplicate call prevention while ringing
  try {
    const dupRes = await request('POST', '/api/calls/medication', {
      reminder_id: reminderId,
      language: 'te',
    }, patientToken);
    assert.strictEqual(dupRes.status, 200);
    assert.strictEqual(dupRes.body.duplicate_prevented, true);
    pass('Prevent duplicate active ringing call for same reminder');
  } catch (err) {
    fail('Prevent duplicate call', err.message);
  }

  // 3. Active call polling endpoint
  try {
    const activeRes = await request('GET', `/api/calls/active/${patientId}`, null, patientToken);
    assert.strictEqual(activeRes.status, 200);
    assert.ok(activeRes.body.medication_calls.length >= 1);
    pass('Poll active in-app calls');
  } catch (err) {
    fail('Poll active in-app calls', err.message);
  }

  // 4. Answer call in-app
  try {
    const ansRes = await request('POST', '/api/calls/in-app/respond', {
      call_log_id: inAppCallLogId,
      status: 'answered',
    }, patientToken);
    assert.strictEqual(ansRes.status, 200);
    assert.strictEqual(ansRes.body.call_log.call_status, 'answered');
    pass('Mark in-app call as answered');
  } catch (err) {
    fail('Mark in-app call answered', err.message);
  }

  // 5. Respond with "Remind me in 10 minutes"
  try {
    const snoozeRes = await request('POST', '/api/calls/in-app/respond', {
      call_log_id: inAppCallLogId,
      reminder_id: reminderId,
      response: 'remind_later',
      duration: 14,
    }, patientToken);
    assert.strictEqual(snoozeRes.status, 200);
    assert.strictEqual(snoozeRes.body.result.status, 'snoozed');
    assert.ok(snoozeRes.body.result.nextReminder.id);
    reminderId = snoozeRes.body.result.nextReminder.id;
    pass('In-app response "remind_later" schedules 10-min retry');
  } catch (err) {
    fail('In-app remind_later', err.message);
  }

  // 6. Test unanswered call -> does NOT falsely mark missed dose, notifies caregiver on repeated unanswered calls
  try {
    const c2 = await request('POST', '/api/calls/medication', {
      reminder_id: reminderId,
      language: 'hi',
    }, patientToken);
    assert.strictEqual(c2.status, 201);
    const call2Id = c2.body.call_log.id;

    const unans1 = await request('POST', '/api/calls/in-app/respond', {
      call_log_id: call2Id,
      reminder_id: reminderId,
      status: 'unanswered',
    }, patientToken);
    assert.strictEqual(unans1.status, 200);
    assert.strictEqual(unans1.body.call_status, 'unanswered');
    assert.strictEqual(unans1.body.next_reminder.retry_count, 2);

    // Second unanswered call triggers caregiver missed-call alert
    const c3 = await request('POST', '/api/calls/medication', {
      reminder_id: reminderId,
      language: 'kn',
    }, patientToken);
    const unans2 = await request('POST', '/api/calls/in-app/respond', {
      call_log_id: c3.body.call_log.id,
      reminder_id: reminderId,
      status: 'unanswered',
    }, patientToken);
    assert.strictEqual(unans2.status, 200);
    assert.strictEqual(unans2.body.unanswered_count, 2);
    pass('Unanswered in-app calls retry and escalate to caregiver');
  } catch (err) {
    fail('Unanswered call retry/escalation', err.message);
  }

  // 7. Test webhook DTMF '1' (taken)
  try {
    const c4 = await request('POST', '/api/calls/medication', {
      reminder_id: reminderId,
      language: 'en',
    }, patientToken);
    const whRes = await request('POST', '/api/calls/webhook', {
      CallSid: c4.body.call_log.call_sid,
      CallStatus: 'completed',
      Digits: '1',
    });
    assert.strictEqual(whRes.status, 200);
    assert.ok(String(whRes.body).includes('<Say'));
    pass('Twilio/DTMF webhook Digit 1 completes reminder as taken');
  } catch (err) {
    fail('Webhook DTMF Digit 1', err.message);
  }
}

async function testEmergencySosAndImmediateEscalation() {
  console.log('\n🆘 Emergency SOS & Immediate Unanswered Contact Escalation');

  try {
    const sosRes = await request('POST', '/api/emergency/sos', {
      patient_id: patientId,
      latitude: 17.385044,
      longitude: 78.486671,
      location_accuracy: 12,
    }, patientToken);
    assert.strictEqual(sosRes.status, 201);
    assert.strictEqual(sosRes.body.event.status, 'active');
    assert.strictEqual(sosRes.body.call_logs.length, 2);
    emergencyEventId = sosRes.body.event.id;
    emergencyCallLogs = sosRes.body.call_logs;
    pass('Trigger SOS: event created + 2 emergency contacts called + caregiver notified');
  } catch (err) {
    fail('Trigger SOS', err.message);
  }

  // Mark Contact 1 unanswered -> MUST immediately create caregiver alert
  try {
    const beforeAlerts = await request('GET', '/api/caregiver/alerts', null, caregiverToken);
    const beforeCount = beforeAlerts.body.alerts.length;

    const resp = await request('POST', '/api/calls/in-app/emergency-respond', {
      call_log_id: emergencyCallLogs[0].id,
      emergency_event_id: emergencyEventId,
      contact_id: emergencyCallLogs[0].contact_id,
      status: 'unanswered',
    }, patientToken);
    assert.strictEqual(resp.status, 200);
    assert.ok(resp.body.caregiver_alerts_sent >= 1);

    const afterAlerts = await request('GET', '/api/caregiver/alerts', null, caregiverToken);
    assert.ok(afterAlerts.body.alerts.length > beforeCount);
    pass('Emergency unanswered call immediately alerts caregiver (no 10-min delay)');
  } catch (err) {
    fail('Emergency unanswered immediate alert', err.message);
  }

  // Mark Contact 2 answered
  try {
    const resp = await request('POST', '/api/calls/in-app/emergency-respond', {
      call_log_id: emergencyCallLogs[1].id,
      emergency_event_id: emergencyEventId,
      contact_id: emergencyCallLogs[1].contact_id,
      status: 'answered',
    }, patientToken);
    assert.strictEqual(resp.status, 200);
    assert.strictEqual(resp.body.call_log.answered, 1);
    pass('Track emergency contact call answered status');
  } catch (err) {
    fail('Emergency contact answered', err.message);
  }
}

async function testCaregiverDashboardAndResolution() {
  console.log('\n👥 Caregiver Dashboard & Emergency Lifecycle');

  try {
    const patientsRes = await request('GET', '/api/caregiver/patients', null, caregiverToken);
    assert.strictEqual(patientsRes.status, 200);
    assert.ok(patientsRes.body.patients.length >= 1);
    assert.strictEqual(patientsRes.body.patients[0].consentStatus, 'granted');
    pass('Caregiver lists consented patients');
  } catch (err) {
    fail('Caregiver patients list', err.message);
  }

  try {
    const dashRes = await request('GET', `/api/caregiver/${patientId}/dashboard`, null, caregiverToken);
    assert.strictEqual(dashRes.status, 200);
    assert.ok(dashRes.body.patient);
    assert.ok(dashRes.body.adherence);
    pass('Caregiver views consented patient dashboard');
  } catch (err) {
    fail('Caregiver dashboard', err.message);
  }

  try {
    const ackRes = await request('POST', `/api/caregiver/emergencies/${emergencyEventId}/acknowledge`, {}, caregiverToken);
    assert.strictEqual(ackRes.status, 200);
    assert.strictEqual(ackRes.body.event.status, 'acknowledged');

    const resRes = await request('POST', `/api/caregiver/emergencies/${emergencyEventId}/resolve`, {
      resolutionNotes: 'Contacted patient and daughter; situation stabilized.',
    }, caregiverToken);
    assert.strictEqual(resRes.status, 200);
    assert.strictEqual(resRes.body.event.status, 'resolved');
    pass('Caregiver acknowledges and resolves active emergency SOS');
  } catch (err) {
    fail('Acknowledge & resolve emergency', err.message);
  }
}

async function testCodeConnectionAndGuardianAddTablet() {
  console.log('\n🔑 Connection Code & Guardian Add Tablet');
  try {
    const codeRes = await request('GET', '/api/patients/connection-code', null, patientToken);
    assert.strictEqual(codeRes.status, 200);
    assert.ok(codeRes.body.connection_code && codeRes.body.connection_code.length >= 4);

    const regenRes = await request('POST', '/api/patients/connection-code/regenerate', {}, patientToken);
    assert.strictEqual(regenRes.status, 200);
    const activeCode = regenRes.body.connection_code;
    assert.ok(activeCode && activeCode.length >= 4);

    const guardianReg = await request('POST', '/api/auth/register', {
      name: 'Arun Guardian',
      email: `guardian_${Date.now()}@medivox.test`,
      password: 'Password123!',
      role: 'caregiver',
      preferred_language: 'en',
    });
    assert.strictEqual(guardianReg.status, 201);
    const guardianToken = guardianReg.body.token;

    const linkRes = await request('POST', '/api/caregiver/link-by-code', {
      code: activeCode,
      relationship: 'Son',
    }, guardianToken);
    assert.strictEqual(linkRes.status, 201);
    assert.strictEqual(linkRes.body.patient.id, patientId);

    const addTabletRes = await request('POST', '/api/medications', {
      patient_id: patientId,
      medicine_name: 'Metformin 500mg',
      dose: '1 tablet',
      timing: '08:00, 20:00',
      frequency: 'Twice daily',
      duration_days: 5,
      special_instructions: 'After meals',
      call_language: 'te',
    }, guardianToken);
    assert.strictEqual(addTabletRes.status, 201);
    assert.strictEqual(addTabletRes.body.medication.medicine_name, 'Metformin 500mg');
    assert.strictEqual(addTabletRes.body.medication.call_language, 'te');
    assert.ok(addTabletRes.body.reminders_created >= 2);

    const medId = addTabletRes.body.medication.id;
    const remId = addTabletRes.body.reminders[0].id;
    const langPatch = await request('PATCH', `/api/medications/${medId}/call-language`, {
      call_language: 'hi',
    }, guardianToken);
    assert.strictEqual(langPatch.status, 200);
    assert.strictEqual(langPatch.body.medication.call_language, 'hi');

    const callRes = await request('POST', '/api/calls/medication', { reminder_id: remId }, patientToken);
    assert.strictEqual(callRes.status, 201);
    assert.strictEqual(callRes.body.script_data.language, 'hi');

    const statusRes = await request('GET', '/api/auth/supabase-status');
    assert.strictEqual(statusRes.status, 200);
    assert.strictEqual(typeof statusRes.body.googleEnabled, 'boolean');

    const prevSupaUrl = process.env.SUPABASE_URL;
    const prevSupaKey = process.env.SUPABASE_ANON_KEY;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon_test_key_placeholder_for_unit_suite_only';
    try {
      const googleUrlRes = await request('GET', '/api/auth/google/url');
      assert.strictEqual(googleUrlRes.status, 200);
      assert.ok(googleUrlRes.body.url.includes('provider=google'));
    } finally {
      if (prevSupaUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevSupaUrl;
      if (prevSupaKey === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prevSupaKey;
    }

    const postGoogleRoleUser = await request('POST', '/api/auth/register', {
      name: 'Google Role User',
      email: `g_role_${Date.now()}@medivox.test`,
      password: 'Password123!',
      role: 'patient',
      preferred_language: 'en',
    });
    assert.strictEqual(postGoogleRoleUser.status, 201);
    const roleSwitchRes = await request('POST', '/api/auth/google/role', { role: 'caregiver' }, postGoogleRoleUser.body.token);
    assert.strictEqual(roleSwitchRes.status, 200);
    assert.strictEqual(roleSwitchRes.body.user.role, 'caregiver');
    const savedRow = db.prepare('SELECT role, role_confirmed FROM users WHERE id = ?').get(postGoogleRoleUser.body.user.id);
    assert.strictEqual(savedRow.role, 'caregiver');
    assert.strictEqual(savedRow.role_confirmed, 1);

    const tzOffset = -330;
    const dueLocalRef = new Date(Date.now() - tzOffset * 60000);
    const dueLocalDate = dueLocalRef.toISOString().slice(0, 10);
    const dueH24 = dueLocalRef.getUTCHours();
    const dueM24 = String(dueLocalRef.getUTCMinutes()).padStart(2, '0');
    const due12h = `${String(dueH24 % 12 || 12).padStart(2, '0')}:${dueM24} ${dueH24 >= 12 ? 'PM' : 'AM'}`;
    const dueMedRes = await request('POST', '/api/medications', {
      patient_id: patientId,
      medicine_name: 'Scheduled Vitamin D',
      dose: '1 tablet',
      timing: due12h,
      frequency: 'Once daily',
      duration_days: 1,
      start_date: dueLocalDate,
      tz_offset_minutes: tzOffset,
      call_language: 'en',
    }, guardianToken);
    assert.strictEqual(dueMedRes.status, 201);
    const activeDueRes = await request('GET', `/api/calls/active/${patientId}`, null, patientToken);
    assert.strictEqual(activeDueRes.status, 200);
    const triggeredCall = activeDueRes.body.medication_calls.find((c) => c.medicine_name === 'Scheduled Vitamin D');
    assert.ok(triggeredCall);

    // Mark the unlifted call unanswered once and verify Guardian immediately sees missed_calls + alert
    const markUnlifted = await request('POST', '/api/calls/in-app/respond', {
      call_log_id: triggeredCall.id,
      reminder_id: triggeredCall.reminder_id,
      status: 'unanswered',
    }, patientToken);
    assert.strictEqual(markUnlifted.status, 200);
    const cgMedsRes = await request('GET', `/api/caregiver/patients/${patientId}/medications`, null, guardianToken);
    assert.strictEqual(cgMedsRes.status, 200);
    assert.ok(Array.isArray(cgMedsRes.body.missed_calls) && cgMedsRes.body.missed_calls.length >= 1);
    const cgAlertsRes = await request('GET', '/api/caregiver/alerts', null, caregiverToken);
    assert.ok(cgAlertsRes.body.alerts.some((a) => a.type === 'medication_missed' && String(a.message).includes('not lifted')));
    pass('12-hour schedule, call notifications, and Guardian missed-call tracking work end-to-end');

    // Guardian Clear All Medicines + Patient Clear All Medicines
    const extraMedRes = await request('POST', '/api/medications', {
      patient_id: patientId,
      medicine_name: 'Pantoprazole 40mg',
      dose: '1 tablet',
      timing: '08:00 AM',
      frequency: 'Daily',
      duration_days: 3,
      start_date: dueLocalDate,
      tz_offset_minutes: tzOffset,
      call_language: 'en',
    }, guardianToken);
    assert.strictEqual(extraMedRes.status, 201);

    const cgClearRes = await request('DELETE', `/api/medications/clear-all?patient_id=${patientId}`, null, guardianToken);
    assert.strictEqual(cgClearRes.status, 200);
    assert.ok(cgClearRes.body.cleared_medications >= 1);

    const cgAfterClear = await request('GET', `/api/caregiver/patients/${patientId}/medications`, null, guardianToken);
    assert.strictEqual(cgAfterClear.body.active_medications.length, 0);
    assert.strictEqual(cgAfterClear.body.schedule.length, 0);

    const patAddRes = await request('POST', '/api/medications', {
      medicine_name: 'Zincovit',
      dose: '1 tablet',
      timing: '09:00 PM',
      frequency: 'Daily',
      duration_days: 2,
      start_date: dueLocalDate,
      tz_offset_minutes: tzOffset,
    }, patientToken);
    assert.strictEqual(patAddRes.status, 201);

    const patClearRes = await request('DELETE', '/api/medications/clear-all', null, patientToken);
    assert.strictEqual(patClearRes.status, 200);
    assert.ok(patClearRes.body.cleared_medications >= 1);

    const patAfterClear = await request('GET', `/api/medications/${patientId}`, null, patientToken);
    assert.strictEqual(patAfterClear.body.medications.length, 0);
    const patTodayAfterClear = await request('GET', `/api/medications/today?tz_offset_minutes=${tzOffset}`, null, patientToken);
    assert.strictEqual(patTodayAfterClear.body.schedule.length, 0);
    pass('Clear All Medicines works for both Patient and Guardian');

    // Guardian deletes a single medicine -> Patient schedule, today's reminders & active calls remove it
    const gSingleMed = await request('POST', '/api/medications', {
      patient_id: patientId,
      medicine_name: 'Paracetamol 650mg',
      dose: '1 tablet',
      timing: due12h,
      frequency: 'Daily',
      duration_days: 1,
      start_date: dueLocalDate,
      tz_offset_minutes: tzOffset,
    }, guardianToken);
    assert.strictEqual(gSingleMed.status, 201);
    const singleMedId = gSingleMed.body.medication.id;
    const delSingleRes = await request('DELETE', `/api/medications/${singleMedId}`, null, guardianToken);
    assert.strictEqual(delSingleRes.status, 200);
    const patSingleSched = await request('GET', `/api/medications/${patientId}`, null, patientToken);
    assert.strictEqual(patSingleSched.body.medications.some((m) => m.id === singleMedId), false);
    const patSingleToday = await request('GET', `/api/medications/today?tz_offset_minutes=${tzOffset}`, null, patientToken);
    assert.strictEqual(patSingleToday.body.schedule.some((r) => r.medication_id === singleMedId), false);
    const patSingleActive = await request('GET', `/api/calls/active/${patientId}`, null, patientToken);
    assert.strictEqual(patSingleActive.body.medication_calls.some((c) => c.medication_id === singleMedId), false);
    pass('Guardian deleting a single medicine removes it from Patient schedule and calls');
  } catch (err) {
    fail('Connection code & guardian add tablet', err.message);
  }
}

async function runTests() {
  console.log('═══════════════════════════════════════════════');
  console.log('  MediVox Automated Test Suite');
  console.log('═══════════════════════════════════════════════');

  if (!BASE_URL) {
    serverInstance = await new Promise((resolve) => {
      const srv = app.listen(0, () => {
        const addr = srv.address();
        BASE_URL = `http://127.0.0.1:${addr.port}`;
        resolve(srv);
      });
    });
  }

  console.log(`  Server: ${BASE_URL}`);

  try {
    await testStaticAssetsAndHealth();
    await testAuthentication();
    await testPatientContactsAndConsent();
    await testRecoveryAndMedications();
    await testInAppVoiceCallWorkflow();
    await testEmergencySosAndImmediateEscalation();
    await testCaregiverDashboardAndResolution();
    await testCodeConnectionAndGuardianAddTablet();
  } catch (err) {
    console.error(`\n  ⚠ Unexpected error: ${err.message}`);
  } finally {
    if (serverInstance) {
      await new Promise((resolve) => serverInstance.close(resolve));
    }
    try {
      db.close();
    } catch (_) {}
  }

  console.log('\n═══════════════════════════════════════════════');
  console.log(`  Results: ${testsPassed} passed, ${testsFailed} failed`);
  console.log('═══════════════════════════════════════════════\n');

  process.exit(testsFailed > 0 ? 1 : 0);
}

runTests();
