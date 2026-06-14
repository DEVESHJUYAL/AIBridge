/**
 * popup.js
 * Handles all UI interactions for the AIBridge popup.
 */

// ── Mode descriptions ────────────────────────────────────────────────────────
const MODE_DESCS = {
  full:       'Full transcript — code blocks collapsed, everything else preserved.',
  compressed: 'Recent messages in full, older ones summarized into bullets. Saves ~60% tokens.',
  ai:         'Groq AI writes a structured briefing: Goal, Done, To-do, Code, Open questions.',
};

// ── State ────────────────────────────────────────────────────────────────────
let state = {
  mode: 'full',
  packet: null,          // ContextPacket from background
  settingsOpen: false,
};

// ── Element refs ─────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);

const els = {
  platformBadge:  $('platform-badge'),
  statusCard:     $('status-card'),
  statusContent:  $('status-content'),
  btnClear:       $('btn-clear'),
  modeTabs:       document.querySelectorAll('.mode-tab'),
  modeDesc:       $('mode-desc'),
  btnCopy:        $('btn-copy'),
  btnPaste:       $('btn-paste'),
  exportRow:      $('export-row'),
  btnExportMd:    $('btn-export-md'),
  btnExportJson:  $('btn-export-json'),
  btnCopyRaw:     $('btn-copy-raw'),
  settingsToggle: $('settings-toggle'),
  settingsPanel:  $('settings-panel'),
  settingsChevron:$('settings-chevron'),
  groqApiKey:     $('groq-api-key'),
  groqModel:      $('groq-model'),
  btnSaveSettings:$('btn-save-settings'),
  toast:          $('toast'),
  toastIcon:      $('toast-icon'),
  toastMsg:       $('toast-msg'),
};

// ── Toast ────────────────────────────────────────────────────────────────────
let toastTimer = null;
function showToast(msg, type = 'success', duration = 2800) {
  const icons = { success: '✓', error: '✕', loading: '' };
  clearTimeout(toastTimer);
  els.toast.className = `toast ${type}`;
  els.toastIcon.innerHTML = type === 'loading'
    ? '<div class="spinner"></div>'
    : icons[type] || '';
  els.toastMsg.textContent = msg;
  els.toast.classList.add('show');
  if (type !== 'loading') {
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), duration);
  }
}
function hideToast() {
  clearTimeout(toastTimer);
  els.toast.classList.remove('show');
}

// ── Platform detection ───────────────────────────────────────────────────────
async function detectPlatform() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'PING_TAB' }, (res) => {
      resolve(res || { ok: false, detected: false });
    });
  });
}

function renderPlatformBadge(res) {
  if (res?.detected && res.platform) {
    els.platformBadge.textContent = res.platform;
    els.platformBadge.className = 'platform-badge detected';
  } else {
    els.platformBadge.textContent = res?.platform ? `${res.platform} (no chat)` : 'No AI detected';
    els.platformBadge.className = 'platform-badge';
  }
}

// ── Status card ───────────────────────────────────────────────────────────────
function renderStatus(packet) {
  if (!packet) {
    els.statusContent.className = 'status-content';
    els.statusContent.innerHTML = 'No context copied yet';
    els.btnClear.style.display = 'none';
    els.exportRow.style.display = 'none';
    return;
  }

  const { meta, context, _isHeuristic } = packet;
  const msgs = packet.messages || [];
  const userCount = msgs.filter((m) => m.role === 'user').length;
  const aiCount   = msgs.filter((m) => m.role === 'assistant').length;
  const kb = (meta.totalChars / 1024).toFixed(1);
  const date = new Date(meta.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  let html = `
    <div class="status-content loaded">
      <span class="status-source">${meta.sourceAI}</span>
      ${context?.goal ? `<div style="color:var(--muted2);font-size:11.5px;margin-top:3px;">${truncate(context.goal, 80)}</div>` : ''}
    </div>
    <div class="status-meta">${msgs.length} messages (${userCount}↑ ${aiCount}↓) · ${kb} KB · ${date}</div>
    <div class="status-method">via: ${meta.extractMethod}</div>
    ${_isHeuristic ? `<div class="status-heuristic-warn">⚠ Heuristic extraction — review before pasting</div>` : ''}
  `;
  els.statusContent.innerHTML = html;
  els.btnClear.style.display = 'block';
  els.exportRow.style.display = 'flex';
}

function truncate(str, max) {
  if (!str) return '';
  return str.length <= max ? str : str.slice(0, max) + '…';
}

// ── Mode selector ─────────────────────────────────────────────────────────────
els.modeTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    els.modeTabs.forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    state.mode = tab.dataset.mode;
    els.modeDesc.textContent = MODE_DESCS[state.mode] || '';
  });
});

