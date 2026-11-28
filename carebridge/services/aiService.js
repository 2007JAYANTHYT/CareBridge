const https = require('https');

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
const SUPPORTED_LANGUAGES = new Set(['en', 'te', 'hi', 'kn']);

/**
 * Determine whether real Gemini API calls should be made.
 * Returns true only when DEMO_MODE is not 'true' and a valid GEMINI_API_KEY is configured.
 */
function isRealApiEnabled() {
  const apiKey = process.env.GEMINI_API_KEY;
  return (
    process.env.DEMO_MODE !== 'true' &&
    Boolean(apiKey && apiKey.trim() && apiKey.trim() !== 'your_gemini_api_key_here')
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
 * Make a POST request to the Gemini generateContent API using Node's built-in https module.
 */
function callGeminiApi(parts, options = {}) {
  const apiKey = process.env.GEMINI_API_KEY.trim();
  const url = `${GEMINI_API_BASE}?key=${encodeURIComponent(apiKey)}`;
  const parsedUrl = new URL(url);

  const payload = JSON.stringify({
    contents: [
      {
        role: 'user',
        parts,
      },
    ],
    generationConfig: {
      temperature: options.temperature ?? 0.2,
      maxOutputTokens: options.maxOutputTokens ?? 2048,
      ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
    },
  });

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || 443,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
        timeout: options.timeoutMs || 30000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(
              new Error(`Gemini API request failed with status ${res.statusCode}: ${body.slice(0, 500)}`)
            );
          }

          try {
            const data = JSON.parse(body);
            const text =
              data &&
              Array.isArray(data.candidates) &&
              data.candidates[0] &&
              data.candidates[0].content &&
              Array.isArray(data.candidates[0].content.parts)
                ? data.candidates[0].content.parts
                    .map((p) => p.text || '')
                    .join('')
                    .trim()
                : '';

            if (!text) {
              return reject(new Error('Gemini API returned an empty response'));
            }
            return resolve(text);
          } catch (parseErr) {
            return reject(new Error(`Failed to parse Gemini API response: ${parseErr.message}`));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Gemini API request timed out'));
    });

    req.on('error', (err) => {
      reject(new Error(`Gemini API network error: ${err.message}`));
    });

    req.write(payload);
    req.end();
  });
}

/**
 * Extract JSON from a Gemini response string (handles markdown code fences if present).
 */
function parseJsonFromResponse(text) {
  const trimmed = String(text || '').trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch (_) {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Could not parse valid JSON from Gemini response');
  }
}

/**
 * Normalize extracted medical data so downstream callers always receive consistent fields.
 */
function normalizeExtractedMedicalData(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const medications = Array.isArray(data.medications)
    ? data.medications.map((med) => ({
        medicine_name: String(med.medicine_name || med.name || 'Prescribed Medication').trim(),
        dose: String(med.dose || '1 tablet').trim(),
        timing: String(med.timing || '08:00').trim(),
        frequency: String(med.frequency || 'Once daily').trim(),
        duration_days: Number.isFinite(Number(med.duration_days)) ? Math.max(1, parseInt(med.duration_days, 10)) : 7,
        special_instructions: String(med.special_instructions || '').trim(),
      }))
    : [];

  return {
    doctor_name: data.doctor_name ? String(data.doctor_name).trim() : null,
    hospital_name: data.hospital_name ? String(data.hospital_name).trim() : null,
    discharge_date: data.discharge_date ? String(data.discharge_date).trim() : null,
    follow_up_date: data.follow_up_date ? String(data.follow_up_date).trim() : null,
    warning_signs: Array.isArray(data.warning_signs)
      ? data.warning_signs.map((s) => String(s).trim()).filter(Boolean)
      : [],
    medications,
  };
}

/**
 * Extract structured medical data (doctor, hospital, dates, warning signs, medications)
 * from discharge summary text, PDF, or image content.
 *
 * @param {string|Buffer} fileContent - Text content, Buffer, or base64-encoded file data
 * @param {string} [fileType='text/plain'] - MIME type or file extension
 * @returns {Promise<Object>} Structured medical extraction result
 */
