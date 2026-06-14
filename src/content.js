/**
 * content.js
 * Injected into all supported AI chat pages.
 *
 * Uses Module 1 (Extractor Engine) inline — content scripts can't import ES modules.
 * The full engine code is inlined here to avoid bundler requirements.
 */

// ═══════════════════════════════════════════════════════════════
// INLINE: Module 1 — Universal Extractor Engine
// ═══════════════════════════════════════════════════════════════

const PLATFORM_HINTS = {
  'claude.ai': {
    name: 'Claude',
    user: ['[data-testid="user-message"]', '[data-is-human]', '.human-turn'],
    assistant: ['.font-claude-response', '[data-testid="assistant-message"]', '.ai-turn'],
    input: [
      '[data-testid="chat-input"][contenteditable="true"]',
      'div[contenteditable="true"].ProseMirror',
      '[contenteditable="true"]',
    ],
  },
  'chatgpt.com': {
    name: 'ChatGPT',
    dataAttr: '[data-message-author-role]',
    roleAttr: 'data-message-author-role',
    contentSel: '.markdown, .prose',
    input: ['#prompt-textarea', '[contenteditable="true"]'],
  },
  'chat.openai.com': {
    name: 'ChatGPT',
    dataAttr: '[data-message-author-role]',
    roleAttr: 'data-message-author-role',
    contentSel: '.markdown, .prose',
    input: ['#prompt-textarea', '[contenteditable="true"]'],
  },
  'gemini.google.com': {
    name: 'Gemini',
    user: ['user-query', '.user-query-container', '[data-turn-role="user"]'],
    assistant: ['model-response', '.response-container', 'message-content', '[data-turn-role="model"]'],
    contentRefine: '.query-text, .markdown, message-content, p',
    input: ['rich-textarea .ql-editor', '[contenteditable="true"]', 'textarea'],
  },
  'copilot.microsoft.com': {
    name: 'Copilot',
    turnSel: 'cib-chat-turn',
    roleAttr: 'source',
    userRoleVal: 'user',
    contentSel: 'cib-message-group',
    input: ['cib-text-input textarea', 'textarea[aria-label]', 'textarea'],
  },
};

// Layer 1
function extractViaDataAttr(host) {
  const hints = PLATFORM_HINTS[host];
  if (!hints?.dataAttr) return [];
  const messages = [];
  document.querySelectorAll(hints.dataAttr).forEach((el) => {
    const role = el.getAttribute(hints.roleAttr);
    const contentEl = hints.contentSel ? el.querySelector(hints.contentSel) || el : el;
    const content = contentEl.innerText?.trim();
    if (content) messages.push({ role: role === 'user' ? 'user' : 'assistant', content });
  });
  return messages;
}

// Layer 2
function extractViaTurnElements(host) {
  const hints = PLATFORM_HINTS[host];
  if (!hints?.turnSel) return [];
  const messages = [];
  document.querySelectorAll(hints.turnSel).forEach((turn) => {
    const roleVal = turn.getAttribute(hints.roleAttr);
    const isUser = roleVal === (hints.userRoleVal || 'user');
    const contentEl = hints.contentSel ? turn.querySelector(hints.contentSel) || turn : turn;
    const content = contentEl.innerText?.trim();
    if (content) messages.push({ role: isUser ? 'user' : 'assistant', content });
  });
  return messages;
}

// Layer 3
function extractViaPairedSelectors(host) {
  const hints = PLATFORM_HINTS[host];
  if (!hints?.user || !hints?.assistant) return [];
  const collect = (selList, role) =>
    selList.flatMap((sel) => {
      try { return Array.from(document.querySelectorAll(sel)).map((el) => ({ el, role })); }
      catch { return []; }
    });
  const all = [...collect(hints.user, 'user'), ...collect(hints.assistant, 'assistant')].sort((a, b) => {
    const pos = a.el.compareDocumentPosition(b.el);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });
  const seen = new Set();
  const messages = [];
  all.forEach(({ el, role }) => {
    const refined = hints.contentRefine ? el.querySelector(hints.contentRefine) || el : el;
    const content = refined.innerText?.trim();
    if (!content || seen.has(content)) return;
    seen.add(content);
    messages.push({ role, content });
  });
  return messages;
}

// Layer 4
function extractViaUniversalDataAttrs() {
  const messages = [];
  document.querySelectorAll('[data-message-author-role]').forEach((el) => {
    const role = el.getAttribute('data-message-author-role');
    const content = el.innerText?.trim();
    if (content) messages.push({ role: role === 'user' ? 'user' : 'assistant', content });
  });
  return messages;
}

