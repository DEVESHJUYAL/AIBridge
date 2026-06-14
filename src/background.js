/**
 * background.js (Service Worker – Manifest V3)
 *
 * Manages:
 *  - Storage of ContextPackets
 *  - Cross-tab communication (extract / inject)
 *  - Groq AI summarization
 *  - Settings (API key, model)
 */

const STORAGE_KEY  = 'aibridge_v2_context';
const SETTINGS_KEY = 'aibridge_v2_settings';

// ── Storage helpers ──────────────────────────────────────────────────────────

async function saveContext(data) {
  await chrome.storage.local.set({ [STORAGE_KEY]: data });
}

async function loadContext() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return result[STORAGE_KEY] || null;
}

async function clearContext() {
  await chrome.storage.local.remove(STORAGE_KEY);
}

async function saveSettings(settings) {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

async function loadSettings() {
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  return result[SETTINGS_KEY] || { apiKey: '', model: 'llama-3.3-70b-versatile' };
}

// ── Groq summarization ───────────────────────────────────────────────────────

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

async function summarizeWithGroq({ messages, sourceAI, apiKey, model }) {
  if (!apiKey) {
    throw new Error('No Groq API key set. Add your key in ⚙ Settings.');
  }

  const transcript = messages
    .map((m) => `${m.role === 'user' ? 'Human' : 'Assistant'}: ${m.content}`)
    .join('\n\n');

  const systemPrompt =
    'You write a structured handoff briefing from an AI chat conversation, for a different AI assistant ' +
    'that will continue the work. The reader has NO access to the original conversation, ' +
    'so be concrete and complete. Use exactly this structure:\n\n' +
    '## Goal\nOne or two sentences on what the user is trying to achieve.\n\n' +
    '## Done so far\nBullet list of completed work — name actual files, functions, configs, decisions. ' +
    'Be specific, not vague.\n\n' +
    '## Current state\nWhat works now, what was last verified or tested.\n\n' +
    '## Still to do\nOutstanding items, planned work, known bugs.\n\n' +
    '## Key technical details\nFile paths, variable names, API endpoints, library versions, ' +
    'constraints, naming conventions. Omit if not applicable.\n\n' +
    '## Most recent exchange\nLast 1–2 messages close to verbatim.\n\n' +
    'Dense and specific over narrative. Bullets over prose. Under 1800 words. Output only the briefing.';

  const body = {
    model: model || 'llama-3.3-70b-versatile',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `Conversation from ${sourceAI || 'another AI'}:\n\n${transcript}` },
    ],
    temperature: 0.2,
  };

  const res = await fetch(GROQ_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    let detail = '';
    try { const errJson = await res.json(); detail = errJson?.error?.message || ''; } catch {}
    if (res.status === 401) throw new Error('Groq rejected the API key (401). Check your key in Settings.');
    if (res.status === 429) throw new Error('Groq rate limit reached. Try again shortly, or switch to a smaller model.');
    throw new Error(`Groq API error (${res.status}): ${detail || res.statusText}`);
  }

  const data = await res.json();
  const summary = data?.choices?.[0]?.message?.content?.trim();
  if (!summary) throw new Error('Groq returned an empty response.');
  return summary;
}

// ── Context Packet builder (background side) ─────────────────────────────────

