const { BUSINESS_INFO } = require('./prompt');

const FIELD_ORDER = [
  'service',
  'requirement',
  'name',
  'business',
  'phone',
  'email',
  'budgetTimeline',
  'preferredTime',
];

function detectLanguage(text, currentLang = 'en', forcedLang = 'auto') {
  if (forcedLang && forcedLang !== 'auto') return forcedLang;
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';

  const lower = text.toLowerCase();
  if (/\b(telugu|namaskaram|kavali|cheppandi|ela unnaru|entha|maatladali)\b/.test(lower)) {
    return 'te';
  }
  if (/\b(hindi|namaste|chahiye|bataiye|kitna|baat karni|kaise|mera naam|kripya)\b/.test(lower)) {
    return 'hi';
  }
  if (/\b(english|speak english)\b/.test(lower)) {
    return 'en';
  }
  return currentLang || 'en';
}

function formatPhoneReadback(phone) {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) {
    return `${digits.slice(0, 5)} ${digits.slice(5)}`.split('').join(' ').replace(/\s{3,}/g, '  ');
  }
  return digits.split('').join(' ');
}

function spellEmail(email) {
  return email
    .toLowerCase()
    .split('')
    .map((ch) => {
      if (ch === '@') return 'at';
      if (ch === '.') return 'dot';
      if (ch === '_') return 'underscore';
      if (ch === '-') return 'dash';
      return ch.toUpperCase();
    })
    .join(' ');
}

function extractService(text) {
  const t = text.toLowerCase();
  if (/redesign|revamp|update my website|రీడిజైన్|रीडिज़ाइन/.test(t)) return 'Website redesign';
  if (/e-?commerce|online store|shopify|shop|store|ఈ-కామర్స్|ఈకామర్స్|ऑनलाइन स्टोर|ई-कॉमर्स/.test(t)) {
    return 'E-commerce store';
  }
  if (/maintenance|support|fix|bug|manage site|మెయింటెనెన్స్|मेंटेनेंस/.test(t)) {
    return 'Website maintenance';
  }
  if (/mobile app|android|ios|app|మొబైల్ యాప్|యాప్|मोबाइल ऐप|ऐप/.test(t)) {
    return 'Mobile app';
  }
  if (/ui\/?ux|design|figma|prototype|డిజైన్|डिज़ाइन/.test(t)) return 'UI/UX design';
  if (/ai |artificial intelligence|chatbot|calling agent|automation|voice agent|ఏఐ|एआई/.test(t)) {
    return 'AI solutions';
  }
  if (/custom software|web app|crm|erp|saas|portal|సాఫ్ట్‌వేర్|सॉफ्टवेयर|वेब ऐप/.test(t)) {
    return 'Custom web app / software';
  }
  if (/brand|logo|creative|poster|graphic|బ్రాండింగ్|లోగో|ब्रांडिंग|लोगो/.test(t)) {
    return 'Branding and creatives';
  }
  if (/website|web site|site|web dev|వెబ్‌సైట్|వెబ్ సైట్|वेबसाइट/.test(t)) {
    return 'Business website';
  }
  return '';
}

function extractPhone(text) {
  const match = text.match(/(?:\+?91[\s-]?)?([6-9]\d{4}[\s-]?\d{5}|\d{10,12})/);
  if (!match) return '';
  return match[0].replace(/[\s-]/g, '');
}

function extractEmail(text) {
  const match = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return match ? match[0].toLowerCase() : '';
}