// Layer 5
function extractViaStructural() {
  const candidates = [];
  const articles = Array.from(document.querySelectorAll('article'));
  if (articles.length >= 2) {
    articles.forEach((el) => {
      const content = el.innerText?.trim();
      if (content && content.length > 10) candidates.push(el);
    });
  }
  if (candidates.length < 2) {
    const mainEl = document.querySelector('main');
    if (mainEl) {
      Array.from(mainEl.children).forEach((child) => {
        const content = child.innerText?.trim();
        if (content && content.length > 20) candidates.push(child);
      });
    }
  }
  if (candidates.length < 2) return [];
  return candidates.map((el, i) => {
    const text = el.innerText?.trim() || '';
    const cls = (el.className || '') + (el.getAttribute('data-role') || '');
    let role = i % 2 === 0 ? 'user' : 'assistant';
    if (/user|human/i.test(cls)) role = 'user';
    if (/assistant|model|response/i.test(cls)) role = 'assistant';
    return { role, content: text };
  });
}

// Layer 6
function extractViaHeuristics() {
  const MIN_LENGTH = 30;
  const allEls = Array.from(document.querySelectorAll('p, div, span, li, pre')).filter((el) => {
    const text = el.innerText?.trim() || '';
    if (text.length < MIN_LENGTH) return false;
    return !Array.from(el.children).some((c) => c.innerText?.trim().length > MIN_LENGTH);
  });
  const seen = new Set();
  const blocks = [];
  allEls.forEach((el) => {
    const text = el.innerText?.trim();
    if (!seen.has(text)) { seen.add(text); blocks.push(text); }
  });
  if (blocks.length < 2) return [];
  return blocks.map((content, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content,
    _heuristic: true,
  }));
}

function runExtraction() {
  const host = window.location.hostname;
  const hints = PLATFORM_HINTS[host];
  const platform = hints?.name || 'Unknown AI';

  const attempts = [
    { name: 'data-attr',      fn: () => extractViaDataAttr(host) },
    { name: 'turn-elements',  fn: () => extractViaTurnElements(host) },
    { name: 'paired-sel',     fn: () => extractViaPairedSelectors(host) },
    { name: 'universal-data', fn: () => extractViaUniversalDataAttrs() },
    { name: 'structural',     fn: () => extractViaStructural() },
    { name: 'heuristic',      fn: () => extractViaHeuristics() },
  ];

  for (const { name, fn } of attempts) {
    try {
      const messages = fn();
      if (messages && messages.length >= 2) {
        const isHeuristic = name === 'heuristic' || messages.some((m) => m._heuristic);
        const clean = messages.map(({ _heuristic, ...m }) => m);
        return { messages: clean, platform, method: name, isHeuristic };
      }
    } catch { /* try next layer */ }
  }
  return { messages: [], platform, method: 'none', isHeuristic: false };
}

// ═══════════════════════════════════════════════════════════════
// INLINE: Module 3 — Export Layer (inject side)
// ═══════════════════════════════════════════════════════════════

function collapseCodeBlocks(text) {
  return text.replace(/```(\w+)?\n([\s\S]*?)```/g, (_match, lang, code) => {
    const lines = code.split('\n').filter((l) => l.trim() !== '').length;
    return `[code block: ${lines} lines${lang ? ', ' + lang : ''}]`;
  });
}

function compressContent(content) {
  const headChars = 500, tailChars = 200;
  let text = collapseCodeBlocks(content).trim();
  if (text.length <= headChars + tailChars + 40) return text;
  const head = text.slice(0, headChars).trim();
  const tail = text.slice(-tailChars).trim();
  const omitted = text.length - head.length - tail.length;
  return `${head}\n[...${omitted} chars omitted...]\n${tail}`;
}