async function extractMedicalData(fileContent, fileType = 'text/plain') {
  if (!isRealApiEnabled()) {
    return {
      doctor_name: 'Dr. Priya Sharma',
      hospital_name: 'Apollo Hospital, Hyderabad',
      discharge_date: '2024-01-15',
      follow_up_date: '2024-02-15',
      warning_signs: [
        'High fever above 101°F',
        'Severe headache',
        'Difficulty breathing',
        'Chest pain',
      ],
      medications: [
        {
          medicine_name: 'Amoxicillin 500mg',
          dose: '1 tablet',
          timing: '08:00,14:00,20:00',
          frequency: 'Three times daily',
          duration_days: 7,
          special_instructions: 'Take after food',
        },
        {
          medicine_name: 'Paracetamol 650mg',
          dose: '1 tablet',
          timing: '08:00,20:00',
          frequency: 'Twice daily',
          duration_days: 5,
          special_instructions: 'Take when fever above 100°F',
        },
        {
          medicine_name: 'Pantoprazole 40mg',
          dose: '1 tablet',
          timing: '07:30',
          frequency: 'Once daily before breakfast',
          duration_days: 14,
          special_instructions: 'Take 30 minutes before food on empty stomach',
        },
      ],
    };
  }

  if (!fileContent) {
    throw new Error('fileContent is required for medical data extraction');
  }

  const normalizedType = String(fileType || 'text/plain').toLowerCase().trim();
  const mimeMap = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    pdf: 'application/pdf',
    txt: 'text/plain',
  };
  const resolvedMime = mimeMap[normalizedType] || normalizedType;

  const prompt = [
    'You are a clinical document extraction assistant for MediVox.',
    'Extract structured discharge summary and prescription details from the provided medical document.',
    'Return ONLY a valid JSON object (no markdown, no explanation) with this exact structure:',
    '{',
    '  "doctor_name": "string or null",',
    '  "hospital_name": "string or null",',
    '  "discharge_date": "YYYY-MM-DD or null",',
    '  "follow_up_date": "YYYY-MM-DD or null",',
    '  "warning_signs": ["list of symptoms requiring urgent medical attention"],',
    '  "medications": [',
    '    {',
    '      "medicine_name": "name and strength",',
    '      "dose": "e.g. 1 tablet",',
    '      "timing": "24-hour HH:MM comma-separated times, e.g. 08:00,20:00",',
    '      "frequency": "e.g. Twice daily",',
    '      "duration_days": 7,',
    '      "special_instructions": "e.g. Take after food"',
    '    }',
    '  ]',
    '}',
  ].join('\n');

  const parts = [{ text: prompt }];

  const isBinaryDocument =
    resolvedMime.startsWith('image/') || resolvedMime === 'application/pdf';

  if (isBinaryDocument) {
    let base64Data;
    if (Buffer.isBuffer(fileContent)) {
      base64Data = fileContent.toString('base64');
    } else {
      const str = String(fileContent).trim();
      const dataUrlMatch = str.match(/^data:[^;]+;base64,(.+)$/i);
      base64Data = dataUrlMatch ? dataUrlMatch[1] : str;
    }
    parts.push({
      inlineData: {
        mimeType: resolvedMime,
        data: base64Data,
      },
    });
  } else {
    const textContent = Buffer.isBuffer(fileContent)
      ? fileContent.toString('utf8')
      : String(fileContent);
    parts.push({
      text: `Medical Document Content:\n${textContent}`,
    });
  }

  const responseText = await callGeminiApi(parts, {
    temperature: 0.1,
    responseMimeType: 'application/json',
  });
  const parsed = parseJsonFromResponse(responseText);
  return normalizeExtractedMedicalData(parsed);
}

/**
 * Explain complex medical terms or discharge instructions in simple, patient-friendly language.
 *
 * @param {string} text - Medical text or terms to explain
 * @param {string} [language='en'] - Target language code (en, te, hi, kn)
 * @returns {Promise<Object>} Simplified medical explanation
 */
