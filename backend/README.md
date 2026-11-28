# MediVox 🏥

**A Multilingual Healthcare Recovery Companion**

MediVox helps patients follow verified medical instructions, receive medication reminders in their preferred language, and obtain emergency assistance through caregiver-connected workflows.

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Node](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen.svg)
![Platform](https://img.shields.io/badge/platform-web-lightgrey.svg)

---

## 🌟 Key Features

### Verified Recovery Plans
- Upload discharge summaries or prescriptions (PDF/image)
- AI-powered extraction of medication details, dosage, timing, and follow-up dates
- Patient/caregiver verification before activating any medication schedule
- **AI never invents or modifies medical instructions**

### AI Medication Reminder Calls
- Automated voice calls at scheduled medication times
- Support for **4 languages**: English, Telugu (తెలుగు), Hindi (हिंदी), Kannada (ಕನ್ನಡ)
- Patient responses: Taken, Not Taken, Remind in 10 minutes, Problem
- Automatic retry with 10-minute snooze within approved windows
- Caregiver notification for missed medications

### Emergency SOS
- One-tap emergency activation with 3-second cancel window
- Automatic location sharing (with permission)
- Calls to 2 registered emergency contacts
- Direct call to 112 (Indian emergency services)
- Real-time call status tracking
- Immediate caregiver alerts for unanswered emergency calls

### Caregiver Dashboard
- Patient medication adherence monitoring
- Real-time emergency alerts
- Medication missed-call alerts
- Emergency event acknowledgement and resolution
- Consent-based access control

---

## 🛠️ Technology Stack

| Layer | Technology |
|-------|-----------|
| Frontend | HTML5, CSS3, Vanilla JavaScript (ES6+) |
| Backend | Node.js, Express.js |
| Database | SQLite (via better-sqlite3) |
| AI | Gemini API (with demo mode fallback) |
| Voice Calls | Twilio (with demo mode simulation) |
| Scheduling | node-cron |

---

## 📁 Project Structure

```
SAIT/
├── frontend/                  # Segregated static Frontend & PWA
│   ├── index.html             # Landing page
│   ├── login.html             # Authentication
│   ├── patient.html           # Patient dashboard
│   ├── caregiver.html         # Guardian / Caregiver dashboard
│   ├── recovery.html          # Recovery plan details
│   ├── emergency.html         # Emergency SOS page
│   ├── css/style.css          # Complete stylesheet (Light + Dark themes)
│   └── js/                    # Frontend JavaScript modules
│       ├── translations.js    # i18n (en, te, hi, kn)
│       ├── app.js             # Core app logic, theme, notifications & profile
│       ├── auth.js            # Authentication
│       ├── patient.js         # Patient dashboard
│       ├── caregiver.js       # Caregiver dashboard
│       ├── inAppCall.js       # In-app voice call engine (loud alarm audio & vibration)
│       ├── medication.js      # Medication management
│       ├── emergency.js       # Emergency SOS
│       └── recovery.js        # Recovery plan handling
└── backend/                   # Express API server & scheduler
    ├── routes/                # Express API routes
    │   ├── auth.js            # Authentication & profile endpoints
    │   ├── patients.js        # Patient management
    │   ├── medications.js     # Medication CRUD + reminders
    │   ├── emergency.js       # Emergency SOS endpoints
    │   ├── recovery.js        # Recovery plan upload/verify
    │   ├── calls.js           # Voice call management
    │   └── caregiver.js       # Caregiver dashboard APIs
    ├── services/              # Business logic services
    │   ├── aiService.js       # Gemini AI integration
    │   ├── callService.js     # Twilio voice calls
    │   ├── notificationService.js # Centralized notifications
    │   └── reminderService.js # Medication reminder scheduler
    ├── database/
    │   ├── schema.sql         # SQLite schema
    │   └── db.js              # Database initialization
    ├── tests/test.js          # Automated test suite
    ├── server.js              # Express server entry point
    ├── package.json
    ├── .env.example           # Environment variable template
    └── README.md
```

---

## 🚀 Quick Start

### Prerequisites
- **Node.js** ≥ 18.0.0
- **npm** ≥ 9.0.0

### Installation

```bash
# Navigate to the backend service
cd backend

# Copy environment config
cp .env.example .env

# Install dependencies
npm install

# Start the server
npm start
```

The app will be running at **http://localhost:3000**.

### Development Mode

```bash
npm run dev    # Uses nodemon for auto-reload
```

### In-App AI Voice Calls & Twilio Integration
- **In-App Voice Call Engine** (`IN_APP_CALL_MODE=true`, default): No external telecom permissions or paid phone numbers required!
  - Incoming AI medication reminder calls pop up directly inside the MediVox web app with synthesized phone ringtone (Web Audio API), multilingual voice speech (Web Speech API in English, Telugu, Hindi, Kannada), optional voice reply recognition, and DTMF keypad buttons (1: Taken, 2: Not Taken, 3: Remind in 10 minutes, 4: Problem)
  - Unanswered in-app calls never falsely assume a missed dose; they follow the retry policy and alert caregivers after repeated unanswered calls
  - Emergency SOS triggers interactive in-app contact call cards for both registered emergency contacts with instant unanswered-call escalation to caregivers
- Supports **Twilio Programmable Voice** when `DEMO_MODE=false` and `IN_APP_CALL_MODE=false` with valid Twilio credentials

### Automated Tests

```bash
npm test
```

The test suite automatically boots an ephemeral server instance and runs 33 integration checks covering health, auth, consent, recovery plans, medications, in-app voice calls, emergency SOS, immediate missed-call escalation, and caregiver dashboards.

---

## ⚙️ Configuration

### Environment Variables (.env)

| Variable | Description | Required |
|----------|-------------|----------|
| `PORT` | Server port (default: 3000) | No |
| `JWT_SECRET` | Secret key for JWT tokens | **Yes** (change default) |
| `GEMINI_API_KEY` | Google Gemini API key | No (demo mode) |
| `TWILIO_ACCOUNT_SID` | Twilio Account SID | No (demo mode) |
| `TWILIO_AUTH_TOKEN` | Twilio Auth Token | No (demo mode) |
| `TWILIO_PHONE_NUMBER` | Twilio phone number | No (demo mode) |
| `BASE_URL` | Server base URL | No |
| `DEMO_MODE` | Enable demo/simulation mode | No (default: true) |

### Demo Mode

When `DEMO_MODE=true` (default), MediVox runs with:
- **Simulated AI extraction**: Returns realistic medical data without calling Gemini
- **Simulated voice calls**: Logs calls and auto-completes them (no Twilio needed)
- **Full functionality**: All features work without external service credentials

This is ideal for hackathon demos and development.

---

## 📡 API Reference

### Authentication
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/register` | Register new user |
| POST | `/api/auth/login` | Login |
| GET | `/api/auth/me` | Get current user |
| PUT | `/api/auth/profile` | Update profile |

### Recovery Plans
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/recovery/upload` | Upload prescription |
| GET | `/api/recovery/:patientId` | Get recovery plans |
| POST | `/api/recovery/verify` | Verify & activate plan |

### Medications
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/medications/:patientId` | Get medications |
| POST | `/api/medications` | Create medication |
| POST | `/api/medications/:id/confirm` | Confirm taken |
| POST | `/api/medications/:id/remind-later` | Snooze 10 min |
| GET | `/api/medications/:patientId/today` | Today's schedule |

### Emergency
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/emergency/sos` | Trigger SOS |
| GET | `/api/emergency/:patientId` | Get events |
| POST | `/api/emergency/:id/acknowledge` | Acknowledge |
| POST | `/api/emergency/:id/resolve` | Resolve |

### Caregiver
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/caregiver/:id/patients` | Get patients |
| GET | `/api/caregiver/:patientId/dashboard` | Full dashboard |
| GET | `/api/caregiver/:patientId/alerts` | Get alerts |
| POST | `/api/caregiver/:patientId/consent` | Grant consent |

---

## 🌐 Supported Languages

| Code | Language | Script |
|------|----------|--------|
| `en` | English | Latin |
| `te` | Telugu | తెలుగు |
| `hi` | Hindi | हिंदी |
| `kn` | Kannada | ಕನ್ನಡ |

The language selector is available on every page. Voice calls use language-specific scripts.

---

## 🔒 Security

- Password hashing with bcryptjs (10 rounds)
- JWT-based authentication
- Role-based access control (patient/caregiver/admin)
- Patient consent required for caregiver access
- Server-side input validation
- API keys stored in environment variables (never exposed to frontend)
- Rate limiting on all API endpoints
- Audit logging for sensitive operations
- Helmet.js security headers
- File upload validation (type and size)
- Duplicate call prevention

---

## 🏥 Healthcare Safety

> **Important**: MediVox is a recovery companion tool, not a medical device.

- AI **never** diagnoses, prescribes, or modifies medication schedules
- All recovery plans require **human verification** before activation
- Medication confirmations are recorded as **patient-reported** status
- Unanswered calls are **not** treated as proof of missed doses
- Emergency SOS provides **direct access** to 112 emergency services

---

## 🧪 Demo Workflow

1. **Register** as a patient (select Telugu/Hindi/Kannada for multilingual demo)
2. **Upload** a prescription (any file — demo mode returns sample data)
3. **Verify** the extracted recovery plan
4. **View** today's medication schedule with reminder times
5. **Confirm** taking a medication or request a 10-minute reminder
6. **Add** 2 emergency contacts
7. **Trigger** Emergency SOS — watch call status updates
8. **Register** as a caregiver in another browser/tab
9. **Grant consent** from the patient account
10. **Monitor** the caregiver dashboard for alerts and medication status

---

## 🛠️ Troubleshooting

### `better-sqlite3` build error on newer Node / Windows
`database/db.js` automatically detects if native `better-sqlite3` bindings are unavailable and falls back transparently to Node's built-in `node:sqlite` (`DatabaseSync`) adapter—no C++ build tools needed on Node 22.5+ / Node 27!
If running on an older Node version without `node:sqlite`, run:
```bash
npm install --build-from-source better-sqlite3
```

### "SQLITE_ERROR: table already exists"
This is safe — the schema uses `CREATE TABLE IF NOT EXISTS`.

### Port already in use
```bash
# Change port in .env
PORT=3001
```

### File upload fails
Ensure the `uploads/` directory exists (created automatically on first start).

### Twilio calls not working
Set `DEMO_MODE=true` in `.env` to use simulated calls for development.

---

## 📄 License

MIT License — built for SAIT Healthcare Hackathon 2024.

---

**MediVox** — *Connecting care across languages, ensuring no patient is left behind.*
