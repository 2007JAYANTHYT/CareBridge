const { v4: uuidv4 } = require('uuid');
const { db } = require('../database/db');

const SUPPORTED_LANGUAGES = new Set(['en', 'te', 'hi', 'kn']);

const TWILIO_LANGUAGE_MAP = {
  en: 'en-IN',
  te: 'te-IN',
  hi: 'hi-IN',
  kn: 'kn-IN',
};

const SPEECH_BCP47_MAP = {
  en: 'en-IN',
  te: 'te-IN',
  hi: 'hi-IN',
  kn: 'kn-IN',
};

/**
 * Determine if real Twilio credentials are configured and DEMO_MODE is disabled.
 */
function isRealTwilioEnabled() {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const phoneNumber = process.env.TWILIO_PHONE_NUMBER;

  return (
    process.env.DEMO_MODE !== 'true' &&
    process.env.IN_APP_CALL_MODE !== 'true' &&
    Boolean(accountSid && accountSid.trim() && accountSid !== 'your_twilio_account_sid') &&
    Boolean(authToken && authToken.trim() && authToken !== 'your_twilio_auth_token') &&
    Boolean(phoneNumber && phoneNumber.trim() && phoneNumber !== 'your_twilio_phone_number')
  );
}

/**
 * Normalize language code to one of: en, te, hi, kn.
 */
function normalizeLanguage(language) {
  if (!language || typeof language !== 'string') return 'en';
  const code = language.trim().toLowerCase().slice(0, 2);
  return SUPPORTED_LANGUAGES.has(code) ? code : 'en';
}

/**
 * Escape special XML characters for safe TwiML interpolation.
 */
function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Build localized script data for both Twilio TTS and the browser In-App Call UI.
 */