async function explainMedicalTerms(text, language = 'en') {
  const lang = normalizeLanguage(language);
  const inputText = String(text || '').trim();

  if (!inputText) {
    throw new Error('Text is required to explain medical terms');
  }

  if (!isRealApiEnabled()) {
    const simulatedByLanguage = {
      en: {
        language: 'en',
        summary:
          'Your recovery plan includes an antibiotic to clear infection, a fever/pain reliever as needed, and a stomach protector before breakfast. Complete the full antibiotic course even if you feel better.',
        terms: [
          {
            term: 'Amoxicillin 500mg',
            explanation: 'An antibiotic medicine that fights bacterial infections. Take after meals and finish all prescribed days.',
          },
          {
            term: 'Paracetamol 650mg',
            explanation: 'Helps reduce fever and body pain. Take only as advised when temperature rises above 100°F.',
          },
          {
            term: 'Pantoprazole 40mg',
            explanation: 'Reduces stomach acid and protects your stomach lining. Take on an empty stomach 30 minutes before breakfast.',
          },
        ],
        care_tips: [
          'Drink plenty of fluids and get adequate rest.',
          'Seek immediate medical care if you notice high fever above 101°F, chest pain, or breathing difficulty.',
        ],
        simulated: true,
      },
      te: {
        language: 'te',
        summary:
          'మీ రికవరీ ప్రణాళికలో ఇన్ఫెక్షన్ తగ్గించడానికి యాంటీబయాటిక్, జ్వరం/నొప్పి తగ్గించే మందు, మరియు కడుపు రక్షణ కోసం అల్పాహారానికి ముందు తీసుకునే మందు ఉన్నాయి. మీరు బాగుపడినా యాంటీబయాటిక్ కోర్సును పూర్తిగా వేసుకోండి.',
        terms: [
          {
            term: 'Amoxicillin 500mg',
            explanation: 'ఇది బ్యాక్టీరియా ఇన్ఫెక్షన్‌ను తగ్గించే యాంటీబయాటిక్ మందు. భోజనం తర్వాత వేసుకోవాలి మరియు సూచించిన రోజులన్నీ పూర్తి చేయాలి.',
          },
          {
            term: 'Paracetamol 650mg',
            explanation: 'జ్వరం మరియు శరీర నొప్పులను తగ్గించడానికి ఉపయోగపడుతుంది. జ్వరం 100°F కంటే ఎక్కువగా ఉన్నప్పుడు సూచించినట్లు వేసుకోండి.',
          },
          {
            term: 'Pantoprazole 40mg',
            explanation: 'కడుపులో యాసిడ్‌ను తగ్గించి కడుపును రక్షిస్తుంది. ఉదయం అల్పాహారానికి 30 నిమిషాల ముందు ఖాళీ కడుపుతో వేసుకోవాలి.',
          },
        ],
        care_tips: [
          'తగినంత నీరు త్రాగండి మరియు విశ్రాంతి తీసుకోండి.',
          '101°F కంటే ఎక్కువ జ్వరం, ఛాతీ నొప్పి లేదా శ్వాస తీసుకోవడంలో ఇబ్బంది ఉంటే వెంటనే డాక్టర్‌ను సంప్రదించండి.',
        ],
        simulated: true,
      },
      hi: {
        language: 'hi',
        summary:
          'आपकी रिकवरी योजना में संक्रमण ठीक करने के लिए एंटीबायोटिक, बुखार/दर्द कम करने की दवा, और नाश्ते से पहले पेट की सुरक्षा के लिए दवा शामिल है। बेहतर महसूस होने पर भी एंटीबायोटिक का पूरा कोर्स समय पर पूरा करें।',
        terms: [
          {
            term: 'Amoxicillin 500mg',
            explanation: 'यह बैक्टीरियल संक्रमण से लड़ने वाली एंटीबायोटिक दवा है। इसे भोजन के बाद लें और निर्धारित सभी दिनों तक पूरा करें।',
          },
          {
            term: 'Paracetamol 650mg',
            explanation: 'बुखार और शरीर के दर्द को कम करने में मदद करती है। तापमान 100°F से अधिक होने पर सलाह के अनुसार लें।',
          },
          {
            term: 'Pantoprazole 40mg',
            explanation: 'पेट में एसिड कम करती है और पेट की रक्षा करती है। इसे नाश्ते से 30 मिनट पहले खाली पेट लें।',
          },
        ],
        care_tips: [
          'पर्याप्त पानी पिएं और आराम करें।',
          '101°F से अधिक तेज बुखार, सीने में दर्द या सांस लेने में कठिनाई होने पर तुरंत डॉक्टर से संपर्क करें।',
        ],
        simulated: true,
      },
      kn: {
        language: 'kn',
        summary:
          'ನಿಮ್ಮ ಚೇತರಿಕೆ ಯೋಜನೆಯಲ್ಲಿ ಸೋಂಕನ್ನು ಕಡಿಮೆ ಮಾಡಲು ಆಂಟಿಬಯಾಟಿಕ್, ಜ್ವರ/ನೋವು ನಿವಾರಕ, ಮತ್ತು ಉಪಹಾರದ ಮೊದಲು ಹೊಟ್ಟೆಯ ರಕ್ಷಣೆಗೆ ಔಷಧಿ ಸೇರಿವೆ. ಆರಾಮವೆನಿಸಿದರೂ ಆಂಟಿಬಯಾಟಿಕ್ ಕೋರ್ಸ್ ಅನ್ನು ಪೂರ್ಣವಾಗಿ ತೆಗೆದುಕೊಳ್ಳಿ.',
        terms: [
          {
            term: 'Amoxicillin 500mg',
            explanation: 'ಇದು ಬ್ಯಾಕ್ಟೀರಿಯಾ ಸೋಂಕನ್ನು ಗುಣಪಡಿಸುವ ಆಂಟಿಬಯಾಟಿಕ್ ಔಷಧಿ. ಊಟದ ನಂತರ ತೆಗೆದುಕೊಳ್ಳಿ ಮತ್ತು ಸೂಚಿಸಿದ ಎಲ್ಲಾ ದಿನಗಳವರೆಗೆ ಮುಂದುವರಿಸಿ.',
          },
          {
            term: 'Paracetamol 650mg',
            explanation: 'ಜ್ವರ ಮತ್ತು ದೇಹದ ನೋವನ್ನು ಕಡಿಮೆ ಮಾಡಲು ಸಹಾಯ ಮಾಡುತ್ತದೆ. ಜ್ವರ 100°F ಕ್ಕಿಂತ ಹೆಚ್ಚಾದಾಗ ಸೂಚಿಸಿದಂತೆ ತೆಗೆದುಕೊಳ್ಳಿ.',
          },
          {
            term: 'Pantoprazole 40mg',
            explanation: 'ಹೊಟ್ಟೆಯಲ್ಲಿ ಆಮ್ಲೀಯತೆಯನ್ನು ಕಡಿಮೆ ಮಾಡಿ ಹೊಟ್ಟೆಯನ್ನು ರಕ್ಷಿಸುತ್ತದೆ. ಬೆಳಗಿನ ಉಪಹಾರಕ್ಕೆ 30 ನಿಮಿಷ ಮೊದಲು ಖಾಲಿ ಹೊಟ್ಟೆಯಲ್ಲಿ ತೆಗೆದುಕೊಳ್ಳಿ.',
          },
        ],
        care_tips: [
          'ಸಾಕಷ್ಟು ನೀರು ಕುಡಿಯಿರಿ ಮತ್ತು ವಿಶ್ರಾಂತಿ ಪಡೆಯಿರಿ.',
          '101°F ಕ್ಕಿಂತ ಹೆಚ್ಚು ಜ್ವರ, ಎದೆ ನೋವು ಅಥವಾ ಉಸಿರಾಟದ ತೊಂದರೆ ಕಾಣಿಸಿದರೆ ತಕ್ಷಣ ವೈದ್ಯರನ್ನು ಸಂಪರ್ಕಿಸಿ.',
        ],
        simulated: true,
      },
    };

    return simulatedByLanguage[lang] || simulatedByLanguage.en;
  }

  const languageNames = {
    en: 'English',
    te: 'Telugu',
    hi: 'Hindi',
    kn: 'Kannada',
  };

  const prompt = [
    `You are a compassionate healthcare communication assistant for MediVox.`,
    `Explain the following medical text or terms in simple, patient-friendly ${languageNames[lang]}.`,
    'Return ONLY a valid JSON object with this structure:',
    '{',
    `  "language": "${lang}",`,
    '  "summary": "2-3 sentence simple explanation",',
    '  "terms": [{"term": "medical term", "explanation": "plain-language meaning"}],',
    '  "care_tips": ["practical safety or adherence tips"]',
    '}',
    '',
    `Medical Text:\n${inputText}`,
  ].join('\n');

  const responseText = await callGeminiApi([{ text: prompt }], {
    temperature: 0.2,
    responseMimeType: 'application/json',
  });

  try {
    const parsed = parseJsonFromResponse(responseText);
    return {
      language: lang,
      summary: String(parsed.summary || '').trim(),
      terms: Array.isArray(parsed.terms) ? parsed.terms : [],
      care_tips: Array.isArray(parsed.care_tips) ? parsed.care_tips : [],
      simulated: false,
    };
  } catch (_) {
    return {
      language: lang,
      summary: responseText,
      terms: [],
      care_tips: [],
      simulated: false,
    };
  }
}

