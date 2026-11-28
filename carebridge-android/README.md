# MediVox — Native Android App (Android Studio + Jetpack Compose + Free Supabase)

**MediVox** is a clean, Material 3 Jetpack Compose Android application with:
- **4-Language UI & In-App Voice Calls** (`English`, `తెలుగు`, `हिंदी`, `ಕನ್ನಡ`) via Android `TextToSpeech` + `SpeechRecognizer`
- **Free Supabase Cloud Backend** (PostgreSQL + Auth + Storage — **$0/month, no credit card required**)
- **Instant Local SQLite Mode** out of the box so you can open in Android Studio and demo immediately even before adding Supabase credentials
- **Verified Recovery Plans** (PDF/image upload + Gemini AI extraction with human verification checklist)
- **In-App AI Medication Reminder Calls** (10-min retry policy + repeated unanswered escalation without assuming missed dose)
- **Emergency SOS** (3-sec cancel countdown, GPS location, 2 priority contact call tracking, immediate caregiver alert, direct `112` dialer)
- **Consent-Enforced Caregiver Dashboard**

---

## 1. Open & Run Immediately in Android Studio (Zero Setup Required)

1. Open **Android Studio** → **Open** → select `d:\HACKATHONS\SAIT\carebridge-android`.
2. Let Gradle sync finish (`local.properties` already points to your local Android SDK).
3. Click **Run ▶** on an emulator (`sec34`) or Android phone.
4. On the login screen, tap **Demo Patient** (`patient@medivox.demo` / `demo1234`) or **Demo Caregiver** (`caregiver@medivox.demo` / `demo1234`) — or register new accounts!

---

## 2. Connect to Your FREE Supabase Cloud Database (2 Minutes)

Supabase provides a **100% free tier** (500 MB PostgreSQL, 50k monthly Auth users, 1 GB file storage — **no credit card needed**):

1. Go to [supabase.com](https://supabase.com) → **Start your project** → Create a free project.
2. Open **SQL Editor** in your Supabase Dashboard → paste the entire contents of [`supabase/schema.sql`](supabase/schema.sql) → click **Run**.
   - *(Optional for faster hackathon testing: Under Authentication → Providers → Email, disable "Confirm email" so newly registered demo users sign in immediately without email verification.)*
3. Go to **Project Settings → API** and copy:
   - **Project URL** (`https://xxxxx.supabase.co`)
   - **anon public key**
4. Open `d:\HACKATHONS\SAIT\carebridge-android\local.properties` and paste them:
   ```properties
   SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   SUPABASE_ANON_KEY=your_anon_public_key
   GEMINI_API_KEY=optional_gemini_key_for_real_pdf_ocr
   ```
5. **Enable Email OTP & Google Login in Supabase Dashboard**:
   - **Redirect URL**: Go to **Authentication → URL Configuration → Redirect URLs** and add:
     `com.medivox.app://login-callback`
   - **Email Login (Password + 6-digit OTP)**: Go to **Authentication → Providers → Email** (enabled by default). *(Tip: If you keep "Confirm email" on, include `{{ .Token }}` in the Magic Link / Confirm Signup email templates so users can enter the 6-digit code inside MediVox's Email OTP tab.)*
   - **Google Login**:
     1. In **Google Cloud Console → APIs & Services → Credentials**, create an **OAuth 2.0 Client ID (Web application)** and add this **Authorized redirect URI**:
        `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback`
     2. Copy the Google **Client ID** and **Client Secret** into **Supabase Dashboard → Authentication → Providers → Google** and toggle Google **Enabled**.
6. Click **Sync Project with Gradle Files** and **Run ▶** in Android Studio. The banner on Login will switch to **"Connected to Free Supabase Cloud"**.

---

## 3. Build & Test from Terminal

```powershell
cd d:\HACKATHONS\SAIT\carebridge-android
.\gradlew.bat testDebugUnitTest assembleDebug
```

The debug APK is generated at:
`app\build\outputs\apk\debug\app-debug.apk`