function getMedicationCallScriptData({
  patientName = 'Patient',
  medicationName = 'medication',
  dose = 'prescribed dose',
  specialInstructions = '',
  language = 'en',
}) {
  const lang = normalizeLanguage(language);
  const name = String(patientName || 'Patient').trim() || 'Patient';
  const med = String(medicationName || 'medication').trim() || 'medication';
  const doseText = String(dose || 'prescribed dose').trim() || 'prescribed dose';
  const instructions = String(specialInstructions || '').trim();

  const instrPart = {
    en: instructions ? ` Note: ${instructions}.` : '',
    te: instructions ? ` గమనిక: ${instructions}.` : '',
    hi: instructions ? ` निर्देश: ${instructions}।` : '',
    kn: instructions ? ` ಸೂಚನೆ: ${instructions}.` : '',
  };

  const scripts = {
    en: `Hello ${name}, this is MediVox. It's time for your ${med} (${doseText}).${instrPart.en} Press 1 or tap Taken if you have taken it. Press 2 if not taken. Press 3 to be reminded in 10 minutes. Press 4 if you have a problem taking this medicine.`,
    te: `నమస్కారం ${name}, ఇది మెడివాక్స్. మీ ${med} (${doseText}) తీసుకునే సమయం అయింది.${instrPart.te} తీసుకుంటే 1 నొక్కండి. తీసుకోకపోతే 2 నొక్కండి. 10 నిమిషాల తర్వాత గుర్తు చేయాలంటే 3 నొక్కండి. సమస్య ఉంటే 4 నొక్కండి.`,
    hi: `नमस्ते ${name}, यह मेडीवॉक्स है। आपकी ${med} (${doseText}) लेने का समय हो गया है।${instrPart.hi} ले ली है तो 1 दबाएं। नहीं ली तो 2 दबाएं। 10 मिनट बाद याद दिलाने के लिए 3 दबाएं। कोई समस्या हो तो 4 दबाएं।`,
    kn: `ನಮಸ್ಕಾರ ${name}, ಇದು ಮೆಡಿವಾಕ್ಸ್. ನಿಮ್ಮ ${med} (${doseText}) ತೆಗೆದುಕೊಳ್ಳುವ ಸಮಯವಾಗಿದೆ.${instrPart.kn} ತೆಗೆದುಕೊಂಡಿದ್ದರೆ 1 ಒತ್ತಿ. ತೆಗೆದುಕೊಂಡಿಲ್ಲವಾದರೆ 2 ಒತ್ತಿ. 10 ನಿಮಿಷಗಳ ನಂತರ ನೆನಪಿಸಲು 3 ಒತ್ತಿ. ಸಮಸ್ಯೆ ಇದ್ದರೆ 4 ಒತ್ತಿ.`,
  };

  const confirmMessages = {
    en: {
      taken: 'Thank you. We have recorded that you took your medication. Stay healthy!',
      not_taken: 'Thank you for letting us know. We have alerted your caregiver to check in with you.',
      remind_later: 'Okay, we will remind you again in 10 minutes.',
      problem: 'We have recorded that you are having a problem and alerted your caregiver immediately.',
    },
    te: {
      taken: 'ధన్యవాదాలు. మీరు మందు తీసుకున్నట్లు నమోదు చేశాము. ఆరోగ్యంగా ఉండండి!',
      not_taken: 'తెలియజేసినందుకు ధన్యవాదాలు. మీ సంరక్షకుడికి సమాచారం పంపాము.',
      remind_later: 'సరే, 10 నిమిషాల తర్వాత మళ్లీ గుర్తు చేస్తాము.',
      problem: 'మీకు సమస్య ఉన్నట్లు నమోదు చేసి, మీ సంరక్షకుడికి వెంటనే తెలియజేశాము.',
    },
    hi: {
      taken: 'धन्यवाद। हमने दर्ज कर लिया है कि आपने अपनी दवा ले ली है। स्वस्थ रहें!',
      not_taken: 'बताने के लिए धन्यवाद। हमने आपके देखभालकर्ता को सूचित कर दिया है।',
      remind_later: 'ठीक है, हम आपको 10 मिनट में फिर से याद दिलाएंगे।',
      problem: 'हमने आपकी समस्या दर्ज कर ली है और आपके देखभालकर्ता को तुरंत सूचित कर दिया है।',
    },
    kn: {
      taken: 'ಧನ್ಯವಾದಗಳು. ನೀವು ಔಷಧಿ ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ ಎಂದು ದಾಖಲಿಸಲಾಗಿದೆ. ಆರೋಗ್ಯವಾಗಿರಿ!',
      not_taken: 'ತಿಳಿಸಿದ್ದಕ್ಕಾಗಿ ಧನ್ಯವಾದಗಳು. ನಿಮ್ಮ ಆರೈಕೆದಾರರಿಗೆ ಮಾಹಿತಿ ನೀಡಲಾಗಿದೆ.',
      remind_later: 'ಸರಿ, 10 ನಿಮಿಷಗಳ ನಂತರ ಮತ್ತೆ ನೆನಪಿಸುತ್ತೇವೆ.',
      problem: 'ನಿಮ್ಮ ಸಮಸ್ಯೆಯನ್ನು ದಾಖಲಿಸಿ, ನಿಮ್ಮ ಆರೈಕೆದಾರರಿಗೆ ತಕ್ಷಣ ತಿಳಿಸಲಾಗಿದೆ.',
    },
  };

  return {
    language: lang,
    bcp47: SPEECH_BCP47_MAP[lang] || 'en-IN',
    script: scripts[lang] || scripts.en,
    confirmMessages: confirmMessages[lang] || confirmMessages.en,
  };
}

/**
 * Build localized script data for emergency contact calls.
 */
