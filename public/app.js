const LEAD_SCHEMA = [
  { key: 'name', label: '1. Name', placeholder: 'Caller name' },
  { key: 'business', label: '2. Business Name & Type', placeholder: 'e.g. Sri Sai Traders (Retail)' },
  { key: 'phone', label: '3. Phone / WhatsApp', placeholder: '+91 ...' },
  { key: 'email', label: '4. Email (optional)', placeholder: 'name@company.com' },
  { key: 'service', label: '5. Service Needed', placeholder: 'Website, E-commerce, AI...' },
  { key: 'requirement', label: '6. Requirement in Brief', placeholder: 'Short project summary' },
  { key: 'budgetTimeline', label: '7. Budget & Timeline', placeholder: 'e.g. ₹25k, 3 weeks' },
  { key: 'preferredTime', label: '8. Preferred Call Time', placeholder: 'e.g. Tomorrow 4 PM' },
];

let config = {
  greeting:
    "Hello, thank you for calling SLRJ Digital. I'm Priya, an AI assistant. I'll note your details so our team can help. What are you looking to build?",
  transferNumber: '+91 84669 74408',
  aiMode: 'built-in',
};

let callActive = false;
let callTimerId = null;
let callSeconds = 0;
let history = [];
let lead = {};
let conversationState = { language: 'en', awaitingField: 'service' };
let ttsEnabled = true;
let micListening = false;
let recognition = null;
let currentLeadId = null;
let currentAudio = null;

const el = (id) => document.getElementById(id);

function showToast(message) {
  const t = el('toast');
  t.textContent = message;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2600);
}

