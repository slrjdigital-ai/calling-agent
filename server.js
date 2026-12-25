const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { BUSINESS_INFO, buildSystemPrompt } = require('./prompt');
const { generateFallbackReply } = require('./fallbackEngine');

// Minimal .env loader (zero external dependencies)
function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnv();

const PORT = Number(process.env.PORT || 3030);
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const TRANSFER_NUMBER = process.env.TRANSFER_NUMBER || BUSINESS_INFO.phone;

const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const LEADS_FILE = path.join(DATA_DIR, 'leads.json');

// In-memory Twilio call sessions keyed by CallSid
const twilioSessions = new Map();

// Connected dashboard SSE clients for instant live updates
const sseClients = new Set();

function broadcastEvent(event, payload) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

function upsertLeadRecord(record) {
  const leads = readLeads();
  const existingIdx = leads.findIndex((l) => l.id === record.id);
  if (existingIdx >= 0) {
    leads[existingIdx] = { ...leads[existingIdx], ...record };
  } else {
    leads.unshift(record);
  }
  writeLeads(leads);
  broadcastEvent('leads_updated', { total: leads.length, lead: record });
  return leads;
}

function ensureLeadsFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(LEADS_FILE)) {
    fs.writeFileSync(LEADS_FILE, '[]', 'utf8');
  }
}

function readLeads() {
  ensureLeadsFile();
  try {
    return JSON.parse(fs.readFileSync(LEADS_FILE, 'utf8'));
  } catch {
    return [];
  }
}