function getEmergencyCallScriptData({
  patientName = 'Patient',
  contactName = 'Emergency Contact',
  language = 'en',
  latitude = null,
  longitude = null,
}) {
  const lang = normalizeLanguage(language);
  const name = String(patientName || 'Patient').trim() || 'Patient';
  const contact = String(contactName || 'Emergency Contact').trim() || 'Emergency Contact';
  const hasLocation =
    latitude !== null &&
    latitude !== undefined &&
    longitude !== null &&
    longitude !== undefined &&
    !Number.isNaN(Number(latitude)) &&
    !Number.isNaN(Number(longitude));

  const locEn = hasLocation
    ? ` Last known GPS location: ${Number(latitude).toFixed(4)}, ${Number(longitude).toFixed(4)}.`
    : '';

  const messages = {
    en: `Urgent emergency alert from MediVox for ${contact}. ${name} has triggered an Emergency SOS and needs immediate assistance.${locEn} Please respond immediately.`,
    te: `మెడివాక్స్ నుండి ${contact} కు అత్యవసర హెచ్చరిక. ${name} అత్యవసర SOS అలర్ట్ పంపారు మరియు తక్షణ సహాయం అవసరం.${locEn}`,
    hi: `मेडीवॉक्स से ${contact} के लिए आपातकालीन चेतावनी। ${name} ने इमरजेंसी SOS अलर्ट भेजा है और उन्हें तुरंत सहायता चाहिए।${locEn}`,
    kn: `ಮೆಡಿವಾಕ್ಸ್‌ನಿಂದ ${contact} ಅವರಿಗೆ ತುರ್ತು ಎಚ್ಚರಿಕೆ. ${name} ತುರ್ತು SOS ಕಳುಹಿಸಿದ್ದಾರೆ ಮತ್ತು ತಕ್ಷಣದ ಸಹಾಯದ ಅಗತ್ಯವಿದೆ.${locEn}`,
  };

  return {
    language: lang,
    bcp47: SPEECH_BCP47_MAP[lang] || 'en-IN',
    script: messages[lang] || messages.en,
  };
}

/**
 * Derive a Twilio status callback URL from callbackUrl or BASE_URL.
 */
function buildStatusCallbackUrl(callbackUrl, typePath) {
  const baseUrl = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  if (callbackUrl) {
    try {
      const parsed = new URL(callbackUrl);
      return `${parsed.origin}${typePath}`;
    } catch (_) {
      // Fall through to BASE_URL
    }
  }
  return `${baseUrl}${typePath}`;
}

/**
 * Initiate a medication reminder call.
 * When Twilio is disabled (IN_APP / DEMO_MODE), places an interactive in-app voice call
 * in 'ringing' state so the browser UI pops up the incoming AI call screen.
 */
async function initiateMedicationCall({
  patientPhone,
  phone,
  patientName,
  medicationName,
  medicineName,
  dose,
  specialInstructions = '',
  language = 'en',
  reminderId,
  callbackUrl,
}) {
  const resolvedPhone = patientPhone || phone;
  const resolvedMedName = medicationName || medicineName || 'Medication';
  const lang = normalizeLanguage(language);
  const scriptData = getMedicationCallScriptData({
    patientName,
    medicationName: resolvedMedName,
    dose,
    specialInstructions,
    language: lang,
  });

  if (!isRealTwilioEnabled()) {
    const callSid = `INAPP_MED_${uuidv4()}`;
    console.log(
      `[CallService][IN-APP] Initiating in-app AI voice call ${callSid} for ${patientName || 'Patient'} (${resolvedMedName} - ${dose}) [${lang}]`
    );

    return {
      success: true,
      callSid,
      status: 'ringing',
      mode: 'in_app',
      simulated: true,
      scriptData,
    };
  }

  if (!resolvedPhone) {
    throw new Error('Patient phone number is required to place a medication call');
  }

  const twilio = require('twilio');
  const client = twilio(process.env.TWILIO_ACCOUNT_SID.trim(), process.env.TWILIO_AUTH_TOKEN.trim());
  const baseUrl = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const twimlUrl = callbackUrl || `${baseUrl}/api/calls/twiml/medication/${reminderId || ''}`;
  const statusCallback = buildStatusCallbackUrl(callbackUrl, '/api/calls/webhook/status');

  const call = await client.calls.create({
    to: resolvedPhone,
    from: process.env.TWILIO_PHONE_NUMBER.trim(),
    url: twimlUrl,
    statusCallback,
    statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
    statusCallbackMethod: 'POST',
  });

  return {
    success: true,
    callSid: call.sid,
    status: 'initiated',
    mode: 'twilio',
    simulated: false,
    scriptData,
  };
}

/**
 * Initiate an emergency SOS call to an emergency contact.
 * In IN-APP / DEMO_MODE, places a ringing in-app call for interactive answer/unanswered tracking.
 */
