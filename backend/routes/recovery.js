const express = require('express');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { db } = require('../database/db');
const { createRemindersForMedication } = require('./medications');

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

function getAiService() {
  return require('../services/aiService');
}

function handleFileUpload(req, res, next) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('multipart/form-data')) {
    return next();
  }
  if (req.file) {
    return next();
  }

  let uploader = req.app && req.app.locals && req.app.locals.upload;
  if (!uploader) {
    const fallbackDir = path.join(__dirname, '..', 'uploads');
    if (!fs.existsSync(fallbackDir)) {
      fs.mkdirSync(fallbackDir, { recursive: true });
    }
    uploader = multer({ dest: fallbackDir });
  }

  uploader.any()(req, res, (err) => {
    if (err) return next(err);
    if (!req.file && Array.isArray(req.files) && req.files.length > 0) {
      req.file = req.files[0];
    }
    return next();
  });
}

function safeParseJson(str) {
  if (!str) return null;
  if (typeof str === 'object') return str;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

function resolvePatientId(req) {
  const bodyId = req.body && (req.body.patient_id || req.body.patientId);
  const paramId = req.params && req.params.patientId;
  const candidate = paramId || bodyId;

  if (candidate) {
    const parsed = parseInt(candidate, 10);
    if (!Number.isNaN(parsed) && parsed > 0) {
      // Check if candidate is actually a patients.id; if not and matches user.id, look up by user_id
      const byPatient = db.prepare('SELECT id FROM patients WHERE id = ?').get(parsed);
      if (byPatient) return byPatient.id;
      const byUser = db.prepare('SELECT id FROM patients WHERE user_id = ?').get(parsed);
      if (byUser) return byUser.id;
    }
  }

  if (req.user && req.user.role === 'patient') {
    const ownPatient = db.prepare('SELECT id FROM patients WHERE user_id = ?').get(req.user.id);
    if (ownPatient) return ownPatient.id;
  }
  return null;
}

/**
 * POST /api/recovery/upload
 * Upload discharge summary / prescription document (or demo simulate), extract medical data via aiService,
 * and store the recovery plan as unverified for human confirmation.
 */
router.post('/upload', authenticateToken, handleFileUpload, async (req, res) => {
  try {
    const isSimulatedJson = !req.file && req.body && (req.body.simulate || process.env.DEMO_MODE === 'true');
    if (!req.file && !isSimulatedJson) {
      return res.status(400).json({ error: 'Discharge document file is required' });
    }

    const patientId = resolvePatientId(req);
    if (!patientId) {
      return res.status(400).json({ error: 'Valid patient_id is required' });
    }

    const patient = db.prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const aiService = getAiService();
    let fileContent = 'Simulated discharge summary document';
    let mimeType = 'text/plain';
    let storedFilename = 'demo-discharge-summary.txt';

    if (req.file) {
      storedFilename = req.file.filename || path.basename(req.file.path);
      mimeType = req.file.mimetype || 'application/octet-stream';
      if (req.file.path && fs.existsSync(req.file.path)) {
        fileContent = fs.readFileSync(req.file.path);
      }
    }

    const extraction = await aiService.extractMedicalData(fileContent, mimeType);

    const extractedObj =
      extraction && typeof extraction === 'object'
        ? extraction.extracted_data || extraction.data || extraction
        : {};

    const rawText =
      (extraction && (extraction.ai_extracted_text || extraction.raw_text || extraction.summary)) ||
      (typeof extraction === 'string' ? extraction : JSON.stringify(extractedObj));

    const doctorName = extractedObj.doctor_name || extractedObj.doctorName || null;
    const hospitalName = extractedObj.hospital_name || extractedObj.hospitalName || null;
    const dischargeDate = extractedObj.discharge_date || extractedObj.dischargeDate || null;
    const followUpDate = extractedObj.follow_up_date || extractedObj.followUpDate || null;
    const warningSignsRaw = extractedObj.warning_signs || extractedObj.warningSigns || null;
    const warningSigns = Array.isArray(warningSignsRaw)
      ? JSON.stringify(warningSignsRaw)
      : warningSignsRaw
      ? String(warningSignsRaw)
      : null;

    const insertResult = db
      .prepare(
        `INSERT INTO recovery_plans
           (patient_id, original_file, extracted_data, ai_extracted_text, verified, doctor_name, hospital_name, discharge_date, follow_up_date, warning_signs)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
      )
      .run(
        patientId,
        storedFilename,
        JSON.stringify(extractedObj),
        rawText,
        doctorName,
        hospitalName,
        dischargeDate,
        followUpDate,
        warningSigns
      );

    const plan = db
      .prepare('SELECT * FROM recovery_plans WHERE id = ?')
      .get(insertResult.lastInsertRowid);

    const parsedData = safeParseJson(plan.extracted_data) || {};

    return res.status(201).json({
      message: 'Recovery document uploaded and processed successfully. Please verify before activating.',
      plan: {
        ...plan,
        extracted_data: parsedData,
        medications: parsedData.medications || [],
        warning_signs: safeParseJson(plan.warning_signs) || parsedData.warning_signs || [],
      },
      extracted_data: extractedObj,
    });
  } catch (err) {
    console.error('Recovery upload error:', err);
    return res.status(500).json({ error: err.message || 'Failed to process recovery document' });
  }
});

/**
 * POST /api/recovery/explain
 * Explain medical terms in the patient's preferred language using aiService.
 */
router.post('/explain', authenticateToken, async (req, res) => {
  try {
    const { text, language = 'en' } = req.body;
    if (!text || !String(text).trim()) {
      return res.status(400).json({ error: 'text is required' });
    }
    const aiService = getAiService();
    const explanation = await aiService.explainMedicalTerms(text, language);
    return res.json(explanation);
  } catch (err) {
    console.error('Explain medical terms error:', err);
    return res.status(500).json({ error: 'Failed to explain medical instructions' });
  }
});

/**
 * GET /api/recovery/plan/:planId
 * Get full recovery plan details along with its medications.
 */
router.get('/plan/:planId', authenticateToken, (req, res) => {
  try {
    const planId = parseInt(req.params.planId, 10);
    if (Number.isNaN(planId) || planId <= 0) {
      return res.status(400).json({ error: 'Invalid plan ID' });
    }

    const plan = db.prepare('SELECT * FROM recovery_plans WHERE id = ?').get(planId);
    if (!plan) {
      return res.status(404).json({ error: 'Recovery plan not found' });
    }

    const medications = db
      .prepare('SELECT * FROM medications WHERE recovery_plan_id = ? ORDER BY id ASC')
      .all(planId);

    const parsedData = safeParseJson(plan.extracted_data) || {};

    return res.json({
      plan: {
        ...plan,
        extracted_data: parsedData,
        warning_signs: safeParseJson(plan.warning_signs) || parsedData.warning_signs || [],
      },
      medications,
    });
  } catch (err) {
    console.error('Get recovery plan error:', err);
    return res.status(500).json({ error: 'Failed to fetch recovery plan details' });
  }
});

/**
 * POST /api/recovery/verify
 * Verify a recovery plan, create medications from verified instructions, and schedule reminders.
 */
router.post('/verify', authenticateToken, (req, res) => {
  try {
    const planId = parseInt(req.body.planId || req.body.plan_id, 10);
    if (Number.isNaN(planId) || planId <= 0) {
      return res.status(400).json({ error: 'Valid planId is required' });
    }

    const plan = db.prepare('SELECT * FROM recovery_plans WHERE id = ?').get(planId);
    if (!plan) {
      return res.status(404).json({ error: 'Recovery plan not found' });
    }

    const existingMeds = db
      .prepare('SELECT * FROM medications WHERE recovery_plan_id = ?')
      .all(planId);

    if (plan.verified === 1 && existingMeds.length > 0) {
      return res.json({
        message: 'Recovery plan already verified',
        plan: {
          ...plan,
          extracted_data: safeParseJson(plan.extracted_data),
        },
        medications: existingMeds,
        reminders_created: 0,
      });
    }

    let extractedData = req.body.extracted_data
      ? safeParseJson(req.body.extracted_data) || req.body.extracted_data
      : safeParseJson(plan.extracted_data) || {};

    const doctorName = req.body.doctorName || req.body.doctor_name || plan.doctor_name || extractedData.doctor_name;
    const hospitalName = req.body.hospitalName || req.body.hospital_name || plan.hospital_name || extractedData.hospital_name;
    const dischargeDate = req.body.dischargeDate || req.body.discharge_date || plan.discharge_date || extractedData.discharge_date;
    const followUpDate = req.body.followUpDate || req.body.follow_up_date || plan.follow_up_date || extractedData.follow_up_date;

    const medsList = Array.isArray(req.body.medications)
      ? req.body.medications
      : Array.isArray(extractedData.medications)
      ? extractedData.medications
      : Array.isArray(extractedData)
      ? extractedData
      : [];

    if (Array.isArray(req.body.medications)) {
      extractedData = {
        ...extractedData,
        doctor_name: doctorName,
        hospital_name: hospitalName,
        discharge_date: dischargeDate,
        follow_up_date: followUpDate,
        medications: req.body.medications,
      };
    }

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE recovery_plans
         SET verified = 1,
             verified_by = ?,
             verified_at = CURRENT_TIMESTAMP,
             doctor_name = ?,
             hospital_name = ?,
             discharge_date = ?,
             follow_up_date = ?,
             extracted_data = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(
        req.user.id,
        doctorName,
        hospitalName,
        dischargeDate,
        followUpDate,
        JSON.stringify(extractedData),
        planId
      );

      const insertMedStmt = db.prepare(
        `INSERT INTO medications
           (recovery_plan_id, patient_id, medicine_name, dose, timing, frequency, duration_days, start_date, end_date, special_instructions, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      );

      const createdMeds = [];
      let totalReminders = 0;

      for (const item of medsList) {
        const medicineName = item.medicine_name || item.name || item.medicineName || item.medication_name;
        if (!medicineName) continue;

        const dose = item.dose || item.dosage || '1 tablet';
        const rawTiming = item.timing || item.times || item.schedule || '09:00';
        const timing = Array.isArray(rawTiming) ? rawTiming.join(', ') : String(rawTiming);
        const frequency = item.frequency || null;
        const durationDays = parseInt(item.duration_days || item.duration, 10) || 7;
        const startDate = item.start_date || new Date().toISOString().slice(0, 10);

        const startObj = new Date(`${startDate}T00:00:00Z`);
        const endDate = !Number.isNaN(startObj.getTime())
          ? new Date(startObj.getTime() + (durationDays - 1) * 86400000).toISOString().slice(0, 10)
          : null;

        const specialInstructions = item.special_instructions || item.instructions || null;

        const medRes = insertMedStmt.run(
          planId,
          plan.patient_id,
          String(medicineName).trim(),
          String(dose).trim(),
          timing.trim(),
          frequency ? String(frequency).trim() : null,
          durationDays,
          startDate,
          endDate,
          specialInstructions ? String(specialInstructions).trim() : null
        );

        const med = db
          .prepare('SELECT * FROM medications WHERE id = ?')
          .get(medRes.lastInsertRowid);

        const reminders = createRemindersForMedication(med);
        totalReminders += reminders.length;
        createdMeds.push(med);
      }

      const updatedPlan = db.prepare('SELECT * FROM recovery_plans WHERE id = ?').get(planId);
      return { updatedPlan, createdMeds, totalReminders };
    });

    const { updatedPlan, createdMeds, totalReminders } = tx();
    const parsedUpdated = safeParseJson(updatedPlan.extracted_data) || {};

    return res.json({
      message: 'Recovery plan verified and medications scheduled',
      plan: {
        ...updatedPlan,
        extracted_data: parsedUpdated,
        medications: createdMeds,
        warning_signs: safeParseJson(updatedPlan.warning_signs) || parsedUpdated.warning_signs || [],
      },
      medications: createdMeds,
      reminders_created: totalReminders,
    });
  } catch (err) {
    console.error('Verify recovery plan error:', err);
    return res.status(500).json({ error: 'Failed to verify recovery plan' });
  }
});

/**
 * GET /api/recovery
 * GET /api/recovery/:patientId
 * Get all recovery plans for a patient.
 */
function handleGetRecoveryPlans(req, res) {
  try {
    const patientId = resolvePatientId(req);
    if (!patientId) {
      return res.status(400).json({ error: 'Invalid patient ID' });
    }

    const plans = db
      .prepare(
        `SELECT * FROM recovery_plans
         WHERE patient_id = ?
         ORDER BY datetime(created_at) DESC, id DESC`
      )
      .all(patientId)
      .map((plan) => {
        const parsed = safeParseJson(plan.extracted_data) || {};
        return {
          ...plan,
          extracted_data: parsed,
          medications: parsed.medications || [],
          warning_signs: safeParseJson(plan.warning_signs) || parsed.warning_signs || [],
        };
      });

    return res.json({ plans });
  } catch (err) {
    console.error('Get patient recovery plans error:', err);
    return res.status(500).json({ error: 'Failed to fetch recovery plans' });
  }
}

router.get('/', authenticateToken, handleGetRecoveryPlans);
router.get('/:patientId', authenticateToken, handleGetRecoveryPlans);

module.exports = router;