function buildPrompt(messages, { sourceAI, mode, aiSummary, maxChars = 13000 } = {}) {
  if (aiSummary) {
    return (
      `[Context transferred from ${sourceAI || 'another AI'} — AI-summarized]\n` +
      `${aiSummary}\n---\n[End of transferred context. Continue below.]`
    );
  }

  const header = `[Context transferred from ${sourceAI || 'another AI'}]\n` +
    (mode === 'compressed'
      ? `Summary of earlier conversation, followed by recent exchanges in full.\n`
      : `Continue this conversation from where it left off.\n`) +
    `---\n`;
  const footer = `\n---\n[End of transferred context. Continue below.]`;

  if (mode !== 'compressed') {
    const lines = messages.map((m) => {
      const label = m.role === 'user' ? 'Human' : 'Assistant';
      return `${label}: ${collapseCodeBlocks(m.content).trim()}`;
    });
    let body = lines.join('\n\n');
    if ((header + body + footer).length > maxChars) {
      while (lines.length > 1 && (header + lines.join('\n\n') + footer).length > maxChars) lines.shift();
      body = '[Earlier messages omitted]\n\n' + lines.join('\n\n');
    }
    return header + body + footer;
  }

  // Compressed
  const recentTurns = 6;
  const splitAt = Math.max(0, messages.length - recentTurns);
  const older = messages.slice(0, splitAt);
  const recent = messages.slice(splitAt);
  const summaryBlock = older.length
    ? `Summary of earlier:\n` + older.map((m) => {
        const label = m.role === 'user' ? 'User' : 'Assistant';
        const clean = collapseCodeBlocks(m.content).replace(/\s+/g, ' ').trim();
        const gist = clean.slice(0, 180);
        return `- ${label}: ${gist}${gist.length < clean.length ? '…' : ''}`;
      }).join('\n')
    : '';
  const recentLines = recent.map((m) => {
    const label = m.role === 'user' ? 'Human' : 'Assistant';
    return `${label}: ${compressContent(m.content)}`;
  });
  const recentBlock = recentLines.length ? `Recent exchanges:\n` + recentLines.join('\n\n') : '';
  const body = [summaryBlock, recentBlock].filter(Boolean).join('\n\n---\n\n');
  return header + body + footer;
}

function injectText(text) {
  const host = window.location.hostname;
  const hints = PLATFORM_HINTS[host];
  const inputSels = hints?.input || ['[contenteditable="true"]', 'textarea'];
  let inputEl = null;
  for (const sel of inputSels) {
    try { inputEl = document.querySelector(sel); if (inputEl) break; } catch { /* skip */ }
  }
  if (!inputEl) throw new Error(`Input box not found on ${hints?.name || 'this page'}. Open a new chat first.`);

  inputEl.focus();
  if (inputEl.tagName === 'TEXTAREA') {
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    nativeSetter.call(inputEl, text);
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    document.execCommand('selectAll', false, null);
    document.execCommand('delete', false, null);
    document.execCommand('insertText', false, text);
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return true;
}

// ═══════════════════════════════════════════════════════════════
// Message listener
// ═══════════════════════════════════════════════════════════════

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {

  if (msg.type === 'PING') {
    const host = window.location.hostname;
    const hints = PLATFORM_HINTS[host];
    const allSels = [
      hints?.dataAttr, hints?.turnSel,
      ...(hints?.user || []), ...(hints?.assistant || []),
    ].filter(Boolean);
    let found = 0;
    for (const sel of allSels) {
      try { if (document.querySelector(sel)) found++; if (found >= 2) break; } catch {}
    }
    const hasInput = (hints?.input || []).some((sel) => { try { return !!document.querySelector(sel); } catch { return false; } });
    sendResponse({
      detected: found > 0 || hasInput,
      platform: hints?.name || null,
      confidence: found > 0 ? (hasInput ? 'high' : 'medium') : (hasInput ? 'low' : 'none'),
      url: window.location.href,
    });
    return true;
  }

  if (msg.type === 'EXTRACT') {
    try {
      const result = runExtraction();
      if (result.messages.length === 0) {
        sendResponse({ ok: false, error: 'No messages found. Make sure there is an active conversation on this page.' });
        return true;
      }
      sendResponse({
        ok: true,
        messages: result.messages,
        platform: result.platform,
        method: result.method,
        isHeuristic: result.isHeuristic,
      });
    } catch (e) {
      sendResponse({ ok: false, error: e.message });
    }
    return true;
  }

  if (msg.type === 'INJECT') {
    try {
      const prompt = buildPrompt(msg.messages, {
        sourceAI: msg.sourceAI,
        mode: msg.mode,
        aiSummary: msg.aiSummary,
      });
      injectText(prompt);
      sendResponse({ ok: true, platform: PLATFORM_HINTS[window.location.hostname]?.name || 'this page' });
    } catch (e) {
      sendResponse({ ok: false, error: e.message });
    }
    return true;
  }
});