function formatTime(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function nowLabel() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function setStatus(text, mode = '') {
  el('callStatus').textContent = text;
  const wrap = el('avatarWrap');
  wrap.classList.remove('speaking', 'listening');
  if (mode) wrap.classList.add(mode);
}

function renderLeadFields() {
  const container = el('leadFields');
  container.innerHTML = '';
  let filledCount = 0;

  for (const field of LEAD_SCHEMA) {
    const val = lead[field.key] || '';
    if (val.trim()) filledCount++;

    const div = document.createElement('div');
    div.className = `lead-field ${val.trim() ? 'filled' : ''}`;
    div.innerHTML = `
      <label>
        <span>${field.label}</span>
        <span>${val.trim() ? 'Captured' : 'Pending'}</span>
      </label>
      <input type="text" data-key="${field.key}" value="${val.replace(/"/g, '&quot;')}" placeholder="${field.placeholder}" />
    `;
    div.querySelector('input').addEventListener('input', (e) => {
      lead[field.key] = e.target.value;
      updateProgress();
    });
    container.appendChild(div);
  }

  updateProgress();
}

function updateProgress() {
  const count = LEAD_SCHEMA.filter((f) => (lead[f.key] || '').trim()).length;
  el('progressLabel').textContent = `${count} / ${LEAD_SCHEMA.length} fields`;
  el('progressFill').style.width = `${Math.round((count / LEAD_SCHEMA.length) * 100)}%`;
}

function appendMessage(role, text) {
  const box = el('transcript');
  const empty = box.querySelector('.empty-state');
  if (empty) empty.remove();

  const div = document.createElement('div');
  div.className = `msg msg-${role}`;
  if (role === 'system') {
    div.textContent = text;
  } else {
    const speaker = role === 'assistant' ? 'Priya' : 'Caller';
    div.innerHTML = `
      <div class="msg-meta"><span>${speaker}</span><span>${nowLabel()}</span></div>
      <div>${text.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>
    `;
  }
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function stopSpeaking() {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
}

function splitForTts(text, maxLen = 180) {
  const sentences = String(text || '').match(/[^.!?।]+[.!?।]*/g) || [String(text || '')];
  const chunks = [];
  let buf = '';
  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if ((buf + ' ' + trimmed).trim().length <= maxLen) {
      buf = (buf + ' ' + trimmed).trim();
    } else {
      if (buf) chunks.push(buf);
      if (trimmed.length <= maxLen) {
        buf = trimmed;
      } else {
        for (let i = 0; i < trimmed.length; i += maxLen) {
          chunks.push(trimmed.slice(i, i + maxLen));
        }
        buf = '';
      }
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

function playServerTts(text, lang = 'en') {
  const chunks = splitForTts(text, 180);
  if (!chunks.length) return;
  let idx = 0;

  setStatus('Priya is speaking...', 'speaking');

  const playNext = () => {
    if (!ttsEnabled || idx >= chunks.length) {
      currentAudio = null;
      if (callActive) {
        setStatus(micListening ? 'Listening...' : 'On call', micListening ? 'listening' : '');
      }
      return;
    }
    const url = `/api/tts?lang=${encodeURIComponent(lang)}&text=${encodeURIComponent(chunks[idx++])}`;
    const audio = new Audio(url);
    currentAudio = audio;
    audio.onended = playNext;
    audio.onerror = () => {
      currentAudio = null;
      if (callActive) setStatus('On call');
      showToast('Could not play Telugu/Hindi audio right now.');
    };
    audio.play().catch(() => {
      currentAudio = null;
      if (callActive) setStatus('On call');
    });
  };

  playNext();
}

function speakText(text, lang = 'en') {
  if (!ttsEnabled) return;
  stopSpeaking();

  const targetLocale = lang === 'te' ? 'te-IN' : lang === 'hi' ? 'hi-IN' : 'en-IN';

  if ('speechSynthesis' in window) {
    const voices = window.speechSynthesis.getVoices() || [];
    const exactVoice = voices.find((v) => v.lang.toLowerCase().startsWith(lang === 'te' ? 'te' : lang === 'hi' ? 'hi' : 'en-in'));

    // Use server TTS automatically when browser lacks Telugu/Hindi voice
    if ((lang === 'te' || lang === 'hi') && !exactVoice) {
      playServerTts(text, lang);
      return;
    }

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = targetLocale;
    if (exactVoice) utter.voice = exactVoice;
    utter.rate = 1.0;

    utter.onstart = () => setStatus('Priya is speaking...', 'speaking');
    utter.onend = () => {
      if (callActive) {
        setStatus(micListening ? 'Listening...' : 'On call', micListening ? 'listening' : '');
      }
    };
    utter.onerror = () => playServerTts(text, lang);
    window.speechSynthesis.speak(utter);
    return;
  }

  playServerTts(text, lang);
}

function initSpeechRecognition() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) return null;

  const rec = new SpeechRec();
  rec.continuous = false;
  rec.interimResults = false;

  rec.onstart = () => {
    micListening = true;
    el('micBtn').textContent = 'Listening...';
    setStatus('Listening to caller...', 'listening');
  };

  rec.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || '';
    if (transcript.trim()) {
      sendMessage(transcript.trim());
    }
  };

  rec.onerror = () => {
    micListening = false;
    el('micBtn').textContent = 'Mic Off';
    if (callActive) setStatus('On call');
  };

  rec.onend = () => {
    micListening = false;
    el('micBtn').textContent = 'Mic Off';
    if (callActive && !window.speechSynthesis.speaking) {
      setStatus('On call');
    }
  };

  return rec;
}

function toggleMic() {
  if (!callActive) return;
  if (!recognition) {
    recognition = initSpeechRecognition();
  }
  if (!recognition) {
    showToast('Speech recognition is not supported in this browser. Use text input.');
    return;
  }

  if (micListening) {
    recognition.stop();
  } else {
    const selectedLang = el('languageSelect').value;
    const langCode = selectedLang !== 'auto' ? selectedLang : conversationState.language || 'en';
    recognition.lang = langCode === 'te' ? 'te-IN' : langCode === 'hi' ? 'hi-IN' : 'en-IN';
    stopSpeaking();
    stopSpeaking();
    recognition.start();
  }
}

function startCall() {
  if (callActive) return;
  callActive = true;
  currentLeadId = null;
  history = [];
  lead = {};
  conversationState = { language: el('languageSelect').value === 'auto' ? 'en' : el('languageSelect').value, awaitingField: 'service' };
  callSeconds = 0;

  el('transcript').innerHTML = '';
  renderLeadFields();

  el('startCallBtn').disabled = true;
  el('endCallBtn').disabled = false;
  el('micBtn').disabled = false;
  el('transferBtn').disabled = false;
  el('messageInput').disabled = false;
  el('sendBtn').disabled = false;
  el('messageInput').placeholder = 'Type what the caller says...';

  el('callTimer').textContent = '00:00';
  callTimerId = setInterval(() => {
    callSeconds++;
    el('callTimer').textContent = formatTime(callSeconds);
  }, 1000);

  setStatus('On call');
  appendMessage('assistant', config.greeting);
  history.push({ role: 'assistant', text: config.greeting });
  speakText(config.greeting, 'en');
  el('messageInput').focus();
}

async function endCall(statusLabel = 'Completed') {
  if (!callActive) return;
  callActive = false;
  clearInterval(callTimerId);
  callTimerId = null;
  stopSpeaking();
  if (recognition && micListening) recognition.stop();

  el('startCallBtn').disabled = false;
  el('endCallBtn').disabled = true;
  el('micBtn').disabled = true;
  el('transferBtn').disabled = true;
  el('messageInput').disabled = true;
  el('sendBtn').disabled = true;
  el('micBtn').textContent = 'Mic Off';
  setStatus(`Call ended (${statusLabel})`);
  appendMessage('system', `Call ended — ${statusLabel}.`);

  // Auto-save if any lead detail was captured
  const hasLeadData = LEAD_SCHEMA.some((f) => (lead[f.key] || '').trim());
  if (hasLeadData) {
    await saveLead(statusLabel);
  }
}

async function sendMessage(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return;

  if (!callActive) {
    startCall();
  }

  appendMessage('user', text);
  el('messageInput').value = '';
  setStatus('Priya is thinking...');

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: text,
        history,
        lead,
        state: conversationState,
        forcedLang: el('languageSelect').value,
      }),
    });
    const data = await res.json();

    history.push({ role: 'user', text });
    history.push({ role: 'assistant', text: data.reply });

    lead = data.lead || lead;
    conversationState = data.state || conversationState;
    renderLeadFields();

    appendMessage('assistant', data.reply);
    speakText(data.reply, data.language || 'en');

    if (data.transfer) {
      appendMessage('system', `Transferring call to ${config.transferNumber}... (Callback promised if unanswered)`);
      await saveLead('Transfer Requested');
    } else if (data.shouldEnd) {
      setTimeout(() => endCall('Confirmed & Closed'), 600);
    } else {
      setStatus('On call');
    }
  } catch (err) {
    appendMessage('system', 'Connection error. Please try again.');
    setStatus('Error');
  }
}

