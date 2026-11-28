# MediVox (CareBridge) — Multilingual Healthcare Recovery Companion

A complete healthcare recovery ecosystem featuring:

1. **Native Android App (`carebridge-android/`)** — Built for **Android Studio** using **Kotlin + Jetpack Compose + Material 3**, native `TextToSpeech` & `SpeechRecognizer` in-app AI voice calls, `WorkManager` medication scheduling, GPS Emergency SOS (`tel:112`), and **Free Supabase** cloud backend (PostgreSQL + Auth + Storage) with instant offline SQLite fallback.
2. **Full-Stack Web App (`carebridge/`)** — Built with **Vanilla HTML5 / CSS3 / ES6+ JavaScript**, **Node.js / Express.js**, and **SQLite**, featuring an interactive **In-App Voice Call Simulator** (Web Audio + Web Speech API), Gemini AI medical extraction, and caregiver alerts.

## Supported Languages
- **English** (`en`)
- **Telugu** (`te` / తెలుగు)
- **Hindi** (`hi` / हिंदी)
- **Kannada** (`kn` / ಕನ್ನಡ)

---

## Quick Start

### Android Studio App (MediVox)
See [`carebridge-android/README.md`](carebridge-android/README.md) for Android Studio & free Supabase setup (`carebridge-android/supabase/schema.sql`).

### Web App (Node.js + Express + SQLite)
See [`carebridge/README.md`](carebridge/README.md):
```bash
cd carebridge
cp .env.example .env
npm install
npm start
```