function extractName(text, awaitingField) {
  const patterns = [
    /(?:my name is|i am|i'm|this is|call me|naam|peru)\s+([a-zA-Z\u0C00-\u0C7F\u0900-\u097F][a-zA-Z\u0C00-\u0C7F\u0900-\u097F\s]{1,30})/i,
    /(?:నా పేరు|मेरा नाम)\s+([a-zA-Z\u0C00-\u0C7F\u0900-\u097F\s]{1,30})/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      return m[1].replace(/\b(hai|and|from|my|business|company|calling|looking|for)\b.*$/i, '').trim();
    }
  }
  if (awaitingField === 'name') {
    const cleaned = text.replace(/^(it'?s|yes|yeah|sure|ok|okay|hi|hello)[,.\s]*/i, '').trim();
    if (cleaned.length >= 2 && cleaned.length <= 40 && !/\d{5,}|@/.test(cleaned)) {
      return cleaned;
    }
  }
  return '';
}

function extractBudgetTimeline(text, awaitingField) {
  const hasMoney = /₹|\brs\.?\b|inr|rupee|k\b|thousand|lakh|lac|budget|\d{2,}\s*(?:k|000)/i.test(text);
  const hasTime = /week|month|day|urgent|asap|soon|tomorrow|next|వారం|నెల|सप्ताह|महीने/i.test(text);
  if (hasMoney || hasTime || awaitingField === 'budgetTimeline') {
    const cleaned = text.trim();
    if (cleaned.length >= 2 && !/@/.test(cleaned) && !extractPhone(cleaned)) {
      return cleaned;
    }
  }
  return '';
}

function extractPreferredTime(text, awaitingField) {
  const hasTimeRef =
    /\b(\d{1,2}\s*(?::\d{2})?\s*(?:am|pm)|morning|afternoon|evening|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|anytime|repu|kal|aaj)\b/i.test(
      text
    );
  if (hasTimeRef || awaitingField === 'preferredTime') {
    return text.trim();
  }
  return '';
}

function getNextMissingField(lead) {
  for (const field of FIELD_ORDER) {
    if (field === 'email' && lead.emailSkipped) continue;
    if (!lead[field] || !String(lead[field]).trim()) {
      return field;
    }
  }
  return null;
}

const QUESTIONS = {
  en: {
    service: 'Which service are you looking for, such as a website, e-commerce store, mobile app, or AI solution?',
    requirement: 'Could you briefly share what you want to build?',
    name: 'May I know your name, please?',
    business: 'What is your business name and type?',
    phone: 'What is the best phone or WhatsApp number to reach you?',
    email: 'Would you like to share an email address as well, or should we skip it?',
    budgetTimeline: 'Do you have a rough budget range and timeline in mind?',
    preferredTime: 'What time works best for a free 15-minute call with our team?',
  },
  te: {
    service: 'మీకు ఏ సేవ కావాలి? ఉదాహరణకు వెబ్‌సైట్, ఈ-కామర్స్ స్టోర్, మొబైల్ యాప్ లేదా ఏఐ సొల్యూషన్?',
    requirement: 'మీరు ఏమి నిర్మించాలనుకుంటున్నారో క్లుప్తంగా చెప్పగలరా?',
    name: 'మీ పేరు తెలుసుకోవచ్చా?',
    business: 'మీ బిజినెస్ పేరు మరియు అది ఏ రకమైన బిజినెస్?',
    phone: 'మిమ్మల్ని సంప్రదించడానికి ఫోన్ లేదా వాట్సాప్ నంబర్ చెప్పగలరా?',
    email: 'మీ ఈమెయిల్ ఐడి ఇస్తారా, లేక స్కిప్ చేద్దామా?',
    budgetTimeline: 'మీ బడ్జెట్ మరియు టైమ్‌లైన్ ఎంత అనుకుంటున్నారు?',
    preferredTime: 'మా టీమ్‌తో ఉచిత 15 నిమిషాల కాల్ కోసం మీకు ఏ సమయం అనుకూలంగా ఉంటుంది?',
  },
  hi: {
    service: 'आपको कौन सी सेवा चाहिए, जैसे वेबसाइट, ई-कॉमर्स स्टोर, मोबाइल ऐप, या एआई सॉल्यूशन?',
    requirement: 'क्या आप संक्षेप में बता सकते हैं कि आप क्या बनवाना चाहते हैं?',
    name: 'क्या मैं आपका नाम जान सकती हूँ?',
    business: 'आपके बिज़नेस का नाम और प्रकार क्या है?',
    phone: 'आपसे संपर्क करने के लिए फोन या व्हाट्सएप नंबर क्या है?',
    email: 'क्या आप अपना ईमेल आईडी देना चाहेंगे, या हम इसे छोड़ दें?',
    budgetTimeline: 'आपका अनुमानित बजट और टाइमलाइन क्या है?',
    preferredTime: 'हमारी टीम के साथ फ्री 15 मिनट की कॉल के लिए कौन सा समय ठीक रहेगा?',
  },
};

function buildConfirmation(lead, lang) {
  const parts = [];
  if (lead.name) parts.push(`Name: ${lead.name}`);
  if (lead.business) parts.push(`Business: ${lead.business}`);
  if (lead.phone) parts.push(`Phone: ${lead.phone}`);
  if (lead.email) parts.push(`Email: ${lead.email}`);
  if (lead.service) parts.push(`Service: ${lead.service}`);
  if (lead.budgetTimeline) parts.push(`Budget/Timeline: ${lead.budgetTimeline}`);
  if (lead.preferredTime) parts.push(`Call time: ${lead.preferredTime}`);
  const summary = parts.join(', ');

  if (lang === 'te') {
    return `సరిగ్గా నమోదు చేశానో లేదో చూద్దాం: ${summary}. ఈ వివరాలు అన్నీ సరైనవేనా?`;
  }
  if (lang === 'hi') {
    return `मैं एक बार डिटेल्स कन्फर्म कर लूँ: ${summary}. क्या ये सभी जानकारी सही हैं?`;
  }
  return `Let me confirm your details: ${summary}. Are all these details correct?`;
}

function getClosing(lang) {
  if (lang === 'te') return 'ధన్యవాదాలు. మా టీమ్ 24 బిజినెస్ గంటలలోపు మిమ్మల్ని సంప్రదిస్తుంది.';
  if (lang === 'hi') return 'धन्यवाद। हमारी टीम 24 बिज़नेस घंटों के अंदर आपसे संपर्क करेगी।';
  return BUSINESS_INFO.closing;
}

function handleFaq(text, lang) {
  const t = text.toLowerCase();

  // New Year offer
  if (/new\s*year|offer|discount|deal|promo|ఆఫర్|న్యూ ఇయర్|ऑफर|नया साल/.test(t)) {
    if (lang === 'te') {
      return 'న్యూ ఇయర్ ఆఫర్ మొదట బుక్ చేసుకునే 3 బిజినెస్‌లకు మాత్రమే పరిమితం, మరియు అందుబాటు, నిబంధనలను మా టీమ్ నిర్ధారిస్తుంది.';
    }
    if (lang === 'hi') {
      return 'न्यू ईयर ऑफर पहले 3 बिज़नेस के लिए सीमित है जो बुक करते हैं, और उपलब्धता व शर्तें हमारी टीम कन्फर्म करेगी।';
    }
    return 'The New Year offer is limited to the first 3 businesses that book, and our team will confirm availability and terms.';
  }

  // Pricing
  if (/price|cost|charge|fee|rate|how much|pricing|ఖర్చు|ధర|రేటు|कितना|कीमत|प्राइस/.test(t)) {
    if (/redesign|రీడిజైన్|रीडिज़ाइन/.test(t)) {
      return 'Website redesign starts from ₹12,999, and domain, hosting upgrades, and third-party charges are extra.';
    }
    if (/e-?commerce|store|shop|ఈ-కామర్స్|ऑनलाइन स्टोर/.test(t)) {
      return 'E-commerce stores start from ₹24,999; domain, hosting upgrades, and third-party charges are extra.';
    }
    if (/custom|web app|software|యాప్|सॉफ्टवेयर/.test(t)) {
      return 'Custom web apps start from ₹39,999, and the final quote depends on scope.';
    }
    if (/maintenance|మెయింటెనెన్స్|मेंटेनेंस/.test(t)) {
      return 'Maintenance plans are Basic ₹999, Growth ₹2,499, and Pro ₹4,999 per month.';
    }
    if (/mobile|ai |brand|ui\/?ux|logo/.test(t)) {
      return 'The final quote depends on scope, so our team will give you a custom quote for that service.';
    }
    if (lang === 'te') {
      return 'వెబ్‌సైట్ రీడిజైన్ ₹12,999 నుండి, బిజినెస్ వెబ్‌సైట్ ₹14,999 నుండి, ఈ-కామర్స్ ₹24,999 నుండి, కస్టమ్ వెబ్ యాప్ ₹39,999 నుండి ప్రారంభమవుతాయి. మెయింటెనెన్స్ నెలకి ₹999 నుండి ₹4,999 వరకు ఉంటుంది.';
    }
    if (lang === 'hi') {
      return 'वेबसाइट रीडिज़ाइन ₹12,999, बिज़नेस वेबसाइट ₹14,999, ई-कॉमर्स ₹24,999 और कस्टम वेब ऐप ₹39,999 से शुरू होते हैं। मेंटेनेंस प्लान ₹999 से ₹4,999 प्रति माह हैं।';
    }
    return 'Starting prices are: redesign from ₹12,999, business website from ₹14,999, e-commerce from ₹24,999, custom web app from ₹39,999, and maintenance ₹999 to ₹4,999/month. Domain, hosting upgrades, and third-party charges are extra.';
  }

  // Payment milestones
  if (/payment|milestone|advance|installment|pay |పేమెంట్|पेमेंट/.test(t)) {
    return 'Payment is in milestones: 30% at start, 35% on prototype approval, and 35% at deployment and handover.';
  }

  // Source code / ownership
  if (/source code|owner|ownership|code|కోడ్|सोर्स कोड/.test(t)) {
    return 'Yes, you get full source code and complete ownership on project completion.';
  }

  // Support
  if (/support after|post launch|warranty|30 day|సపోర్ట్|सपोर्ट/.test(t)) {
    return 'We provide 30 days of support after launch.';
  }

  // Location / founder / who are you
  if (/where|located|ongole|hyderabad|founder|shahid|contact|email|phone number|address/.test(t)) {
    return 'SLRJ Digital was founded by Shahid Kouluri, based in Ongole and serving Hyderabad, Andhra Pradesh, and Telangana. You can reach us at hello@slrjdigital.in or +91 84669 74408.';
  }

  // Services list
  if (/what services|services do you|what do you do|సేవలు|सेवाएं/.test(t)) {
    return 'We offer website development, maintenance, mobile apps, UI/UX design, e-commerce, custom software, branding and creatives, and AI solutions.';
  }

  return '';
}

function generateFallbackReply({ message, lead = {}, state = {}, transferNumber, forcedLang = 'auto' }) {
  const text = String(message || '').trim();
  const lang = detectLanguage(text, state.language || 'en', forcedLang);
  const lower = text.toLowerCase();
  const updatedLead = { ...lead };
  const leadUpdates = {};
  const awaitingField = state.awaitingField || getNextMissingField(updatedLead);

  // Check if user wants a human or is unhappy
  const wantsHuman =
    /\b(human|person|agent|manager|shahid|talk to someone|speak to someone|real person|transfer|unhappy|angry|complaint|frustrated|bad service|terrible|worst)\b/i.test(
      text
    ) || /మనిషి|మాట్లాడాలి|ఇన్సాన్|इंसान|बात कराओ|मैनेजर/.test(text);

  if (wantsHuman) {
    const reply =
      lang === 'te'
        ? `తప్పకుండా, నేను మీ కాల్‌ను ${transferNumber} కు ట్రాన్స్‌ఫర్ చేస్తున్నాను. అది కనెక్ట్ కాకపోతే, మా టీమ్ మీకు తప్పకుండా కాల్‌బ్యాక్ చేస్తుంది.`
        : lang === 'hi'
          ? `बिल्कुल, मैं आपकी कॉल ${transferNumber} पर ट्रांसफर कर रही हूँ। अगर कॉल कनेक्ट न हो, तो हमारी टीम आपको कॉलबैक करेगी।`
          : `Of course, I'm transferring you to ${transferNumber} now. If the transfer doesn't go through, our team will call you back shortly.`;
    return {
      reply,
      language: lang,
      leadUpdates,
      state: { ...state, language: lang, awaitingField },
      transfer: true,
      shouldEnd: false,
      provider: 'built-in',
    };
  }

  // If we were waiting for final confirmation
  if (state.awaitingConfirmation) {
    if (/\b(yes|yeah|yep|correct|right|ok|okay|sure|confirm|all good|సరి|అవును|हां|सही|ठीक)\b/i.test(lower)) {
      return {
        reply: getClosing(lang),
        language: lang,
        leadUpdates,
        state: { ...state, language: lang, awaitingConfirmation: false, awaitingField: null },
        transfer: false,
        shouldEnd: true,
        provider: 'built-in',
      };
    }
    return {
      reply:
        lang === 'te'
          ? 'సరే, ఏ వివరాలను మార్చాలో చెప్పగలరా?'
          : lang === 'hi'
            ? 'ठीक है, कृपया बताएं कि कौन सी जानकारी बदलनी है?'
            : 'No problem, which detail should I correct?',
      language: lang,
      leadUpdates,
      state: { ...state, language: lang, awaitingConfirmation: false },
      transfer: false,
      shouldEnd: false,
      provider: 'built-in',
    };
  }

  let acknowledgement = '';

  // Extract structured fields
  const phone = extractPhone(text);
  if (phone && !updatedLead.phone) {
    updatedLead.phone = phone;
    leadUpdates.phone = phone;
    acknowledgement =
      lang === 'te'
        ? `మీ నంబర్ ${formatPhoneReadback(phone)} అని నోట్ చేశాను.`
        : lang === 'hi'
          ? `मैंने आपका नंबर ${formatPhoneReadback(phone)} नोट किया है।`
          : `Got it, I have your number as ${formatPhoneReadback(phone)}.`;
  }

  const email = extractEmail(text);
  if (email && !updatedLead.email) {
    updatedLead.email = email;
    leadUpdates.email = email;
    acknowledgement = `Noted, that's ${spellEmail(email)}.`;
  } else if (awaitingField === 'email' && /\b(skip|no|none|don'?t have|later|no email|వద్దు|నహి|नहीं|स्किप)\b/i.test(lower)) {
    updatedLead.emailSkipped = true;
  }

  const service = extractService(text);
  if (service && !updatedLead.service) {
    updatedLead.service = service;
    leadUpdates.service = service;
  }

  const name = extractName(text, awaitingField);
  if (name && !updatedLead.name) {
    updatedLead.name = name;
    leadUpdates.name = name;
  }

  if (awaitingField === 'business' && !updatedLead.business && !phone && !email && text.length >= 2) {
    const isJustQuestion = /\?|\b(price|cost|offer|discount|payment|support)\b/i.test(lower);
    if (!isJustQuestion) {
      updatedLead.business = text;
      leadUpdates.business = text;
    }
  }

  if (awaitingField === 'requirement' && !updatedLead.requirement && !phone && !email && text.length >= 3) {
    const isJustQuestion = /\b(price|cost|offer|discount|payment|milestone|source code)\b/i.test(lower) && text.includes('?');
    if (!isJustQuestion) {
      updatedLead.requirement = text;
      leadUpdates.requirement = text;
    }
  }

  const budgetTimeline = extractBudgetTimeline(text, awaitingField);
  if (budgetTimeline && !updatedLead.budgetTimeline && awaitingField === 'budgetTimeline') {
    updatedLead.budgetTimeline = budgetTimeline;
    leadUpdates.budgetTimeline = budgetTimeline;
  }

  const preferredTime = extractPreferredTime(text, awaitingField);
  if (preferredTime && !updatedLead.preferredTime && (awaitingField === 'preferredTime' || (updatedLead.phone && !updatedLead.preferredTime))) {
    const isJustQuestion = /\b(price|cost|offer|discount|payment)\b/i.test(lower);
    if (!isJustQuestion) {
      updatedLead.preferredTime = preferredTime;
      leadUpdates.preferredTime = preferredTime;
    }
  }

  // Answer FAQ if the caller asked a question
  const faqAnswer = handleFaq(text, lang);

  // Determine next missing field
  const nextField = getNextMissingField(updatedLead);

  if (!nextField) {
    const confirmText = buildConfirmation(updatedLead, lang);
    const replyParts = [acknowledgement, faqAnswer, confirmText].filter(Boolean);
    return {
      reply: replyParts.join(' '),
      language: lang,
      leadUpdates,
      state: { ...state, language: lang, awaitingField: null, awaitingConfirmation: true },
      transfer: false,
      shouldEnd: false,
      provider: 'built-in',
    };
  }

  const nextQuestion = QUESTIONS[lang][nextField] || QUESTIONS.en[nextField];
  const prefix = faqAnswer || acknowledgement;
  const reply = prefix ? `${prefix} ${nextQuestion}` : nextQuestion;

  return {
    reply,
    language: lang,
    leadUpdates,
    state: { ...state, language: lang, awaitingField: nextField, awaitingConfirmation: false },
    transfer: false,
    shouldEnd: false,
    provider: 'built-in',
  };
}

module.exports = { generateFallbackReply };