async function initiateEmergencyCall({
  contactPhone,
  contactName,
  contact,
  patientName,
  emergencyEventId,
  contactId = null,
  latitude = null,
  longitude = null,
  language = 'en',
  callbackUrl,
}) {
  const resolvedContactName = contactName || (contact && contact.name) || 'Emergency Contact';
  const resolvedContactPhone = contactPhone || (contact && contact.phone) || '';
  const resolvedContactId = contactId || (contact && contact.id) || null;
  const scriptData = getEmergencyCallScriptData({
    patientName,
    contactName: resolvedContactName,
    language,
    latitude,
    longitude,
  });

  if (!isRealTwilioEnabled()) {
    const callSid = `INAPP_EMG_${uuidv4()}`;
    console.log(
      `[CallService][IN-APP] Initiating in-app emergency call ${callSid} to ${resolvedContactPhone || 'N/A'} (${resolvedContactName}) for ${patientName || 'Patient'}`
    );

    return {
      success: true,
      callSid,
      status: 'ringing',
      contactId: resolvedContactId,
      mode: 'in_app',
      simulated: true,
      scriptData,
    };
  }

  if (!resolvedContactPhone) {
    throw new Error('Emergency contact phone number is required to place an emergency call');
  }

  const twilio = require('twilio');
  const client = twilio(process.env.TWILIO_ACCOUNT_SID.trim(), process.env.TWILIO_AUTH_TOKEN.trim());
  const baseUrl = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const twimlUrl = callbackUrl || `${baseUrl}/api/calls/twiml/emergency/${emergencyEventId || ''}`;
  const statusCallback = buildStatusCallbackUrl(callbackUrl, '/api/calls/webhook/status');

  const call = await client.calls.create({
    to: resolvedContactPhone,
    from: process.env.TWILIO_PHONE_NUMBER.trim(),
    url: twimlUrl,
    statusCallback,
    statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
    statusCallbackMethod: 'POST',
  });

  return {
    success: true,
    callSid: call.sid,
    status: 'initiated',
    mode: 'twilio',
    simulated: false,
    scriptData,
  };
}

/**
 * Generate TwiML XML for medication reminder voice calls with DTMF gathering
 * (1=taken, 2=not taken, 3=remind later, 4=problem).
 */
function generateMedicationTwiML(
  medicationName,
  dose,
  language = 'en',
  patientName = 'Patient',
  actionUrl = '/api/calls/webhook'
) {
  const lang = normalizeLanguage(language);
  const twilioLang = TWILIO_LANGUAGE_MAP[lang] || 'en-IN';
  const safeName = escapeXml(patientName || 'Patient');
  const safeMedicine = escapeXml(medicationName || 'medication');
  const safeDose = escapeXml(dose || 'prescribed dose');
  const safeAction = escapeXml(actionUrl);

  const prompts = {
    en: `Hello ${safeName}, this is MediVox. It's time for your ${safeMedicine} - ${safeDose}. Press 1 if you have taken it. Press 2 if not taken. Press 3 to be reminded in 10 minutes. Press 4 if you have a problem.`,
    te: `నమస్కారం ${safeName}, ఇది మెడివాక్స్. మీ ${safeMedicine} - ${safeDose} తీసుకునే సమయం. తీసుకుంటే 1 నొక్కండి. తీసుకోకపోతే 2 నొక్కండి. 10 నిమిషాల తర్వాత గుర్తు చేయాలంటే 3 నొక్కండి. సమస్య ఉంటే 4 నొక్కండి.`,
    hi: `नमस्ते ${safeName}, यह मेडीवॉक्स है। आपकी ${safeMedicine} - ${safeDose} लेने का समय है। ली है तो 1 दबाएं। नहीं ली तो 2 दबाएं। 10 मिनट बाद याद दिलाने के लिए 3 दबाएं। कोई समस्या हो तो 4 दबाएं।`,
    kn: `ನಮಸ್ಕಾರ ${safeName}, ಇದು ಮೆಡಿವಾಕ್ಸ್. ನಿಮ್ಮ ${safeMedicine} - ${safeDose} ತೆಗೆದುಕೊಳ್ಳುವ ಸಮಯ. ತೆಗೆದುಕೊಂಡಿದ್ದರೆ 1 ಒತ್ತಿ. ತೆಗೆದುಕೊಂಡಿಲ್ಲವಾದರೆ 2 ಒತ್ತಿ. 10 ನಿಮಿಷಗಳ ನಂತರ ನೆನಪಿಸಲು 3 ಒತ್ತಿ. ಸಮಸ್ಯೆ ಇದ್ದರೆ 4 ಒತ್ತಿ.`,
  };

  const noInputMessages = {
    en: 'We did not receive any input. We will try reaching you again shortly. Goodbye.',
    te: 'మీ నుండి సమాధానం రాలేదు. మేము త్వరలో మళ్లీ సంప్రదిస్తాము. ధన్యవాదాలు.',
    hi: 'हमें कोई उत्तर प्राप्त नहीं हुआ। हम शीघ्र ही आपसे फिर संपर्क करेंगे। धन्यवाद।',
    kn: 'ನಮಗೆ ಯಾವುದೇ ಪ್ರತಿಕ್ರಿಯೆ ಸಿಗಲಿಲ್ಲ. ನಾವು ಶೀಘ್ರದಲ್ಲೇ ನಿಮ್ಮನ್ನು ಮತ್ತೆ ಸಂಪರ್ಕಿಸುತ್ತೇವೆ. ಧನ್ಯವಾದಗಳು.',
  };

  const script = prompts[lang] || prompts.en;
  const fallbackMsg = noInputMessages[lang] || noInputMessages.en;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Response>',
    `  <Gather numDigits="1" action="${safeAction}" method="POST" timeout="10">`,
    `    <Say language="${twilioLang}">${script}</Say>`,
    '  </Gather>',
    `  <Say language="${twilioLang}">${fallbackMsg}</Say>`,
    '</Response>',
  ].join('\n');
}