/**
 * Generate a language-specific voice call script for medication reminders.
 * Supports English (en), Telugu (te), Hindi (hi), and Kannada (kn).
 *
 * @param {Object|string} medication - Medication object or medicine name
 * @param {string} [language='en'] - Language code (en, te, hi, kn)
 * @param {string} [patientName='Patient'] - Patient display name
 * @returns {string} Spoken voice script for medication reminder
 */
function generateCallScript(medication, language = 'en', patientName = 'Patient') {
  const lang = normalizeLanguage(language);
  const name = String(patientName || 'Patient').trim() || 'Patient';

  let medicineName = 'your medication';
  let dose = 'prescribed dose';
  let specialInstructions = '';

  if (typeof medication === 'string') {
    medicineName = medication.trim() || medicineName;
  } else if (medication && typeof medication === 'object') {
    medicineName =
      String(medication.medicine_name || medication.medicationName || medication.name || medicineName).trim();
    dose = String(medication.dose || dose).trim();
    specialInstructions = String(medication.special_instructions || '').trim();
  }

  const instructionsMap = {
    en: specialInstructions ? ` Please remember: ${specialInstructions}.` : '',
    te: specialInstructions ? ` దయచేసి గమనించండి: ${specialInstructions}.` : '',
    hi: specialInstructions ? ` कृपया ध्यान दें: ${specialInstructions}।` : '',
    kn: specialInstructions ? ` ದಯವಿಟ್ಟು ಗಮನಿಸಿ: ${specialInstructions}.` : '',
  };

  const scripts = {
    en: `Hello ${name}, this is MediVox. It's time for your ${medicineName} - ${dose}.${instructionsMap.en} Press 1 if you have taken it. Press 2 if not taken. Press 3 to be reminded in 10 minutes. Press 4 if you have a problem.`,
    te: `నమస్కారం ${name}, ఇది మెడివాక్స్. మీ ${medicineName} - ${dose} తీసుకునే సమయం.${instructionsMap.te} తీసుకుంటే 1 నొక్కండి. తీసుకోకపోతే 2 నొక్కండి. 10 నిమిషాల తర్వాత గుర్తు చేయాలంటే 3 నొక్కండి. సమస్య ఉంటే 4 నొక్కండి.`,
    hi: `नमस्ते ${name}, यह मेडीवॉक्स है। आपकी ${medicineName} - ${dose} लेने का समय है।${instructionsMap.hi} ली है तो 1 दबाएं। नहीं ली तो 2 दबाएं। 10 मिनट बाद याद दिलाने के लिए 3 दबाएं। कोई समस्या हो तो 4 दबाएं।`,
    kn: `ನಮಸ್ಕಾರ ${name}, ಇದು ಮೆಡಿವಾಕ್ಸ್. ನಿಮ್ಮ ${medicineName} - ${dose} ತೆಗೆದುಕೊಳ್ಳುವ ಸಮಯ.${instructionsMap.kn} ತೆಗೆದುಕೊಂಡಿದ್ದರೆ 1 ಒತ್ತಿ. ತೆಗೆದುಕೊಂಡಿಲ್ಲವಾದರೆ 2 ಒತ್ತಿ. 10 ನಿಮಿಷಗಳ ನಂತರ ನೆನಪಿಸಲು 3 ಒತ್ತಿ. ಸಮಸ್ಯೆ ಇದ್ದರೆ 4 ಒತ್ತಿ.`,
  };

  return scripts[lang] || scripts.en;
}

module.exports = {
  extractMedicalData,
  explainMedicalTerms,
  generateCallScript,
};
