-- MediVox SQLite Database Schema
-- Multilingual Healthcare Recovery Companion

PRAGMA foreign_keys = ON;

-- 1. Users table (patients, caregivers, admins)
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT CHECK(role IN ('patient','caregiver','admin')) NOT NULL,
    name TEXT NOT NULL,
    phone TEXT,
    preferred_language TEXT DEFAULT 'en',
    role_confirmed INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 2. Patients profile table
CREATE TABLE IF NOT EXISTS patients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    date_of_birth TEXT,
    blood_group TEXT,
    allergies TEXT,
    medical_conditions TEXT,
    address TEXT,
    emergency_phone TEXT,
    connection_code TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 3. Caregivers profile table
CREATE TABLE IF NOT EXISTS caregivers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    qualification TEXT,
    organization TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 4. Caregiver-Patient relationships
CREATE TABLE IF NOT EXISTS caregiver_relationships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    caregiver_id INTEGER REFERENCES caregivers(id) ON DELETE CASCADE,
    patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
    relationship TEXT,
    is_primary INTEGER DEFAULT 0,
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(caregiver_id, patient_id)
);

-- 5. Emergency contacts for patients
CREATE TABLE IF NOT EXISTS emergency_contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    relationship TEXT,
    priority INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 6. Recovery plans (discharge summaries & extracted instructions)
CREATE TABLE IF NOT EXISTS recovery_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
    original_file TEXT,
    extracted_data TEXT,
    ai_extracted_text TEXT,
    verified INTEGER DEFAULT 0,
    verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    verified_at DATETIME,
    doctor_name TEXT,
    hospital_name TEXT,
    discharge_date TEXT,
    follow_up_date TEXT,
    warning_signs TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 7. Medications prescribed in recovery plans
CREATE TABLE IF NOT EXISTS medications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recovery_plan_id INTEGER REFERENCES recovery_plans(id) ON DELETE SET NULL,
    patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
    medicine_name TEXT NOT NULL,
    dose TEXT NOT NULL,
    timing TEXT NOT NULL,
    frequency TEXT,
    duration_days INTEGER,
    start_date TEXT,
    end_date TEXT,
    special_instructions TEXT,
    call_language TEXT DEFAULT 'en',
    is_active INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 8. Scheduled medication reminders
CREATE TABLE IF NOT EXISTS medication_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    medication_id INTEGER REFERENCES medications(id) ON DELETE CASCADE,
    patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
    scheduled_time DATETIME NOT NULL,
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending','calling','completed','missed','snoozed','cancelled')),
    retry_count INTEGER DEFAULT 0,
    max_retries INTEGER DEFAULT 3,
    next_retry_time DATETIME,
    reminder_window_start DATETIME,
    reminder_window_end DATETIME,
    call_language TEXT DEFAULT 'en',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 9. Medication voice call logs
CREATE TABLE IF NOT EXISTS medication_call_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reminder_id INTEGER REFERENCES medication_reminders(id) ON DELETE CASCADE,
    patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
    call_sid TEXT,
    call_status TEXT DEFAULT 'initiated' CHECK(call_status IN ('initiated','ringing','answered','completed','unanswered','failed','busy','no-answer')),
    patient_response TEXT CHECK(patient_response IS NULL OR patient_response IN ('taken','not_taken','remind_later','problem')),
    response_details TEXT,
    duration INTEGER,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME
);

-- 10. Emergency SOS events
CREATE TABLE IF NOT EXISTS emergency_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
    status TEXT DEFAULT 'active' CHECK(status IN ('active','acknowledged','resolved','cancelled')),
    latitude REAL,
    longitude REAL,
    location_accuracy REAL,
    triggered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    acknowledged_at DATETIME,
    acknowledged_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    resolved_at DATETIME,
    resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    resolution_notes TEXT
);

-- 11. Emergency escalation call logs
CREATE TABLE IF NOT EXISTS emergency_call_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    emergency_event_id INTEGER REFERENCES emergency_events(id) ON DELETE CASCADE,
    contact_id INTEGER REFERENCES emergency_contacts(id) ON DELETE SET NULL,
    call_sid TEXT,
    call_status TEXT DEFAULT 'initiated',
    answered INTEGER DEFAULT 0,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME
);

-- 12. In-app notifications
CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT,
    related_event_type TEXT,
    related_event_id INTEGER,
    is_read INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 13. Patient-Caregiver consent records
CREATE TABLE IF NOT EXISTS consent_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
    caregiver_id INTEGER REFERENCES caregivers(id) ON DELETE CASCADE,
    consent_type TEXT NOT NULL,
    granted INTEGER DEFAULT 0,
    granted_at DATETIME,
    revoked_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 14. Security and activity audit logs
CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    action TEXT NOT NULL,
    resource_type TEXT,
    resource_id INTEGER,
    details TEXT,
    ip_address TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for frequently queried columns
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

CREATE INDEX IF NOT EXISTS idx_patients_user_id ON patients(user_id);
CREATE INDEX IF NOT EXISTS idx_caregivers_user_id ON caregivers(user_id);

CREATE INDEX IF NOT EXISTS idx_caregiver_rel_caregiver ON caregiver_relationships(caregiver_id);
CREATE INDEX IF NOT EXISTS idx_caregiver_rel_patient ON caregiver_relationships(patient_id);
CREATE INDEX IF NOT EXISTS idx_caregiver_rel_status ON caregiver_relationships(status);

CREATE INDEX IF NOT EXISTS idx_emergency_contacts_patient ON emergency_contacts(patient_id, priority);

CREATE INDEX IF NOT EXISTS idx_recovery_plans_patient ON recovery_plans(patient_id);
CREATE INDEX IF NOT EXISTS idx_recovery_plans_verified ON recovery_plans(verified);

CREATE INDEX IF NOT EXISTS idx_medications_patient_active ON medications(patient_id, is_active);
CREATE INDEX IF NOT EXISTS idx_medications_plan ON medications(recovery_plan_id);

CREATE INDEX IF NOT EXISTS idx_reminders_patient_status ON medication_reminders(patient_id, status);
CREATE INDEX IF NOT EXISTS idx_reminders_scheduled_status ON medication_reminders(scheduled_time, status);
CREATE INDEX IF NOT EXISTS idx_reminders_medication ON medication_reminders(medication_id);
CREATE INDEX IF NOT EXISTS idx_reminders_next_retry ON medication_reminders(next_retry_time, status);

CREATE INDEX IF NOT EXISTS idx_med_call_logs_reminder ON medication_call_logs(reminder_id);
CREATE INDEX IF NOT EXISTS idx_med_call_logs_patient ON medication_call_logs(patient_id);
CREATE INDEX IF NOT EXISTS idx_med_call_logs_call_sid ON medication_call_logs(call_sid);

CREATE INDEX IF NOT EXISTS idx_emergency_events_patient_status ON emergency_events(patient_id, status);
CREATE INDEX IF NOT EXISTS idx_emergency_events_triggered ON emergency_events(triggered_at);

CREATE INDEX IF NOT EXISTS idx_emergency_call_logs_event ON emergency_call_logs(emergency_event_id);
CREATE INDEX IF NOT EXISTS idx_emergency_call_logs_call_sid ON emergency_call_logs(call_sid);

CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);

CREATE INDEX IF NOT EXISTS idx_consent_patient_caregiver ON consent_records(patient_id, caregiver_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_resource ON audit_logs(resource_type, resource_id);