/**
 * Generate TwiML XML for urgent emergency SOS notification calls.
 */
function generateEmergencyTwiML(patientName = 'Patient', language = 'en') {
  const lang = normalizeLanguage(language);
  const twilioLang = TWILIO_LANGUAGE_MAP[lang] || 'en-IN';
  const safeName = escapeXml(patientName || 'Patient');

  const messages = {
    en: `Urgent emergency alert from MediVox. ${safeName} has triggered an emergency SOS alert and needs immediate assistance. Please check the MediVox app or contact ${safeName} immediately.`,
    te: `మెడివాక్స్ నుండి అత్యవసర హెచ్చరిక. ${safeName} అత్యవసర SOS అలర్ట్ పంపారు మరియు తక్షణ సహాయం అవసరం. దయచేసి వెంటనే మెడివాక్స్ యాప్‌ను తనిఖీ చేయండి లేదా ${safeName} ని సంప్రదించండి.`,
    hi: `मेडीवॉक्स से आपातकालीन चेतावनी। ${safeName} ने इमरजेंसी SOS अलर्ट भेजा है और उन्हें तुरंत सहायता की आवश्यकता है। कृपया तुरंत मेडीवॉक्स ऐप जांचें या ${safeName} से संपर्क करें।`,
    kn: `ಮೆಡಿವಾಕ್ಸ್‌ನಿಂದ ತುರ್ತು ಎಚ್ಚರಿಕೆ. ${safeName} ತುರ್ತು SOS ಎಚ್ಚರಿಕೆಯನ್ನು ಕಳುಹಿಸಿದ್ದಾರೆ ಮತ್ತು ತಕ್ಷಣದ ಸಹಾಯದ ಅಗತ್ಯವಿದೆ. ದಯವಿಟ್ಟು ತಕ್ಷಣ ಮೆಡಿವಾಕ್ಸ್ ಆ್ಯಪ್ ಪರಿಶೀಲಿಸಿ ಅಥವಾ ${safeName} ಅವರನ್ನು ಸಂಪರ್ಕಿಸಿ.`,
  };

  const alertText = messages[lang] || messages.en;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Response>',
    `  <Say language="${twilioLang}">${alertText}</Say>`,
    '  <Pause length="1"/>',
    `  <Say language="${twilioLang}">${alertText}</Say>`,
    '</Response>',
  ].join('\n');
}

module.exports = {
  initiateMedicationCall,
  initiateEmergencyCall,
  generateMedicationTwiML,
  generateEmergencyTwiML,
  getMedicationCallScriptData,
  getEmergencyCallScriptData,
  normalizeLanguage,
};
