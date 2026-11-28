# MediVox (CareBridge) — Multilingual Healthcare Recovery Companion

A complete healthcare recovery ecosystem featuring:

1. **Native Android App (`carebridge-android/`)** — Built for **Android Studio** using **Kotlin + Jetpack Compose + Material 3**, native `TextToSpeech` & `SpeechRecognizer` in-app AI voice calls, `WorkManager` medication scheduling, GPS Emergency SOS (`tel:112`), and **Free Supabase** cloud backend (PostgreSQL + Auth + Storage) with instant offline SQLite fallback.
2. **Frontend Web App (`frontend/`)** — Built with **Vanilla HTML5 / CSS3 / ES6+ JavaScript** + PWA support, featuring an interactive **In-App Voice Call Engine** (Web Audio + Web Speech API), Dark/Light themes, profile settings, and alert notifications.
3. **Backend API Server (`backend/`)** — Built with **Node.js / Express.js** and **SQLite** (plus Supabase OAuth/sync support), providing REST APIs, Gemini AI medical extraction, Twilio voice integration, and automated medication reminders.

## Supported Languages
- **English** (`en`)
- **Telugu** (`te` / తెలుగు)
- **Hindi** (`hi` / हिंदी)
- **Kannada** (`kn` / ಕನ್ನಡ)

---

## Quick Start

### Android Studio App (MediVox)
See [`carebridge-android/README.md`](carebridge-android/README.md) for Android Studio & free Supabase setup (`carebridge-android/supabase/schema.sql`).

### Backend & Web App (Node.js + Express + SQLite)
See [`backend/README.md`](backend/README.md):
```bash
cd backend
cp .env.example .env
npm install
npm start
```