// ── Prompt builders (popup-side, mirrors content.js) ─────────────────────────

function collapseCode(text) {
  return text.replace(/```(\w+)?\n([\s\S]*?)```/g, (_m, lang, code) => {
    const lines = code.split('\n').filter((l) => l.trim()).length;
    return `[code block: ${lines} lines${lang ? ', ' + lang : ''}]`;
  });
}

function compressContent(content) {
  const head = 500, tail = 200;
  let t = collapseCode(content).trim();
  if (t.length <= head + tail + 40) return t;
  const omitted = t.length - head - tail;
  return `${t.slice(0, head).trim()}\n[...${omitted} chars omitted...]\n${t.slice(-tail).trim()}`;
}

function buildFullPrompt(messages, sourceAI, maxChars = 14000) {
  const header = `[Context transferred from ${sourceAI}]\nContinue this conversation from where it left off.\n---\n`;
  const footer = `\n---\n[End of transferred context. Continue below.]`;
  const lines = messages.map((m) => `${m.role === 'user' ? 'Human' : 'Assistant'}: ${collapseCode(m.content).trim()}`);
  let body = lines.join('\n\n');
  if ((header + body + footer).length > maxChars) {
    while (lines.length > 1 && (header + lines.join('\n\n') + footer).length > maxChars) lines.shift();
    body = '[Earlier messages omitted]\n\n' + lines.join('\n\n');
  }
  return header + body + footer;
}

function buildCompressedPrompt(messages, sourceAI, maxChars = 12000) {
  const header = `[Context transferred from ${sourceAI} — compressed]\nSummary of earlier conversation, then recent exchanges in full.\n---\n`;
  const footer = `\n---\n[End of transferred context. Continue below.]`;
  const recentTurns = 6;
  const splitAt = Math.max(0, messages.length - recentTurns);
  const older  = messages.slice(0, splitAt);
  const recent = messages.slice(splitAt);

  const summaryBlock = older.length
    ? `Summary of earlier:\n` + older.map((m) => {
        const label = m.role === 'user' ? 'User' : 'Assistant';
        const text = collapseCode(m.content).replace(/\s+/g, ' ').trim().slice(0, 180);
        return `- ${label}: ${text}${text.length === 180 ? '…' : ''}`;
      }).join('\n')
    : '';

  const recentLines = recent.map((m) => `${m.role === 'user' ? 'Human' : 'Assistant'}: ${compressContent(m.content)}`);
  const recentBlock = recentLines.length ? `Recent exchanges:\n` + recentLines.join('\n\n') : '';

  let body = [summaryBlock, recentBlock].filter(Boolean).join('\n\n---\n\n');
  if ((header + body + footer).length > maxChars) {
    while (recentLines.length > 1 && (header + [summaryBlock, recentLines.join('\n\n')].join('\n\n---\n\n') + footer).length > maxChars) {
      recentLines.shift();
    }
    body = [summaryBlock, `Recent exchanges:\n` + recentLines.join('\n\n')].filter(Boolean).join('\n\n---\n\n');
  }
  return header + body + footer;
}

function buildMarkdown(packet) {
  const { messages, meta, context } = packet;
  const date = new Date(meta.timestamp).toLocaleString();
  const lines = [
    `# AIBridge Export — ${meta.sourceAI}`,
    `*Exported: ${date} · ${meta.messageCount} messages*`,
    '',
    `## Summary`,
    context?.goal ? `**Goal:** ${context.goal}` : '',
    '',
    `## Conversation`,
    '',
  ];
  messages.forEach((m, i) => {
    lines.push(`### ${i + 1}. **${m.role === 'user' ? 'Human' : 'Assistant'}**`);
    lines.push(m.content.trim());
    lines.push('');
  });
  return lines.filter((l) => l !== undefined).join('\n');
}

function buildJsonExport(packet) {
  const { messages: _m, ...rest } = packet;
  return JSON.stringify({ ...rest, messageCount: (packet.messages || []).length }, null, 2);
}

// ── Copy button ───────────────────────────────────────────────────────────────
els.btnCopy.addEventListener('click', async () => {
  // Extract from active tab
  setLoading(true, 'Extracting…');
  const res = await bgMsg({ type: 'EXTRACT_FROM_TAB' });
  if (!res?.ok) {
    setLoading(false);
    showToast(res?.error || 'Extraction failed.', 'error', 4000);
    return;
  }

  state.packet = res.data;
  renderStatus(state.packet);
  updateButtonStates();
  setLoading(false);

  const count = (state.packet?.messages || []).length;
  showToast(`Copied ${count} messages from ${state.packet?.meta?.sourceAI || 'page'}`, 'success');
});