function buildContextPacket(messages, meta = {}) {
  const firstUser = messages.find((m) => m.role === 'user');

  function firstSentences(text, n) {
    const sentences = text.match(/[^.!?]+[.!?]+|\S+$/g) || [text];
    return sentences.slice(0, n).join(' ').trim();
  }

  function extractCodeBlocks(text) {
    const blocks = [];
    text.replace(/```(\w+)?\n([\s\S]*?)```/g, (_match, lang, code) => {
      blocks.push({ lang: lang || 'plain', code: code.trim() });
    });
    return blocks;
  }

  const allCode = messages.flatMap((m) => extractCodeBlocks(m.content));

  const openQuestions = messages
    .filter((m) => m.role === 'user')
    .flatMap((m) => (m.content.match(/[^.!?]+[?]+/g) || []).map((s) => s.trim()))
    .filter((q) => q.length > 10 && q.length < 300)
    .slice(-5);

  const DECISION_PATTERNS = /\b(will|decided|chose|use|using|switched|added|removed|fixed|set|configured)\b/i;
  const decisions = messages
    .filter((m) => m.role === 'assistant')
    .flatMap((m) => (m.content.match(/[^.!?\n]+[.!?]/g) || []).filter((s) => DECISION_PATTERNS.test(s) && s.length < 200))
    .slice(-8);

  return {
    version: 2,
    schema: 'aibridge-context',
    meta: {
      sourceAI: meta.sourceAI || 'Unknown AI',
      sourceUrl: meta.sourceUrl || '',
      timestamp: meta.timestamp || Date.now(),
      messageCount: messages.length,
      totalChars: messages.reduce((a, m) => a + m.content.length, 0),
      extractMethod: meta.extractMethod || 'unknown',
    },
    context: {
      goal: firstUser ? firstSentences(firstUser.content, 2).slice(0, 300) : '',
      decisions,
      code: allCode.slice(-10),
      openQuestions,
    },
    messages,
  };
}

// ── Message handler ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {

  if (msg.type === 'SAVE_CONTEXT') {
    saveContext(msg.data)
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === 'LOAD_CONTEXT') {
    loadContext()
      .then((data) => sendResponse({ ok: true, data }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === 'CLEAR_CONTEXT') {
    clearContext()
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === 'EXTRACT_FROM_TAB') {
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      const tab = tabs[0];
      if (!tab) { sendResponse({ ok: false, error: 'No active tab found.' }); return; }
      try {
        const response = await chrome.tabs.sendMessage(tab.id, { type: 'EXTRACT' });
        if (!response?.ok) { sendResponse({ ok: false, error: response?.error || 'Extraction failed.' }); return; }

        // Build ContextPacket
        const packet = buildContextPacket(response.messages, {
          sourceAI: response.platform,
          sourceUrl: tab.url,
          timestamp: Date.now(),
          extractMethod: response.method,
        });
        packet._isHeuristic = response.isHeuristic;

        await saveContext(packet);
        sendResponse({ ok: true, data: packet });
      } catch (e) {
        sendResponse({
          ok: false,
          error: e.message.includes('Could not establish connection')
            ? 'Page not ready. Try refreshing the AI chat page.'
            : e.message,
        });
      }
    });
    return true;
  }

  if (msg.type === 'INJECT_TO_TAB') {
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      const tab = tabs[0];
      if (!tab) { sendResponse({ ok: false, error: 'No active tab found.' }); return; }
      try {
        const response = await chrome.tabs.sendMessage(tab.id, {
          type: 'INJECT',
          messages: msg.messages,
          sourceAI: msg.sourceAI,
          mode: msg.mode,
          aiSummary: msg.aiSummary,
        });
        sendResponse(response);
      } catch (e) {
        sendResponse({
          ok: false,
          error: e.message.includes('Could not establish connection')
            ? 'Page not ready. Open a new chat on the target AI first.'
            : e.message,
        });
      }
    });
    return true;
  }

  if (msg.type === 'PING_TAB') {
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      const tab = tabs[0];
      if (!tab) { sendResponse({ ok: false, detected: false }); return; }
      try {
        const response = await chrome.tabs.sendMessage(tab.id, { type: 'PING' });
        sendResponse({ ok: true, ...response });
      } catch {
        sendResponse({ ok: false, detected: false, platform: null });
      }
    });
    return true;
  }

  if (msg.type === 'GET_SETTINGS') {
    loadSettings()
      .then((data) => sendResponse({ ok: true, data }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === 'SAVE_SETTINGS') {
    saveSettings(msg.data)
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === 'SUMMARIZE_CONTEXT') {
    (async () => {
      try {
        const settings = await loadSettings();
        const summary = await summarizeWithGroq({
          messages: msg.messages,
          sourceAI: msg.sourceAI,
          apiKey: settings.apiKey,
          model: settings.model,
        });
        sendResponse({ ok: true, summary });
      } catch (e) {
        sendResponse({ ok: false, error: e.message });
      }
    })();
    return true;
  }
});
