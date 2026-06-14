/**
 * MODULE 1: Universal Extractor Engine
 *
 * Multi-layer extraction with graceful fallbacks.
 * Never relies on a single selector — tries semantic → structural → heuristic.
 *
 * Layer 1: Data attributes (semantic, most stable)
 * Layer 2: Custom elements / shadow DOM probing
 * Layer 3: Structural patterns (article, main, section)
 * Layer 4: Role inference from text proximity
 * Layer 5: Heuristic alternation fallback
 */

// ─── Per-platform hint table ────────────────────────────────────────────────
// These are HINTS, not requirements. Engine tries each platform's hints first,
// then falls through to universal layers if they yield < 2 messages.

const PLATFORM_HINTS = {
  'claude.ai': {
    name: 'Claude',
    user: [
      '[data-testid="user-message"]',
      '[data-is-human]',
      '.human-turn',
    ],
    assistant: [
      '.font-claude-response',
      '[data-testid="assistant-message"]',
      '.ai-turn',
    ],
    input: [
      '[data-testid="chat-input"][contenteditable="true"]',
      'div[contenteditable="true"].ProseMirror',
      '[contenteditable="true"]',
    ],
  },
  'chatgpt.com': {
    name: 'ChatGPT',
    dataAttr: '[data-message-author-role]',      // Layer 1 – best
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
    user: [
      'user-query',
      '.user-query-container',
      '[data-turn-role="user"]',
    ],
    assistant: [
      'model-response',
      '.response-container',
      'message-content',
      '[data-turn-role="model"]',
    ],
    contentRefine: '.query-text, .markdown, message-content, p',
    input: [
      'rich-textarea .ql-editor',
      '[contenteditable="true"]',
      'textarea',
    ],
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

// ─── Layer 1: Platform data-attribute extraction ─────────────────────────────

function extractViaDataAttr(host) {
  const hints = PLATFORM_HINTS[host];
  if (!hints?.dataAttr) return [];

  const messages = [];
  document.querySelectorAll(hints.dataAttr).forEach((el) => {
    const role = el.getAttribute(hints.roleAttr);
    const contentEl = hints.contentSel
      ? el.querySelector(hints.contentSel) || el
      : el;
    const content = contentEl.innerText?.trim();
    if (content) {
      messages.push({ role: role === 'user' ? 'user' : 'assistant', content });
    }
  });
  return messages;
}

// ─── Layer 2: Platform turn-element extraction ───────────────────────────────
// For sites that use custom elements with role attributes (Copilot, some Gemini)

function extractViaTurnElements(host) {
  const hints = PLATFORM_HINTS[host];
  if (!hints?.turnSel) return [];

  const messages = [];
  document.querySelectorAll(hints.turnSel).forEach((turn) => {
    const roleVal = turn.getAttribute(hints.roleAttr);
    const isUser = roleVal === (hints.userRoleVal || 'user');
    const contentEl = hints.contentSel
      ? turn.querySelector(hints.contentSel) || turn
      : turn;
    const content = contentEl.innerText?.trim();
    if (content) {
      messages.push({ role: isUser ? 'user' : 'assistant', content });
    }
  });
  return messages;
}

// ─── Layer 3: Platform paired selector extraction ────────────────────────────
// For sites with separate user / assistant selectors (Claude, Gemini)

function extractViaPairedSelectors(host) {
  const hints = PLATFORM_HINTS[host];
  if (!hints?.user || !hints?.assistant) return [];

  const collect = (selList, role) =>
    selList.flatMap((sel) => {
      try {
        return Array.from(document.querySelectorAll(sel)).map((el) => ({
          el,
          role,
        }));
      } catch {
        return [];
      }
    });

  const userEls = collect(hints.user, 'user');
  const aiEls = collect(hints.assistant, 'assistant');
  const all = [...userEls, ...aiEls].sort((a, b) => {
    const pos = a.el.compareDocumentPosition(b.el);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });

  const seen = new Set();
  const messages = [];
  all.forEach(({ el, role }) => {
    // Optionally refine to inner content element
    const refined = hints.contentRefine
      ? el.querySelector(hints.contentRefine) || el
      : el;
    const content = refined.innerText?.trim();
    if (!content || seen.has(content)) return;
    seen.add(content);
    messages.push({ role, content });
  });
  return messages;
}

// ─── Layer 4: Universal semantic tag scan ────────────────────────────────────
// Looks for data-message-author-role anywhere on page (cross-platform)

function extractViaUniversalDataAttrs() {
  const messages = [];
  document.querySelectorAll('[data-message-author-role]').forEach((el) => {
    const role = el.getAttribute('data-message-author-role');
    const content = el.innerText?.trim();
    if (content) {
      messages.push({ role: role === 'user' ? 'user' : 'assistant', content });
    }
  });

  // Also try generic role markers used by some UIs
  if (messages.length < 2) {
    document.querySelectorAll('[data-role], [role="listitem"]').forEach((el) => {
      const r = el.getAttribute('data-role') || '';
      if (r === 'user' || r === 'assistant' || r === 'human' || r === 'model') {
        const content = el.innerText?.trim();
        if (content && content.length > 5) {
          messages.push({ role: r === 'human' || r === 'user' ? 'user' : 'assistant', content });
        }
      }
    });
  }
  return messages;
}

// ─── Layer 5: Structural pattern scan ───────────────────────────────────────
// Last resort before heuristics: look for article/section patterns

function extractViaStructural() {
  const candidates = [];

  // Try article elements (common in chat UIs)
  const articles = Array.from(document.querySelectorAll('article'));
  if (articles.length >= 2) {
    articles.forEach((el) => {
      const content = el.innerText?.trim();
      if (content && content.length > 10) candidates.push(el);
    });
  }

  // Try main > div chains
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

  // Attempt role inference: look for text patterns near each element
  return candidates.map((el, i) => {
    const text = el.innerText?.trim() || '';
    const role = inferRole(el, text, i);
    return { role, content: text };
  });
}

// ─── Layer 6: Heuristic fallback ─────────────────────────────────────────────
// If all else fails: grab all long text blocks and alternate user/assistant

function extractViaHeuristics() {
  const MIN_LENGTH = 30;
  const blocks = [];

  // Gather all text-bearing elements that are "leaf-ish" (not containing other big blocks)
  const allEls = Array.from(
    document.querySelectorAll('p, div, span, li, pre')
  ).filter((el) => {
    const text = el.innerText?.trim() || '';
    if (text.length < MIN_LENGTH) return false;
    // Skip if a child already has long text (avoids double-counting parents)
    const childText = Array.from(el.children).some(
      (c) => c.innerText?.trim().length > MIN_LENGTH
    );
    return !childText;
  });

  // Deduplicate by content
  const seen = new Set();
  allEls.forEach((el) => {
    const text = el.innerText?.trim();
    if (!seen.has(text)) {
      seen.add(text);
      blocks.push(text);
    }
  });

  if (blocks.length < 2) return [];

  // Alternate: assume odd blocks = user, even blocks = assistant
  return blocks.map((content, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content,
    _heuristic: true, // flag for callers to warn user
  }));
}

// ─── Role inference helper ────────────────────────────────────────────────────

const USER_SIGNALS = /\b(you|user|human|question|asked|request)\b/i;
const ASST_SIGNALS = /\b(assistant|ai|model|response|answer|claude|gpt|gemini)\b/i;

function inferRole(el, text, index) {
  // Check class names and data attrs
  const cls = (el.className || '') + (el.getAttribute('data-role') || '');
  if (/user|human|question/i.test(cls)) return 'user';
  if (/assistant|model|response|ai/i.test(cls)) return 'assistant';

  // Check nearby labels (previous sibling or parent label)
  const nearby = el.previousElementSibling?.innerText || el.closest('[aria-label]')?.getAttribute('aria-label') || '';
  if (USER_SIGNALS.test(nearby)) return 'user';
  if (ASST_SIGNALS.test(nearby)) return 'assistant';

  // Default: alternate by position
  return index % 2 === 0 ? 'user' : 'assistant';
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Extract messages from the current page using layered fallbacks.
 * Returns { messages, platform, method, isHeuristic }
 */
export function extractMessages() {
  const host = window.location.hostname;
  const hints = PLATFORM_HINTS[host];
  const platform = hints?.name || 'Unknown AI';

  const attempts = [
    { name: 'data-attr',    fn: () => extractViaDataAttr(host) },
    { name: 'turn-elements', fn: () => extractViaTurnElements(host) },
    { name: 'paired-sel',   fn: () => extractViaPairedSelectors(host) },
    { name: 'universal-data', fn: () => extractViaUniversalDataAttrs() },
    { name: 'structural',   fn: () => extractViaStructural() },
    { name: 'heuristic',    fn: () => extractViaHeuristics() },
  ];

  for (const { name, fn } of attempts) {
    try {
      const messages = fn();
      if (messages && messages.length >= 2) {
        const isHeuristic = name === 'heuristic' || messages.some((m) => m._heuristic);
        // Clean _heuristic flag before returning
        const clean = messages.map(({ _heuristic, ...m }) => m);
        return { messages: clean, platform, method: name, isHeuristic };
      }
    } catch (e) {
      // silently skip failed layers
    }
  }

  return { messages: [], platform, method: 'none', isHeuristic: false };
}

/**
 * Detect if current page has a supported AI chat.
 * Returns { detected, platform, confidence }
 */
export function detectPlatform() {
  const host = window.location.hostname;
  const hints = PLATFORM_HINTS[host];
  if (!hints) return { detected: false, platform: null, confidence: 0 };

  // Quick check: try to find at least 1 known element
  const allSelectors = [
    hints.dataAttr,
    hints.turnSel,
    ...(hints.user || []),
    ...(hints.assistant || []),
  ].filter(Boolean);

  let found = 0;
  for (const sel of allSelectors) {
    try {
      if (document.querySelector(sel)) found++;
      if (found >= 2) break;
    } catch { /* ignore */ }
  }

  // Also check input is present
  const inputSels = hints.input || [];
  const hasInput = inputSels.some((sel) => {
    try { return !!document.querySelector(sel); } catch { return false; }
  });

  const confidence = found > 0 ? (hasInput ? 'high' : 'medium') : 'low';
  return { detected: found > 0 || hasInput, platform: hints.name, confidence };
}

/**
 * Inject text into the active input box on the current page.
 */
export function injectText(text) {
  const host = window.location.hostname;
  const hints = PLATFORM_HINTS[host];
  const inputSels = hints?.input || [
    '[contenteditable="true"]',
    'textarea',
  ];

  let inputEl = null;
  for (const sel of inputSels) {
    try {
      inputEl = document.querySelector(sel);
      if (inputEl) break;
    } catch { /* skip */ }
  }

  if (!inputEl) throw new Error(`Input box not found on ${hints?.name || 'this page'}. Open a new chat first.`);

  inputEl.focus();

  if (inputEl.tagName === 'TEXTAREA') {
    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype, 'value'
    ).set;
    nativeSetter.call(inputEl, text);
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  } else if (inputEl.contentEditable === 'true') {
    document.execCommand('selectAll', false, null);
    document.execCommand('delete', false, null);
    document.execCommand('insertText', false, text);
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  }

  return true;
}