async function saveLead(status = 'Captured') {
  try {
    const res = await fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: currentLeadId || undefined,
        status,
        language: conversationState.language || 'en',
        ...lead,
        transcript: history,
      }),
    });
    const data = await res.json();
    currentLeadId = data.lead.id;
    showToast('Lead saved successfully.');
    loadSavedLeads();
  } catch {
    showToast('Failed to save lead.');
  }
}

async function loadSavedLeads() {
  try {
    const res = await fetch('/api/leads');
    const data = await res.json();
    const list = el('savedLeadsList');
    const leads = data.leads || [];
    el('leadCount').textContent = leads.length;

    if (leads.length === 0) {
      list.innerHTML = '<div class="empty-state">No saved leads yet. Complete a call or click Save Lead Now.</div>';
      return;
    }

    list.innerHTML = leads
      .map(
        (l) => `
        <div class="lead-card">
          <div class="lead-card-header">
            <strong>${l.name || 'Unnamed Caller'} ${l.business ? `• ${l.business}` : ''}</strong>
            <span class="badge badge-subtle">${l.status || 'New'}</span>
          </div>
          <p><strong>Service:</strong> ${l.service || '—'} | <strong>Phone:</strong> ${l.phone || '—'}</p>
          <p><strong>Email:</strong> ${l.email || '—'} | <strong>Call time:</strong> ${l.preferredTime || '—'}</p>
          <p><strong>Budget/Timeline:</strong> ${l.budgetTimeline || '—'}</p>
          ${l.requirement ? `<p><strong>Req:</strong> ${l.requirement}</p>` : ''}
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;">
            <span class="muted">${new Date(l.createdAt).toLocaleString()}</span>
            <button class="btn btn-danger btn-sm" data-del="${l.id}">Delete</button>
          </div>
        </div>`
      )
      .join('');

    list.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await fetch(`/api/leads/${encodeURIComponent(btn.dataset.del)}`, { method: 'DELETE' });
        loadSavedLeads();
        showToast('Lead deleted.');
      });
    });
  } catch {
    el('savedLeadsList').innerHTML = '<div class="empty-state">Could not load leads.</div>';
  }
}