// ── Paste button ──────────────────────────────────────────────────────────────
els.btnPaste.addEventListener('click', async () => {
  if (!state.packet) { showToast('Nothing to paste — copy first.', 'error'); return; }

  const { messages, meta } = state.packet;
  const sourceAI = meta?.sourceAI || 'another AI';

  if (state.mode === 'ai') {
    // AI Brief mode: summarize via Groq, then inject
    showToast('Summarizing with Groq…', 'loading');
    const sumRes = await bgMsg({ type: 'SUMMARIZE_CONTEXT', messages, sourceAI });
    if (!sumRes?.ok) {
      hideToast();
      showToast(sumRes?.error || 'Groq error.', 'error', 5000);
      return;
    }
    hideToast();
    const injectRes = await bgMsg({
      type: 'INJECT_TO_TAB',
      messages,
      sourceAI,
      mode: 'ai',
      aiSummary: sumRes.summary,
    });
    if (!injectRes?.ok) {
      showToast(injectRes?.error || 'Injection failed.', 'error', 4000);
    } else {
      showToast(`Pasted AI brief into ${injectRes.platform}`, 'success');
    }
    return;
  }

  // Full / Compressed modes
  const injectRes = await bgMsg({
    type: 'INJECT_TO_TAB',
    messages,
    sourceAI,
    mode: state.mode,
  });
  if (!injectRes?.ok) {
    showToast(injectRes?.error || 'Injection failed.', 'error', 4000);
  } else {
    showToast(`Pasted into ${injectRes.platform}`, 'success');
  }
});

// ── Clear button ──────────────────────────────────────────────────────────────
els.btnClear.addEventListener('click', async () => {
  await bgMsg({ type: 'CLEAR_CONTEXT' });
  state.packet = null;
  renderStatus(null);
  updateButtonStates();
  showToast('Cleared', 'success', 1600);
});

// ── Export buttons ────────────────────────────────────────────────────────────
els.btnExportMd.addEventListener('click', () => {
  if (!state.packet) return;
  const md = buildMarkdown(state.packet);
  downloadFile(md, `aibridge-export-${Date.now()}.md`, 'text/markdown');
  showToast('Markdown downloaded', 'success');
});

els.btnExportJson.addEventListener('click', () => {
  if (!state.packet) return;
  const json = buildJsonExport(state.packet);
  downloadFile(json, `aibridge-context-${Date.now()}.json`, 'application/json');
  showToast('JSON downloaded', 'success');
});

els.btnCopyRaw.addEventListener('click', async () => {
  if (!state.packet) return;
  const { messages, meta } = state.packet;
  const sourceAI = meta?.sourceAI || 'another AI';
  let text;
  if (state.mode === 'compressed') {
    text = buildCompressedPrompt(messages, sourceAI);
  } else {
    text = buildFullPrompt(messages, sourceAI);
  }
  await navigator.clipboard.writeText(text);
  showToast('Copied to clipboard', 'success');
});

// ── Settings ──────────────────────────────────────────────────────────────────
els.settingsToggle.addEventListener('click', () => {
  state.settingsOpen = !state.settingsOpen;
  els.settingsPanel.classList.toggle('open', state.settingsOpen);
  els.settingsChevron.style.transform = state.settingsOpen ? 'rotate(180deg)' : '';
});

els.btnSaveSettings.addEventListener('click', async () => {
  const settings = {
    apiKey: els.groqApiKey.value.trim(),
    model:  els.groqModel.value,
  };
  const res = await bgMsg({ type: 'SAVE_SETTINGS', data: settings });
  if (res?.ok) {
    showToast('Settings saved', 'success');
  } else {
    showToast('Failed to save settings', 'error');
  }
});

async function loadSettings() {
  const res = await bgMsg({ type: 'GET_SETTINGS' });
  if (res?.ok && res.data) {
    els.groqApiKey.value = res.data.apiKey || '';
    els.groqModel.value  = res.data.model  || 'llama-3.3-70b-versatile';
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function bgMsg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => resolve(res));
  });
}

function setLoading(on, label = '') {
  els.btnCopy.disabled  = on;
  els.btnPaste.disabled = on;
  if (on && label) showToast(label, 'loading');
  else if (!on) hideToast();
}

function updateButtonStates() {
  const hasPacket = !!state.packet;
  els.btnCopy.disabled  = false;
  els.btnPaste.disabled = !hasPacket;
}

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  // Detect platform
  const pingRes = await detectPlatform();
  renderPlatformBadge(pingRes);

  // Load persisted context
  const ctxRes = await bgMsg({ type: 'LOAD_CONTEXT' });
  if (ctxRes?.ok && ctxRes.data) {
    state.packet = ctxRes.data;
    renderStatus(state.packet);
  } else {
    renderStatus(null);
  }

  updateButtonStates();
  await loadSettings();
}

init();