function writeLeads(leads) {
  ensureLeadsFile();
  fs.writeFileSync(LEADS_FILE, JSON.stringify(leads, null, 2), 'utf8');
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function sendXml(res, xml) {
  res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
  res.end(xml);
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2 * 1024 * 1024) {
        req.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

async function callGemini({ history, message, lead, forcedLang }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    GEMINI_MODEL
  )}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

  const systemText =
    buildSystemPrompt(TRANSFER_NUMBER) +
    `\n\nCurrent captured lead state: ${JSON.stringify(lead)}` +
    (forcedLang && forcedLang !== 'auto'
      ? `\nCaller selected language: ${forcedLang === 'te' ? 'Telugu' : forcedLang === 'hi' ? 'Hindi' : 'English'}.`
      : '');

  const contents = [];
  for (const turn of (history || []).slice(-16)) {
    contents.push({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(turn.text || '') }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: String(message || '') }] });

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemText }] },
      contents,
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 300,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API error ${response.status}: ${errText}`);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const parsed = JSON.parse(rawText);

  return {
    reply: parsed.reply || BUSINESS_INFO.closing,
    language: parsed.language || 'en',
    transfer: Boolean(parsed.transfer),
    shouldEnd: Boolean(parsed.shouldEnd),
    leadUpdates: parsed.leadUpdates && typeof parsed.leadUpdates === 'object' ? parsed.leadUpdates : {},
    provider: 'gemini',
  };
}

function mergeLead(lead, updates) {
  const next = { ...lead };
  const allowed = [
    'name',
    'business',
    'phone',
    'email',
    'service',
    'requirement',
    'budgetTimeline',
    'preferredTime',
  ];
  for (const key of allowed) {
    const val = updates && updates[key];
    if (typeof val === 'string' && val.trim()) {
      next[key] = val.trim();
    }
  }
  return next;
}

async function processTurn({ message, history = [], lead = {}, state = {}, forcedLang = 'auto' }) {
  if (GEMINI_API_KEY) {
    try {
      const result = await callGemini({ history, message, lead, forcedLang });
      const updatedLead = mergeLead(lead, result.leadUpdates);
      return {
        reply: result.reply,
        language: result.language,
        lead: updatedLead,
        state: { ...state, language: result.language },
        transfer: result.transfer,
        shouldEnd: result.shouldEnd,
        provider: 'gemini',
      };
    } catch (err) {
      console.error('Gemini fallback triggered:', err.message);
    }
  }

  const result = generateFallbackReply({
    message,
    lead,
    state,
    transferNumber: TRANSFER_NUMBER,
    forcedLang,
  });
  const updatedLead = mergeLead(lead, result.leadUpdates);
  return {
    reply: result.reply,
    language: result.language,
    lead: updatedLead,
    state: result.state,
    transfer: result.transfer,
    shouldEnd: result.shouldEnd,
    provider: result.provider,
  };
}

function toCsvValue(val) {
  const str = String(val || '').replace(/\r?\n/g, ' ');
  return `"${str.replace(/"/g, '""')}"`;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  try {
    // CORS preflight
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }

    // TTS proxy endpoint (ensures Telugu / Hindi / Indian English voice always plays)
    if (req.method === 'GET' && pathname === '/api/tts') {
      const text = (parsedUrl.searchParams.get('text') || '').trim().slice(0, 500);
      const langParam = (parsedUrl.searchParams.get('lang') || 'en').toLowerCase();
      const tl = langParam === 'te' ? 'te' : langParam === 'hi' ? 'hi' : 'en-IN';
      if (!text) {
        return sendJson(res, 400, { error: 'Missing text parameter' });
      }
      const ttsUrl = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(
        tl
      )}&q=${encodeURIComponent(text)}`;
      const ttsRes = await fetch(ttsUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      if (!ttsRes.ok) {
        return sendJson(res, 502, { error: 'TTS provider unavailable' });
      }
      const audioBuf = Buffer.from(await ttsRes.arrayBuffer());
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': audioBuf.length,
        'Cache-Control': 'no-cache',
      });
      return res.end(audioBuf);
    }

    // Config endpoint
    if (req.method === 'GET' && pathname === '/api/config') {
      return sendJson(res, 200, {
        agency: BUSINESS_INFO.agency,
        assistantName: BUSINESS_INFO.assistantName,
        greeting: BUSINESS_INFO.greeting,
        closing: BUSINESS_INFO.closing,
        transferNumber: TRANSFER_NUMBER,
        aiMode: GEMINI_API_KEY ? 'gemini' : 'built-in',
        geminiModel: GEMINI_API_KEY ? GEMINI_MODEL : null,
        business: BUSINESS_INFO,
      });
    }

    // Chat turn endpoint
    if (req.method === 'POST' && pathname === '/api/chat') {
      const raw = await readBody(req);
      const payload = JSON.parse(raw || '{}');
      const result = await processTurn(payload);
      return sendJson(res, 200, result);
    }

    // List leads
    if (req.method === 'GET' && pathname === '/api/leads') {
      return sendJson(res, 200, { leads: readLeads() });
    }

    // Export leads CSV
    if (req.method === 'GET' && pathname === '/api/leads/export') {
      const leads = readLeads();
      const headers = [
        'ID',
        'Created At',
        'Status',
        'Language',
        'Name',
        'Business',
        'Phone',
        'Email',
        'Service',
        'Requirement',
        'Budget & Timeline',
        'Preferred Call Time',
      ];
      const rows = leads.map((l) =>
        [
          l.id,
          l.createdAt,
          l.status,
          l.language,
          l.name,
          l.business,
          l.phone,
          l.email,
          l.service,
          l.requirement,
          l.budgetTimeline,
          l.preferredTime,
        ]
          .map(toCsvValue)
          .join(',')
      );
      const csv = [headers.join(','), ...rows].join('\n');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="slrj-digital-leads.csv"',
      });
      return res.end(csv);
    }

    // Real-time dashboard event stream (SSE)
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // Active incoming calls
    if (req.method === 'GET' && pathname === '/api/calls/live') {
      const active = Array.from(twilioSessions.entries()).map(([callSid, s]) => ({
        callSid,
        from: s.from || 'Unknown',
        startedAt: s.startedAt,
        language: s.state?.language || 'en',
        turns: s.history.length,
        lead: s.lead,
      }));
      return sendJson(res, 200, { active });
    }

    // Save lead
    if (req.method === 'POST' && pathname === '/api/leads') {
      const raw = await readBody(req);
      const payload = JSON.parse(raw || '{}');
      const record = {
        id: payload.id || crypto.randomUUID().slice(0, 8),
        createdAt: payload.createdAt || new Date().toISOString(),
        source: payload.source || 'web',
        status: payload.status || 'New',
        language: payload.language || 'en',
        name: payload.name || '',
        business: payload.business || '',
        phone: payload.phone || '',
        email: payload.email || '',
        service: payload.service || '',
        requirement: payload.requirement || '',
        budgetTimeline: payload.budgetTimeline || '',
        preferredTime: payload.preferredTime || '',
        transcript: Array.isArray(payload.transcript) ? payload.transcript : [],
      };
      const leads = upsertLeadRecord(record);
      return sendJson(res, 200, { lead: record, total: leads.length });
    }

    // Delete lead
    if (req.method === 'DELETE' && pathname.startsWith('/api/leads/')) {
      const id = decodeURIComponent(pathname.replace('/api/leads/', ''));
      const leads = readLeads();
      const next = leads.filter((l) => l.id !== id);
      writeLeads(next);
      broadcastEvent('leads_updated', { total: next.length });
      return sendJson(res, 200, { deleted: leads.length !== next.length, total: next.length });
    }

    // Twilio Voice Webhook: Incoming call
    if (req.method === 'POST' && pathname === '/twilio/voice') {
      const raw = await readBody(req);
      const params = new URLSearchParams(raw);
      const callSid = params.get('CallSid') || crypto.randomUUID();
      const from = params.get('From') || '';
      const startedAt = new Date().toISOString();
      const session = {
        id: callSid.slice(-8),
        from,
        startedAt,
        history: [{ role: 'assistant', text: BUSINESS_INFO.greeting }],
        lead: from ? { phone: from } : {},
        state: { language: 'en', awaitingField: 'service' },
      };
      twilioSessions.set(callSid, session);

      // Immediately log incoming call to the connected dashboard
      upsertLeadRecord({
        id: session.id,
        createdAt: startedAt,
        source: 'twilio',
        status: 'In Progress (Incoming Call)',
        language: 'en',
        phone: from,
        transcript: session.history,
      });
      broadcastEvent('call_started', { callSid, from, startedAt });

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="speech" language="en-IN" speechTimeout="auto" action="/twilio/gather" method="POST">
    <Say voice="alice" language="en-IN">${escapeXml(BUSINESS_INFO.greeting)}</Say>
  </Gather>
  <Say voice="alice" language="en-IN">We didn't catch that. ${escapeXml(BUSINESS_INFO.closing)}</Say>
</Response>`;
      return sendXml(res, xml);
    }

    // Twilio Gather Webhook: Caller speech turn
    if (req.method === 'POST' && pathname === '/twilio/gather') {
      const raw = await readBody(req);
      const params = new URLSearchParams(raw);
      const callSid = params.get('CallSid') || 'unknown';
      const from = params.get('From') || '';
      const speech = params.get('SpeechResult') || '';

      const session = twilioSessions.get(callSid) || {
        id: callSid.slice(-8),
        from,
        startedAt: new Date().toISOString(),
        history: [],
        lead: from ? { phone: from } : {},
        state: { language: 'en' },
      };

      const result = await processTurn({
        message: speech,
        history: session.history,
        lead: session.lead,
        state: session.state,
      });

      session.history.push({ role: 'user', text: speech });
      session.history.push({ role: 'assistant', text: result.reply });
      session.lead = result.lead;
      session.state = result.state;
      twilioSessions.set(callSid, session);

      const status = result.transfer
        ? 'Transfer Requested (Twilio)'
        : result.shouldEnd
          ? 'Call Completed (Twilio)'
          : 'In Progress (Incoming Call)';

      // Live-sync captured data to connected dashboard on every turn
      upsertLeadRecord({
        id: session.id,
        createdAt: session.startedAt,
        source: 'twilio',
        status,
        language: result.language,
        ...result.lead,
        transcript: session.history,
      });

      if (result.transfer) {
        twilioSessions.delete(callSid);
        broadcastEvent('call_ended', { callSid, status });
        const cleanNumber = TRANSFER_NUMBER.replace(/[^\d+]/g, '');
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice" language="en-IN">${escapeXml(result.reply)}</Say>
  <Dial>${escapeXml(cleanNumber)}</Dial>
  <Say voice="alice" language="en-IN">Sorry, the transfer did not connect. Our team will call you back soon. ${escapeXml(BUSINESS_INFO.closing)}</Say>
</Response>`;
        return sendXml(res, xml);
      }

      if (result.shouldEnd) {
        twilioSessions.delete(callSid);
        broadcastEvent('call_ended', { callSid, status });
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice" language="en-IN">${escapeXml(result.reply)}</Say>
  <Hangup/>
</Response>`;
        return sendXml(res, xml);
      }

      const sayLang =
        result.language === 'hi' ? 'hi-IN' : result.language === 'te' ? 'te-IN' : 'en-IN';
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="speech" language="${sayLang}" speechTimeout="auto" action="/twilio/gather" method="POST">
    <Say voice="alice" language="${sayLang}">${escapeXml(result.reply)}</Say>
  </Gather>
  <Redirect>/twilio/gather</Redirect>
</Response>`;
      return sendXml(res, xml);
    }

    // Static files
    const safePath = pathname === '/' ? '/index.html' : pathname;
    const filePath = path.join(PUBLIC_DIR, path.normalize(safePath).replace(/^(\.\.[/\\])+/, ''));
    if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return fs.createReadStream(filePath).pipe(res);
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: 'Internal server error' });
  }
});

ensureLeadsFile();

server.listen(PORT, () => {
  console.log(`\n  SLRJ Digital — Priya AI Phone Assistant`);
  console.log(`  Local URL : http://localhost:${PORT}`);
  console.log(`  AI Engine : ${GEMINI_API_KEY ? `Gemini (${GEMINI_MODEL})` : 'Built-in multilingual engine (no API key needed)'}`);
  console.log(`  Transfer  : ${TRANSFER_NUMBER}`);
  console.log(`  Twilio    : POST /twilio/voice  |  POST /twilio/gather\n`);
});