async function refreshLiveCalls() {
  try {
    const res = await fetch('/api/calls/live');
    const data = await res.json();
    const count = (data.active || []).length;
    const badge = el('liveCallsBadge');
    if (badge) {
      badge.textContent = count > 0 ? `Live Incoming: ${count}` : 'Live Calls: 0';
      badge.style.borderColor = count > 0 ? '#10b981' : '';
      badge.style.color = count > 0 ? '#6ee7b7' : '';
    }
  } catch {
    // ignore transient poll error
  }
}

function connectLiveDashboard() {
  if (!('EventSource' in window)) return;
  const es = new EventSource('/api/events');
  es.addEventListener('leads_updated', () => {
    loadSavedLeads();
  });
  es.addEventListener('call_started', (e) => {
    const data = JSON.parse(e.data || '{}');
    showToast(`Incoming call answered from ${data.from || 'caller'}`);
    refreshLiveCalls();
    loadSavedLeads();
  });
  es.addEventListener('call_ended', () => {
    refreshLiveCalls();
    loadSavedLeads();
  });
}

async function init() {
  renderLeadFields();
  el('twilioUrl').textContent = `${window.location.origin}/twilio/voice`;

  try {
    const res = await fetch('/api/config');
    config = await res.json();
    el('engineBadge').textContent =
      config.aiMode === 'gemini'
        ? `AI: Gemini (${config.geminiModel})`
        : 'AI: Built-in Multilingual Engine';
    el('transferDisplay').textContent = config.transferNumber;
  } catch {
    el('engineBadge').textContent = 'AI: Offline';
  }

  loadSavedLeads();
  refreshLiveCalls();
  connectLiveDashboard();
}

// Event bindings
el('startCallBtn').addEventListener('click', startCall);
el('endCallBtn').addEventListener('click', () => endCall('Ended by user'));
el('micBtn').addEventListener('click', toggleMic);
el('ttsBtn').addEventListener('click', () => {
  ttsEnabled = !ttsEnabled;
  el('ttsBtn').textContent = ttsEnabled ? 'Voice: On' : 'Voice: Off';
  if (!ttsEnabled) stopSpeaking();
});
el('transferBtn').addEventListener('click', () => sendMessage('I want to speak to a human please.'));
el('chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  sendMessage(el('messageInput').value);
});
el('saveLeadBtn').addEventListener('click', () => saveLead('Saved Manually'));
el('copyLeadBtn').addEventListener('click', () => {
  const summary = LEAD_SCHEMA.map((f) => `${f.label}: ${lead[f.key] || '-'}`).join('\n');
  navigator.clipboard.writeText(summary);
  showToast('Lead summary copied to clipboard.');
});
el('resetCallBtn').addEventListener('click', () => {
  if (callActive) endCall('Reset');
  lead = {};
  history = [];
  currentLeadId = null;
  renderLeadFields();
  el('transcript').innerHTML =
    '<div class="empty-state">Click <strong>Start Call</strong> to speak with Priya using your microphone or text chat.</div>';
  setStatus('Ready to start call');
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => sendMessage(chip.dataset.msg));
});

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    tab.classList.add('active');
    el(`tab-${tab.dataset.tab}`).classList.add('active');
  });
});

init();
