-- ============================================================================
-- MediVox PostgreSQL Schema for FREE Supabase (https://supabase.com)
-- Run this once in your Supabase Project -> SQL Editor
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. User profiles linked to auth.users
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT UNIQUE NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('patient', 'caregiver', 'admin')),
    name TEXT NOT NULL,
    phone TEXT,
    preferred_language TEXT NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'te', 'hi', 'kn')),
    blood_group TEXT,
    allergies TEXT,
    medical_conditions TEXT,
    connection_code TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS connection_code TEXT UNIQUE;

-- 2. Caregiver-Patient relationships & consent
CREATE TABLE IF NOT EXISTS public.caregiver_relationships (
    id BIGSERIAL PRIMARY KEY,
    caregiver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    relationship TEXT DEFAULT 'Family Caregiver',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked')),
    consent_granted BOOLEAN NOT NULL DEFAULT FALSE,
    consent_granted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (caregiver_id, patient_id)
);

-- 3. Emergency contacts (2 priority contacts)
CREATE TABLE IF NOT EXISTS public.emergency_contacts (
    id BIGSERIAL PRIMARY KEY,
    patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    relationship TEXT,
    priority INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Verified Recovery Plans
CREATE TABLE IF NOT EXISTS public.recovery_plans (
    id BIGSERIAL PRIMARY KEY,
    patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    file_name TEXT,
    storage_url TEXT,
    doctor_name TEXT,
    hospital_name TEXT,
    discharge_date TEXT,
    follow_up_date TEXT,
    warning_signs JSONB DEFAULT '[]'::jsonb,
    extracted_medications JSONB DEFAULT '[]'::jsonb,
    verified BOOLEAN NOT NULL DEFAULT FALSE,
    verified_by UUID REFERENCES public.profiles(id),
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Medications
CREATE TABLE IF NOT EXISTS public.medications (
    id BIGSERIAL PRIMARY KEY,
    recovery_plan_id BIGINT REFERENCES public.recovery_plans(id) ON DELETE SET NULL,
    patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    medicine_name TEXT NOT NULL,
    dose TEXT NOT NULL,
    timing TEXT NOT NULL,
    frequency TEXT,
    duration_days INT NOT NULL DEFAULT 7,
    special_instructions TEXT,
    call_language TEXT NOT NULL DEFAULT 'en',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Medication Reminders
CREATE TABLE IF NOT EXISTS public.medication_reminders (
    id BIGSERIAL PRIMARY KEY,
    medication_id BIGINT NOT NULL REFERENCES public.medications(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    medicine_name TEXT NOT NULL,
    dose TEXT NOT NULL,
    special_instructions TEXT,
    call_language TEXT NOT NULL DEFAULT 'en',
    scheduled_time TIMESTAMPTZ NOT NULL,
    reminder_window_end TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'calling', 'completed', 'missed', 'snoozed', 'cancelled')),
    retry_count INT NOT NULL DEFAULT 0,
    max_retries INT NOT NULL DEFAULT 3,
    next_retry_time TIMESTAMPTZ,
    patient_response TEXT CHECK (patient_response IS NULL OR patient_response IN ('taken', 'not_taken', 'remind_later', 'problem')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.medications ADD COLUMN IF NOT EXISTS call_language TEXT NOT NULL DEFAULT 'en';
ALTER TABLE public.medication_reminders ADD COLUMN IF NOT EXISTS call_language TEXT NOT NULL DEFAULT 'en';

-- 7. Medication Voice Call Logs
CREATE TABLE IF NOT EXISTS public.medication_call_logs (
    id BIGSERIAL PRIMARY KEY,
    reminder_id BIGINT REFERENCES public.medication_reminders(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    medicine_name TEXT,
    call_status TEXT NOT NULL DEFAULT 'ringing' CHECK (call_status IN ('initiated', 'ringing', 'answered', 'completed', 'unanswered', 'failed')),
    patient_response TEXT,
    duration_seconds INT DEFAULT 0,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMPTZ
);

-- 8. Emergency SOS Events
CREATE TABLE IF NOT EXISTS public.emergency_events (
    id BIGSERIAL PRIMARY KEY,
    patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    patient_name TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'acknowledged', 'resolved', 'cancelled')),
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    location_accuracy DOUBLE PRECISION,
    triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    acknowledged_at TIMESTAMPTZ,
    acknowledged_by UUID REFERENCES public.profiles(id),
    resolved_at TIMESTAMPTZ,
    resolved_by UUID REFERENCES public.profiles(id),
    resolution_notes TEXT
);

-- 9. Emergency Contact Call Logs
CREATE TABLE IF NOT EXISTS public.emergency_call_logs (
    id BIGSERIAL PRIMARY KEY,
    emergency_event_id BIGINT NOT NULL REFERENCES public.emergency_events(id) ON DELETE CASCADE,
    contact_id BIGINT REFERENCES public.emergency_contacts(id) ON DELETE SET NULL,
    contact_name TEXT NOT NULL,
    contact_phone TEXT NOT NULL,
    call_status TEXT NOT NULL DEFAULT 'ringing' CHECK (call_status IN ('initiated', 'ringing', 'answered', 'unanswered', 'failed')),
    answered BOOLEAN NOT NULL DEFAULT FALSE,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMPTZ
);

-- 10. Centralized Notifications (Medication Missed + Emergency Alerts)
CREATE TABLE IF NOT EXISTS public.notifications (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    related_event_id BIGINT,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID,
    action TEXT NOT NULL,
    details JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Row Level Security (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.caregiver_relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recovery_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medication_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medication_call_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_call_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- Permissive authenticated policies for MediVox patient/caregiver workflows
DROP POLICY IF EXISTS "Profiles readable by authenticated" ON public.profiles;
CREATE POLICY "Profiles readable by authenticated" ON public.profiles FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Users insert own profile" ON public.profiles;
CREATE POLICY "Users insert own profile" ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);
DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
CREATE POLICY "Users update own profile" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id);

DROP POLICY IF EXISTS "Caregiver links access" ON public.caregiver_relationships;
CREATE POLICY "Caregiver links access" ON public.caregiver_relationships FOR ALL TO authenticated
    USING (auth.uid() = patient_id OR auth.uid() = caregiver_id)
    WITH CHECK (auth.uid() = patient_id OR auth.uid() = caregiver_id);

DROP POLICY IF EXISTS "Contacts patient and consented caregiver" ON public.emergency_contacts;
CREATE POLICY "Contacts patient and consented caregiver" ON public.emergency_contacts FOR ALL TO authenticated
    USING (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = emergency_contacts.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    )
    WITH CHECK (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = emergency_contacts.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    );

DROP POLICY IF EXISTS "Recovery plans patient and consented caregiver" ON public.recovery_plans;
CREATE POLICY "Recovery plans patient and consented caregiver" ON public.recovery_plans FOR ALL TO authenticated
    USING (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = recovery_plans.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    )
    WITH CHECK (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = recovery_plans.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    );

DROP POLICY IF EXISTS "Medications patient and consented caregiver" ON public.medications;
CREATE POLICY "Medications patient and consented caregiver" ON public.medications FOR ALL TO authenticated
    USING (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = medications.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    )
    WITH CHECK (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = medications.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    );

DROP POLICY IF EXISTS "Reminders patient and consented caregiver" ON public.medication_reminders;
CREATE POLICY "Reminders patient and consented caregiver" ON public.medication_reminders FOR ALL TO authenticated
    USING (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = medication_reminders.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    )
    WITH CHECK (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = medication_reminders.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    );

DROP POLICY IF EXISTS "Call logs patient and consented caregiver" ON public.medication_call_logs;
CREATE POLICY "Call logs patient and consented caregiver" ON public.medication_call_logs FOR ALL TO authenticated
    USING (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = medication_call_logs.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    )
    WITH CHECK (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = medication_call_logs.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    );

DROP POLICY IF EXISTS "Emergency events patient and consented caregiver" ON public.emergency_events;
CREATE POLICY "Emergency events patient and consented caregiver" ON public.emergency_events FOR ALL TO authenticated
    USING (
        auth.uid() = patient_id OR EXISTS (
            SELECT 1 FROM public.caregiver_relationships cr
            WHERE cr.patient_id = emergency_events.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
        )
    )
    WITH CHECK (auth.uid() = patient_id OR EXISTS (
        SELECT 1 FROM public.caregiver_relationships cr
        WHERE cr.patient_id = emergency_events.patient_id AND cr.caregiver_id = auth.uid() AND cr.consent_granted = TRUE
    ));

DROP POLICY IF EXISTS "Emergency call logs access" ON public.emergency_call_logs;
CREATE POLICY "Emergency call logs access" ON public.emergency_call_logs FOR ALL TO authenticated
    USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Notifications own user or caregiver insert" ON public.notifications;
CREATE POLICY "Notifications own user or caregiver insert" ON public.notifications FOR SELECT TO authenticated
    USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Notifications insert authenticated" ON public.notifications;
CREATE POLICY "Notifications insert authenticated" ON public.notifications FOR INSERT TO authenticated
    WITH CHECK (true);
DROP POLICY IF EXISTS "Notifications update own" ON public.notifications;
CREATE POLICY "Notifications update own" ON public.notifications FOR UPDATE TO authenticated
    USING (auth.uid() = user_id);

-- Free Storage bucket for prescription/discharge uploads
INSERT INTO storage.buckets (id, name, public)
VALUES ('recovery-docs', 'recovery-docs', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Authenticated upload recovery docs" ON storage.objects;
CREATE POLICY "Authenticated upload recovery docs" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'recovery-docs');
DROP POLICY IF EXISTS "Authenticated read recovery docs" ON storage.objects;
CREATE POLICY "Authenticated read recovery docs" ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'recovery-docs');
